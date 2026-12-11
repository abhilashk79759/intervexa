import { NextRequest, NextResponse } from 'next/server';
import { dbService } from '../../../../services/dbService';
import { authServer } from '../../../../services/authServer';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const DecisionSchema = z.object({
  resultId: z.string().min(1, 'Result ID is required'),
  decision: z.enum(['selected', 'rejected', 're-evaluate']),
  notes: z.string().max(2000, 'Notes cannot exceed 2000 characters').optional().default(''),
  recruiterEmail: z.string().email('Valid recruiter email is required').optional(),
});

export async function POST(request: NextRequest) {
  try {
    const authRes = await authServer.requireRecruiterAuth(request);
    if (!authRes.ok) {
      return authRes.response;
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const validation = DecisionSchema.safeParse(rawBody);
    if (!validation.success) {
      const msg = validation.error.issues?.[0]?.message || 'Validation error';
      return NextResponse.json({ error: msg, details: validation.error.format() }, { status: 400 });
    }

    const { resultId, decision, notes, recruiterEmail } = validation.data;
    const verifiedRecruiterEmail = authRes.profile.email.trim().toLowerCase();

    if (recruiterEmail && recruiterEmail.trim().toLowerCase() !== verifiedRecruiterEmail) {
      return NextResponse.json(
        { error: 'Forbidden: Cannot record hiring decisions on behalf of another recruiter.' },
        { status: 403 }
      );
    }

    // Verify result exists, associated interview exists, and caller owns the interview (or is admin)
    const ownership = await authServer.verifyRecruiterResultOwnership(authRes, resultId);
    if (!ownership.ok) {
      return ownership.response;
    }

    const updateRes = await dbService.updateRecruiterDecision(
      ownership.result.id || resultId,
      verifiedRecruiterEmail,
      decision,
      notes
    );

    if (!updateRes.success) {
      const status = /unauthorized|forbidden|ownership/i.test(updateRes.error || '') ? 403 : 400;
      return NextResponse.json(
        { error: updateRes.error || 'Failed to update hiring decision' },
        { status }
      );
    }

    return NextResponse.json({
      success: true,
      decision,
      recruiter_notes: notes,
      decided_by: verifiedRecruiterEmail,
      decided_at: new Date().toISOString(),
    });
  } catch (err: any) {
    console.error('Error in /api/candidate/decision:', err);
    return NextResponse.json(
      { error: err.message || 'Internal server error updating hiring decision' },
      { status: 500 }
    );
  }
}
