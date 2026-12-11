import { InterviewResult } from '@/types/database';

export function isResultUnderReview(result: InterviewResult | null | undefined): boolean {
  if (!result) return false;
  return Boolean((result as InterviewResult & { isUnderReview?: boolean }).isUnderReview);
}

export function toPercentage(val?: number | null): number {
  if (typeof val !== 'number' || Number.isNaN(val) || val <= 0) return 0;
  if (val > 10) return Math.min(100, Math.round(val));
  return Math.min(100, Math.round(val * 10));
}

export function getRandomForestPercent(result: InterviewResult | null | undefined): number {
  if (!result) return 0;
  const rawRf =
    result.scores?.random_forest_score ??
    result.scores?.final_report?.measuredMetrics?.randomForestPredictedScore ??
    result.scores?.overall ??
    0;
  return toPercentage(rawRf);
}

export function getOverallScorePercent(result: InterviewResult | null | undefined): number {
  if (!result) return 0;
  if (result.scores?.completion_evaluation?.version === 2) return result.scores.completion_evaluation.voiceScore ?? 0;
  const strictEvaluation = result.scores?.strict_evaluation;
  if (strictEvaluation) {
    return strictEvaluation.status === 'complete' && typeof strictEvaluation.total_score === 'number'
      ? Math.max(0, Math.min(100, Math.round(strictEvaluation.total_score)))
      : 0;
  }
  const rawOverall = result.scores?.overall;
  if (typeof rawOverall === 'number' && !Number.isNaN(rawOverall) && rawOverall > 0) {
    return toPercentage(rawOverall);
  }
  return getRandomForestPercent(result);
}

export function getVisibleRecommendations(result: InterviewResult | null | undefined): string {
  return (result?.recommendations || '').trim();
}

export function getPerformanceClassification(scorePercent: number): {
  label: string;
  tone: 'emerald' | 'blue' | 'amber';
} {
  if (scorePercent >= 85) {
    return { label: 'Excellent Performance', tone: 'emerald' };
  }
  if (scorePercent >= 70) {
    return { label: 'Good Performance', tone: 'emerald' };
  }
  if (scorePercent >= 50) {
    return { label: 'Moderate Performance', tone: 'blue' };
  }
  return { label: 'Needs Improvement', tone: 'amber' };
}

export function extractStrengthsAndImprovements(result: InterviewResult | null | undefined): {
  strengths: string[];
  improvements: string[];
} {
  if (!result) {
    return { strengths: [], improvements: [] };
  }

  if (result.scores?.completion_evaluation?.version === 2) {
    return { strengths: result.scores.voice_evaluation?.strengths ?? [], improvements: result.scores.voice_evaluation?.improvements ?? [] };
  }

  const strictEvaluation = result.scores?.strict_evaluation;
  if (strictEvaluation) {
    return {
      strengths: strictEvaluation.status === 'complete' ? strictEvaluation.strengths : [],
      improvements: strictEvaluation.status === 'complete'
        ? strictEvaluation.improvement_recommendations
        : [strictEvaluation.unavailable_reason || 'Technical performance was not evaluated.'],
    };
  }

  const tech = toPercentage(result.scores?.technical);
  const comm = toPercentage(result.scores?.communication);
  const ps = toPercentage(result.scores?.problem_solving);
  const exp = toPercentage(result.scores?.experience);

  const strengths: string[] = [];
  const improvements: string[] = [];

  const pushUnique = (target: string[], items: unknown, max: number) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      const clean = String(item || '').trim();
      if (clean && target.length < max && !target.includes(clean)) {
        target.push(clean);
      }
    }
  };

  // Prefer persisted strengths and improvement suggestions from saved evaluation scores
  pushUnique(strengths, result.scores?.strengths, 5);
  pushUnique(strengths, result.scores?.final_report?.aiAssessments?.strengths, 5);
  pushUnique(improvements, result.scores?.improvement_suggestions, 5);
  pushUnique(improvements, result.scores?.final_report?.aiAssessments?.weaknesses, 5);

  if (tech >= 70 && strengths.length < 4) {
    pushUnique(strengths, ['Solid understanding of core technical concepts and fundamentals.'], 5);
  } else if (tech > 0 && tech < 70 && improvements.length < 4) {
    pushUnique(improvements, ['Deepen core technical explanations with concrete architectural details.'], 5);
  }

  if (comm >= 70 && strengths.length < 4) {
    pushUnique(strengths, ['Maintained clear, structured, and confident verbal communication.'], 5);
  } else if (comm > 0 && comm < 70 && improvements.length < 4) {
    pushUnique(improvements, ['Structure spoken answers concisely with clearer step-by-step reasoning.'], 5);
  }

  if (ps >= 70 && strengths.length < 4) {
    pushUnique(strengths, ['Demonstrated practical problem-solving with relevant examples.'], 5);
  } else if (ps > 0 && ps < 70 && improvements.length < 4) {
    pushUnique(improvements, ['Practice walking through trade-offs and edge cases in complex scenarios.'], 5);
  }

  if (exp >= 70 && strengths.length < 4) {
    pushUnique(strengths, ['Connected project experience effectively to interview questions.'], 5);
  }

  // Incorporate sentences from backend recommendations cleanly without fabricating data
  const recText = getVisibleRecommendations(result);
  if (recText && !isResultUnderReview(result)) {
    const sentences = recText
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.replace(/^[•\-*]\s*/, '').trim())
      .filter(
        (s) =>
          s.length > 15 &&
          s.length < 200 &&
          !/^(Decision|Detailed Score Breakdown|Technical Correctness|Relevance|Completeness|Depth|Communication|Overall Score):/i.test(
            s
          )
      );

    for (const sentence of sentences) {
      const lower = sentence.toLowerCase();
      if (
        lower.includes('improve') ||
        lower.includes('work on') ||
        lower.includes('missing') ||
        lower.includes('practice') ||
        lower.includes('lacks') ||
        lower.includes('should') ||
        lower.includes('weakness') ||
        lower.includes('gap')
      ) {
        if (improvements.length < 5 && !improvements.includes(sentence)) {
          improvements.push(sentence);
        }
      } else if (strengths.length < 5 && !strengths.includes(sentence)) {
        strengths.push(sentence);
      }
    }
  }

  return { strengths, improvements };
}

