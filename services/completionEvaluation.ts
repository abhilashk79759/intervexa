import { CODING_PASS_PERCENT, passesCodingRound, passesInterviewRound } from '../types/codingEligibility';
import type { CompletionEvaluation, InterviewResult, QuestionItem } from '../types/database';
import type { VoiceAnswer } from './voicePerformanceEvaluation';
import { confirmsInterviewReadiness, isInterviewOpening, isInterviewReadinessPrompt } from './interviewOpening';
import { isExplainRequest, isFillerOnlyResponse, isGreetingResponse, isRepeatRequest, isUncertainResponse } from './answerValidationService';

export function buildCompletionEvaluation(codingScore: number | null, voiceScore: number | null, voiceStatus: CompletionEvaluation['voiceStatus'], reason?: CompletionEvaluation['reason']): CompletionEvaluation & { finalStatus: 'selected' | 'rejected' } {
  const recordedVoiceScore = voiceStatus === 'complete' ? voiceScore : null;
  const overallScore = codingScore === null || recordedVoiceScore === null ? null : (codingScore + recordedVoiceScore) / 2;
  return {
    version: 2, codingScore, voiceScore: recordedVoiceScore, voiceStatus: voiceStatus === 'pending' ? 'technical_error' : voiceStatus,
    overallScore, codingPassPercent: CODING_PASS_PERCENT, reason,
    finalStatus: passesCodingRound(codingScore) && passesInterviewRound(recordedVoiceScore) ? 'selected' : 'rejected',
  };
}

