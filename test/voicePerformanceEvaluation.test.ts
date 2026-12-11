import { describe, expect, it } from 'vitest';
import { scoreVoiceRubric } from '../services/voicePerformanceEvaluation';
import { voiceCriterionKeys } from '../services/voicePerformanceRubric';

const answer = { question: 'How did you evaluate your model?', answer: 'I used a held-out set to estimate unseen error.' };

function response(scores: number[], classification = 'correct', quote = answer.answer) {
  return { answers: [{
    index: 0, classification,
    criteria: Object.fromEntries(voiceCriterionKeys.map((key, index) => [key, { score: scores[index], quote }])),
    strengths: [{ quote, text: 'Explained the purpose of a held-out test set.' }],
    weaknesses: [], incorrectAnswers: [], improvements: [],
  }] };
}

describe('strict voice performance rubric', () => {
  it('uses all six weights and counts an unanswered question as zero', () => {
    const report = scoreVoiceRubric(response([10, 8, 6, 4, 2, 0]), [answer, { question: 'What metric did you use?', answer: '' }]);
    expect(report).toMatchObject({ scoreOutOfTen: 3.1, percent: 31, missingAnswers: ['What metric did you use?'] });
    expect(report.scores.technicalKnowledge).toBe(5);
  });

  it('drops scores and feedback without a matching quote and caps incorrect or partial answers', () => {
    expect(scoreVoiceRubric(response(Array(6).fill(10), 'correct', 'Fabricated evidence'), [answer])).toMatchObject({ percent: 0, strengths: [] });
    expect(scoreVoiceRubric(response(Array(6).fill(10), 'partially_correct'), [answer]).percent).toBe(80);
    expect(scoreVoiceRubric(response(Array(6).fill(10), 'incorrect'), [answer]).percent).toBe(50);
    expect(scoreVoiceRubric(response(Array(6).fill(10), 'irrelevant'), [answer]).percent).toBe(0);
  });

  it('refuses malformed grading and uses zero with no invented feedback when all answers are blank', () => {
    expect(() => scoreVoiceRubric({ answers: [] }, [answer])).toThrow();
    expect(scoreVoiceRubric(null, [{ question: 'What metric did you use?', answer: '' }])).toMatchObject({ percent: 0, strengths: [], improvements: [] });
  });
});