export interface QuestionBreakdownItem {
  question: string;
  answer: string;
  scorePercent: number | null;
  classification?: string;
  feedback?: string;
}

export function extractQuestionBreakdown(result: InterviewResult | null | undefined): QuestionBreakdownItem[] {
  if (!result) return [];

  if (result.scores?.strict_evaluation) {
    return result.scores.strict_evaluation.question_evaluations.map((item) => ({
      question: item.question,
      answer: item.answer,
      scorePercent: item.weighted_score === null ? null : Math.round(item.weighted_score),
      classification: item.classification,
      feedback: item.rationale,
    }));
  }

  // 1. Try structured rubric JSON stored by /api/candidate/submit in recruiter_notes
  if (result.recruiter_notes) {
    try {
      const parsed = JSON.parse(result.recruiter_notes);
      if (parsed && Array.isArray(parsed.evaluations) && parsed.evaluations.length > 0) {
        return parsed.evaluations.map((ev: any, idx: number) => ({
          question: String(ev.question || `Question ${idx + 1}`),
          answer: String(ev.answer || ''),
          scorePercent:
            typeof ev.scores?.final === 'number' ? toPercentage(ev.scores.final) : null,
          classification: ev.classification ? String(ev.classification) : undefined,
          feedback: ev.feedback ? String(ev.feedback) : undefined,
        }));
      }
    } catch {
      // recruiter_notes may be plain recruiter comments; fall through to transcript parsing
    }
  }

  // 2. Fallback: pair AI question lines with Candidate response lines from conversation_transcript
  const transcript = (result.conversation_transcript || '').trim();
  if (!transcript) return [];

  const lines = transcript.split('\n').map((l) => l.trim()).filter(Boolean);
  const pairs: QuestionBreakdownItem[] = [];
  let pendingQ: string | null = null;

  for (const line of lines) {
    if (/^(ai|interviewer)\s*:/i.test(line)) {
      if (pendingQ) {
        pairs.push({ question: pendingQ, answer: '', scorePercent: null });
      }
      pendingQ = line.replace(/^(ai|interviewer)\s*:\s*/i, '').trim();
    } else if (/^(candidate|user|you)\s*:/i.test(line)) {
      const ans = line.replace(/^(candidate|user|you)\s*:\s*/i, '').trim();
      if (pendingQ) {
        pairs.push({ question: pendingQ, answer: ans, scorePercent: null });
        pendingQ = null;
      }
    }
  }

  return pairs;
}
