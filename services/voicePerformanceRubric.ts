import type { VoiceCriterion, VoicePerformanceEvaluation } from '../types/database';

export const VOICE_CRITERIA = {
  technicalKnowledge: { label: 'Technical Knowledge', weight: 25 },
  answerAccuracy: { label: 'Answer Accuracy', weight: 25 },
  communication: { label: 'Communication Skills', weight: 15 },
  problemSolving: { label: 'Problem-Solving', weight: 15 },
  confidenceClarity: { label: 'Confidence and Clarity', weight: 10 },
  answerRelevance: { label: 'Answer Relevance', weight: 10 },
} satisfies Record<VoiceCriterion, { label: string; weight: number }>;

export const voiceCriterionKeys = Object.keys(VOICE_CRITERIA) as VoiceCriterion[];

export function emptyVoiceEvaluation(missingAnswers: string[]): VoicePerformanceEvaluation {
  return {
    scores: { technicalKnowledge: 0, answerAccuracy: 0, communication: 0, problemSolving: 0, confidenceClarity: 0, answerRelevance: 0 },
    scoreOutOfTen: 0, percent: 0, strengths: [], weaknesses: [], incorrectAnswers: [], missingAnswers, improvements: [],
  };
}