const technicalTurn = /^(?:\[(?:inaudible|unintelligible|static|noise|crosstalk)\][\s.!]*$|(?:my|the|your) (?:microphone|mic|transcription|audio|connection)\s+(?:(?:is|was|has)\s+)?(?:not working|failed|broken|disconnected|cutting out)\b|(?:i\s+)?(?:cannot|can['’]t|could not) hear (?:you|the interviewer)\b)/i;

function hasAnswer(text: string) {
  const answer = text.trim().replace(/’/g, "'");
  if (!/\p{L}|\p{N}/u.test(answer) || technicalTurn.test(answer) || /^(?:skip|next question|pass)[.!]?$/i.test(answer)) return false;
  if (isFillerOnlyResponse(answer) || isGreetingResponse(answer)) return false;
  return answer.split(/\s+/).length > 10 || (!isUncertainResponse(answer) && !isRepeatRequest(answer) && !isExplainRequest(answer));
}

function transcriptTurns(transcript: string) {
  const turns: Array<{ candidate: boolean; text: string }> = [];
  for (const line of transcript.split(/\r?\n/)) {
    const match = line.match(/^\s*(ai|assistant|interviewer|candidate|user|you)\s*:\s*(.*)$/i);
    if (match) turns.push({ candidate: /^(candidate|user|you)$/i.test(match[1]), text: match[2].trim() });
    else if (line.trim() && turns.length) turns[turns.length - 1].text += ` ${line.trim()}`;
  }
  let waitingForReadiness = false;
  let confirmed = false;
  let openingFinished = false;
  let firstQuestion: (typeof turns)[number] | undefined;
  return turns.filter(turn => {
    if (!turn.text) return false;
    // Vapi can deliver one spoken question in multiple consecutive transcript segments.
    if (firstQuestion && !turn.candidate) {
      firstQuestion.text = `${firstQuestion.text.replace(/[?!.]\s*$/, '')} ${turn.text}`;
      return false;
    }
    firstQuestion = undefined;
    if (openingFinished) return true;
    if (!turn.candidate && (isInterviewOpening(turn.text) || isInterviewReadinessPrompt(turn.text))) {
      waitingForReadiness = true;
      confirmed = false;
      return false;
    }
    if (!waitingForReadiness) {
      openingFinished = !turn.candidate;
      return true;
    }
    if (turn.candidate) {
      confirmed ||= confirmsInterviewReadiness(turn.text);
      return technicalTurn.test(turn.text);
    }
    if (!confirmed) return false;
    openingFinished = true;
    firstQuestion = turn;
    return true;
  });
}

export function transcriptAnswerEvidence(transcript: string): 'meaningful' | 'no_meaningful_answer' | 'technical_error' | 'unverified' {
  const answers = transcriptTurns(transcript).filter(turn => turn.candidate).map(turn => turn.text);
  if (answers.some(hasAnswer)) return 'meaningful';
  if (answers.some(answer => technicalTurn.test(answer))) return 'technical_error';
  return answers.length ? 'no_meaningful_answer' : 'unverified';
}

export function collectVoiceAnswers(transcript: string, planned: (QuestionItem | string)[]): VoiceAnswer[] {
  const normalize = (question: string) => question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const required = planned.map(item => typeof item === 'string' ? { question: item } : item).filter(item => item.question?.trim());
  const answers: VoiceAnswer[] = [];
  let current: VoiceAnswer | undefined;
  for (const turn of transcriptTurns(transcript)) {
    if (turn.candidate) {
      if (current && hasAnswer(turn.text) && current.answer !== turn.text) {
        current.answer = [current.answer, turn.text].filter(Boolean).join(' ');
      }
      continue;
    }
    const normalized = normalize(turn.text);
    const canonical = required.find(item => normalized === normalize(item.question) ||
      (normalize(item.question).length >= 15 && normalized.includes(normalize(item.question))));
    const spokenQuestion = turn.text.match(/(?:^|[.!]\s+)([^?!.]+\?)(?=\s|$)/g)?.at(-1)?.replace(/^[.!]\s*/, '').trim()
      || turn.text.match(/(?:^|[.!]\s+)((?:tell me|explain|describe|walk me|give me|talk me|compare)\b[^.!]*)/i)?.[1];
    if (!canonical && !spokenQuestion) continue;
    const question = canonical?.question ?? spokenQuestion!;
    current = answers.find(item => normalize(item.question) === normalize(question));
    if (!current) {
      current = { question, answer: '', expectedKeyPoints: canonical?.expectedKeyPoints };
      answers.push(current);
    }
  }
  for (const item of required) {
    if (!answers.some(answer => normalize(answer.question) === normalize(item.question))) {
      answers.push({ question: item.question, answer: '', expectedKeyPoints: item.expectedKeyPoints });
    }
  }
  return answers;
}

export function getCompletionEvaluation(result: InterviewResult) {
  const saved = result.scores?.completion_evaluation;
  const voiceReport = result.scores?.voice_evaluation;
  // A versioned completion is the persisted decision used by every results view.
  if (saved?.version === 2 && saved.finalStatus !== 'pending') return { ...saved, finalStatus: saved.finalStatus };
  const codingScore = saved?.codingScore ?? result.codingEligibility?.score ?? null;
  const legacyVoice = result.scores?.strict_evaluation;
  const voiceScore = voiceReport?.percent ?? (saved?.voiceStatus === 'complete' ? saved.voiceScore : null)
    ?? (legacyVoice?.status === 'complete' ? legacyVoice.total_score : null);
  if (voiceScore !== null) return buildCompletionEvaluation(codingScore, voiceScore, 'complete');
  return buildCompletionEvaluation(codingScore, null, 'technical_error',
    saved?.voiceStatus === 'technical_error' || result.fullname === 'Candidate (Disconnected Session)' ? 'technical_failure' : 'legacy_unavailable');
}

export function describeCompletion(evaluation: CompletionEvaluation) {
  if (evaluation.finalStatus === 'selected') return 'Both rounds met the required scores.';
  if (evaluation.reason === 'technical_failure') return 'REJECTED – Interview Not Completed (Technical Failure)';
  if (evaluation.reason === 'scoring_unavailable') return 'The recorded answers could not be scored because the evaluation service was unavailable.';
  if (evaluation.reason === 'no_answers') return 'No usable answers were recorded. There is insufficient performance evidence.';
  if (evaluation.reason === 'legacy_unavailable') return 'A verified voice score is unavailable for this interview.';
  return [
    !passesCodingRound(evaluation.codingScore) && 'The Coding Round requires at least 70%.',
    !passesInterviewRound(evaluation.voiceScore) && 'The Voice Interview requires a score above 85%.',
  ].filter(Boolean).join(' ');
}
