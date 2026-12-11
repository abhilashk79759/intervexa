import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { orchestrateDsaTransition } from '../../../../services/interviewOrchestrator';
import { createCorrelationId, logOrchestrationEvent } from '../../../../services/interviewLogger';
import { verifyWebhookSecretOrSignature } from '../../../../services/interviewSessionTokenService';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const VapiWebhookSchema = z.object({
  message: z.object({
    type: z.string(),
    status: z.string().optional(),
    role: z.enum(['user', 'assistant', 'system']).optional(),
    transcriptType: z.enum(['partial', 'final']).optional(),
    transcript: z.string().optional(),
    endedReason: z.string().optional(),
    summary: z.string().optional(),
    recordingUrl: z.string().optional(),
    stereoRecordingUrl: z.string().optional(),
    durationSeconds: z.number().optional(),
    duration: z.number().optional(),
    cost: z.number().optional(),
    turnOrder: z.number().optional(),
    turn_order: z.number().optional(),
    toolCallList: z.array(z.any()).optional(),
    toolWithToolCallList: z.array(z.any()).optional(),
    functionCall: z.object({
      name: z.string(),
      parameters: z.record(z.string(), z.any()).optional(),
    }).optional(),
    call: z.object({
      id: z.string(),
      orgId: z.string().optional(),
      status: z.string().optional(),
      metadata: z.record(z.string(), z.any()).optional(),
      assistantOverrides: z.object({
        variableValues: z.record(z.string(), z.any()).optional(),
      }).optional(),
    }).optional(),
    artifact: z.object({
      messages: z.array(z.any()).optional(),
      transcript: z.string().optional(),
      recordingUrl: z.string().optional(),
    }).optional(),
  }),
});

// In-memory counter for fallback turn orders per call if turnOrder is not provided in message
const callTurnCounters = new Map<string, number>();

export async function POST(request: NextRequest) {
  try {
    // 1. Strictly enforce webhook authentication in ALL environments (no dev-mode bypass)
    const webhookAuth = verifyWebhookSecretOrSignature(request);
    if (!webhookAuth.ok) {
      if (webhookAuth.status === 503) {
        console.error('[VAPI Webhook] VAPI_WEBHOOK_SECRET / VAPI_PRIVATE_KEY is not configured.');
      } else {
        console.warn('[VAPI Webhook] Unauthorized request rejected. Invalid or missing secret header.');
      }
      return NextResponse.json({ error: webhookAuth.error }, { status: webhookAuth.status });
    }

    // 2. Parse and validate JSON envelope
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const validation = VapiWebhookSchema.safeParse(rawBody);
    if (!validation.success) {
      console.warn('[VAPI Webhook] Payload failed schema validation:', validation.error.format());
      return NextResponse.json({ error: 'Invalid webhook schema', details: validation.error.format() }, { status: 400 });
    }

    const { message } = validation.data;
    const vapiCallId = message.call?.id || 'unknown-call-id';

    // 3. Resolve target interview_id from metadata, variableValues, or URL query param
    const { searchParams } = new URL(request.url);
    const queryInterviewId = searchParams.get('interview_id') || searchParams.get('interviewId');
    const metadataInterviewId =
      message.call?.metadata?.interview_id ||
      message.call?.metadata?.interviewId ||
      message.call?.assistantOverrides?.variableValues?.interview_id ||
      message.call?.assistantOverrides?.variableValues?.interviewId;

    const interviewId = metadataInterviewId || queryInterviewId;

    if (!interviewId) {
      // If no interview_id can be mapped, acknowledge receipt gracefully without throwing
      console.warn(`[VAPI Webhook] Unmapped call event for call ID ${vapiCallId} (no interview ID found).`);
      return NextResponse.json({ received: true, mapped: false });
    }

    // 4. Handle specific VAPI message event types
    switch (message.type) {
      case 'status-update': {
        const callStatus = message.status || 'in-progress';
        console.log(`[VAPI Webhook] status-update: ${callStatus} for interview ${interviewId} (call: ${vapiCallId})`);

        // Requirement 5: Deduct credit atomically only when call connects (status === 'in-progress')
        if (callStatus === 'in-progress') {
          const deduction = await dbService.deductInterviewCreditAtomic(interviewId, vapiCallId);
          console.log(`[VAPI Webhook] Credit deduction status:`, deduction);
        } else if (callStatus === 'ended') {
          await dbService.updateInterviewStatus(interviewId, 'completed', vapiCallId);
        }

        // Record call lifecycle in vapi_call_logs
        await dbService.recordVapiCallEvent({
          interview_id: interviewId,
          vapi_call_id: vapiCallId,
          status: (['queued', 'ringing', 'in-progress', 'forwarding', 'ended'].includes(callStatus)
            ? callStatus
            : 'in-progress') as any,
          ended_reason: message.endedReason,
          metadata: message.call?.metadata,
        });

        return NextResponse.json({ received: true, event: 'status-update', status: callStatus });
      }

      case 'transcript': {
        // Requirement 3: Save ONLY final transcript segments, never partial ones
        if (message.transcriptType !== 'final') {
          return NextResponse.json({ received: true, ignored: 'partial_transcript' });
        }

        const rawTranscript = message.transcript?.trim();
        if (!rawTranscript) {
          return NextResponse.json({ received: true, ignored: 'empty_transcript' });
        }

        // Compute monotonic turn order for this call
        let turnOrder = message.turnOrder ?? message.turn_order;
        if (turnOrder === undefined || turnOrder === null) {
          const currentCount = callTurnCounters.get(vapiCallId) || 0;
          turnOrder = currentCount + 1;
          callTurnCounters.set(vapiCallId, turnOrder);
        }

        const speaker = message.role === 'assistant' ? 'assistant' : 'user';

        // Requirement 2: Idempotent write to interview_transcripts on unique (vapi_call_id, turn_order)
        const savedTurn = await dbService.saveTranscriptTurn({
          interview_id: interviewId,
          vapi_call_id: vapiCallId,
          speaker,
          role: message.role || 'user',
          transcript: rawTranscript,
          transcript_type: 'final',
          turn_order: turnOrder,
        });

        return NextResponse.json({ received: true, event: 'transcript', turn_id: savedTurn.id });
      }

      case 'end-of-call-report': {
        console.log(`[VAPI Webhook] end-of-call-report received for interview ${interviewId} (call: ${vapiCallId})`);

        // Requirement 3: Treat end-of-call-report as the source of truth and reconcile
        const fullTranscript = message.transcript || message.artifact?.transcript || '';
        const summary = message.summary || '';
        const recordingUrl = message.recordingUrl || message.artifact?.recordingUrl || message.stereoRecordingUrl || '';
        const durationSeconds = message.durationSeconds || message.duration || 0;
        const endedReason = message.endedReason || 'normal-completion';
        const cost = message.cost || 0.0;

        // Clean up in-memory turn counter for this call
        callTurnCounters.delete(vapiCallId);

        // Requirement 7: Reconcile and do not overwrite manual submission or trigger evaluation twice
        const reconcileRes = await dbService.reconcileCallEndOfReport({
          interviewId,
          vapiCallId,
          endedReason,
          durationSeconds,
          recordingUrl,
          summary,
          transcript: fullTranscript,
          cost,
          metadata: message.call?.metadata,
        });

        // If call ended with failure reason or before candidate spoke any answer, automatically refund credit
        const failureReasons = ['bot-not-ready', 'dial-failed', 'pipeline-error-vapi-socket-closed', 'client-error', 'no-answer', 'failed', 'declined'];
        const isFailureEnded = failureReasons.some((r) => endedReason.toLowerCase().includes(r));
        const userTurns = (await dbService.getTranscriptTurnsByInterviewId(interviewId)).filter(
          (t) => t.speaker === 'user' || t.role === 'user'
        );
        if (isFailureEnded || (durationSeconds < 10 && userTurns.length === 0)) {
          await dbService.refundInterviewCreditAtomic(interviewId, 'refund_failed_call');
        }

        return NextResponse.json({
          received: true,
          event: 'end-of-call-report',
          reconciled: reconcileRes.reconciled,
          alreadySubmitted: reconcileRes.alreadySubmitted,
        });
      }

      case 'tool-calls': {
        const correlationId = createCorrelationId('vapi_tool');
        const rawCalls =
          message.toolCallList ||
          (message.toolWithToolCallList || []).map((t: any) => t.toolCall || t) ||
          [];
        const results: Array<{ toolCallId: string; result: string }> = [];

        for (const tc of rawCalls) {
          const toolCallId = tc?.id || `tc_${Date.now()}`;
          const fnName = tc?.function?.name || tc?.name || '';
          const rawArgs = tc?.function?.arguments ?? tc?.arguments ?? {};
          let parsedArgs: Record<string, any> = {};
          if (typeof rawArgs === 'string') {
            try {
              parsedArgs = JSON.parse(rawArgs);
            } catch {
              parsedArgs = {};
            }
          } else if (rawArgs && typeof rawArgs === 'object') {
            parsedArgs = rawArgs;
          }

          if (
            fnName === 'trigger_dsa_coding_round' ||
            fnName === 'start_dsa_coding_round' ||
            fnName === 'start_dsa_assessment'
          ) {
            const candidateEmail =
              parsedArgs.candidateEmail ||
              message.call?.metadata?.candidateEmail ||
              message.call?.assistantOverrides?.variableValues?.candidateEmail;
            const candidateName =
              parsedArgs.candidateName ||
              message.call?.metadata?.candidateName ||
              message.call?.assistantOverrides?.variableValues?.candidateName;

            logOrchestrationEvent({
              tag: '[DSA] Transition requested',
              interviewId,
              correlationId,
              details: { source: 'vapi_webhook_tool_call', toolName: fnName, toolCallId },
            });

            const orchRes = await orchestrateDsaTransition({
              interview_id: interviewId,
              currentStage: parsedArgs.currentStage || 'TECHNICAL_INTERVIEW',
              askedTechnicalCount: Number(parsedArgs.askedTechnicalCount) || 0,
              candidateEmail: typeof candidateEmail === 'string' ? candidateEmail : undefined,
              candidateName: typeof candidateName === 'string' ? candidateName : undefined,
              explicitToolCall: true,
              triggerSource: 'vapi_tool_call',
              correlationId,
            });

            results.push({
              toolCallId,
              result: JSON.stringify(orchRes.body),
            });
          } else {
            results.push({
              toolCallId,
              result: JSON.stringify({ error: `Unsupported tool: ${fnName}` }),
            });
          }
        }

        return NextResponse.json({ results });
      }

      case 'function-call': {
        const correlationId = createCorrelationId('vapi_fn');
        const fnName = message.functionCall?.name || '';
        const fnParams = message.functionCall?.parameters || {};
        if (
          fnName === 'trigger_dsa_coding_round' ||
          fnName === 'start_dsa_coding_round' ||
          fnName === 'start_dsa_assessment'
        ) {
          const orchRes = await orchestrateDsaTransition({
            interview_id: interviewId,
            currentStage: String(fnParams.currentStage || 'TECHNICAL_INTERVIEW'),
            askedTechnicalCount: Number(fnParams.askedTechnicalCount) || 0,
            candidateEmail:
              typeof fnParams.candidateEmail === 'string'
                ? fnParams.candidateEmail
                : message.call?.metadata?.candidateEmail,
            candidateName:
              typeof fnParams.candidateName === 'string'
                ? fnParams.candidateName
                : message.call?.metadata?.candidateName,
            explicitToolCall: true,
            triggerSource: 'vapi_function_call',
            correlationId,
          });
          return NextResponse.json({ result: JSON.stringify(orchRes.body) });
        }
        return NextResponse.json({ result: JSON.stringify({ error: `Unsupported function: ${fnName}` }) });
      }

      default: {
        return NextResponse.json({ received: true, unhandled: message.type });
      }
    }
  } catch (err: any) {
    console.error('[VAPI Webhook] Unhandled exception processing webhook:', err);
    return NextResponse.json({ error: err.message || 'Webhook internal error' }, { status: 500 });
  }
}
