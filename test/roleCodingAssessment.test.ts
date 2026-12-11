import { describe, expect, it, vi } from 'vitest';
import type { Interview } from '../types/database';
import { buildSandboxSubmission, generateRoleAssessment, gradeAssessmentProblem, scoreRoleAssessment, summarizeUnansweredQuestion } from '../services/roleCodingAssessment';

vi.mock('../services/codingQuestionService', async importOriginal => {
  const real = await importOriginal<typeof import('../services/codingQuestionService')>();
  return {
    ...real,
    generateCodingQuestions: vi.fn(async (params: Parameters<typeof real.generateCodingQuestions>[0]) => ({
      questions: real.buildDeterministicCodingQuestions(params),
    })),
  };
});

function interview(jobPosition: string, difficulty: 'Easy' | 'Medium' | 'Hard' = 'Medium'): Interview {
  return {
    interview_id: '00000000-0000-4000-8000-000000000001', jobPosition,
    jobDescription: `Technical skills required for ${jobPosition}`, experience_level: 'Mid-level',
    questionList: [{ question: 'Describe a project.', difficulty }],
    userEmail: 'qa@example.com', duration: '30 mins', type: 'Technical',
    created_at: new Date().toISOString(), link_expiry: new Date(2099, 0).toISOString(),
  };
}

describe('mandatory role-based coding assessment', () => {
  it.each([[85, 'passed'], [70, 'passed'], [69, 'failed']] as const)('classifies %i%% as %s', (percentage, status) => {
    expect(scoreRoleAssessment([{ passed: percentage, total: 100, marks: 25 }])).toEqual({ score: percentage, status });
  });

  it('does not round a sub-threshold result into eligibility', () => {
    expect(scoreRoleAssessment([{ passed: 69999, total: 100000, marks: 25 }])).toEqual({ score: 69.99, status: 'failed' });
    expect(() => scoreRoleAssessment([])).toThrow('Incomplete assessment');
  });

  it('keeps unanswered questions in the total available marks', async () => {
    const [question] = await generateRoleAssessment(interview('Full Stack Developer'));
    const unanswered = summarizeUnansweredQuestion(question);

    expect(unanswered).toMatchObject({ id: question.id, passed: 0, marks: question.marks, credit: 0, unanswered: true });
    expect(scoreRoleAssessment([unanswered, { passed: 1, total: 1, marks: question.marks }]))
      .toEqual({ score: 50, status: 'failed' });
  });

  it('selects programming plus HTML, CSS and JavaScript for Full Stack and practical SQL for database roles', async () => {
    const fullStack = await generateRoleAssessment(interview('Full Stack Developer'));
    expect(fullStack.map(question => question.languages)).toEqual([['python', 'java', 'cpp'], ['html'], ['css'], ['javascript']]);
    const database = await generateRoleAssessment(interview('SQL Developer', 'Easy'));
    expect(database.at(-1)?.title).toBe('Department directory');
    expect(database.at(-1)?.languages).toEqual(['sql']);
    const medium = await generateRoleAssessment(interview('Database Engineer'));
    expect(medium.at(-1)?.title).toBe('Department sales report');
    expect(medium.at(-1)?.hidden_test_cases.length).toBeGreaterThan(0);
  });

  it.each([['Python Developer', 'python'], ['Java Developer', 'java']])('uses the role language for %s', async (role, language) => {
    expect((await generateRoleAssessment(interview(role))).every(question => question.languages.length === 1 && question.languages[0] === language)).toBe(true);
  });

  it('passes markup and SQL as data to sandbox fixtures', () => {
    const raw = 'SELECT name FROM departments';
    const payload = buildSandboxSubmission({ language: 'sql', source: raw });
    expect(payload.language).toBe('python');
    expect(payload.sourceCode).not.toContain(raw);
    expect(payload.sourceCode).toContain('sqlite3.connect');
    expect(payload.sourceCode).toContain('set_authorizer');
  });

  it.runIf(process.env.INTERVEXA_LIVE_CODING === '1')('grades Full Stack and SQL submissions in Judge0 and blocks an incorrect SQL query', async () => {
    const round = await generateRoleAssessment(interview('Full Stack Developer'));
    const fullStack = {
      html: '<form><label for="email">Email</label><input id="email" name="email" type="email" required><button>Send</button></form>',
      css: '.cards { display: grid; gap: 1rem; grid-template-columns: repeat(2, 1fr); } @media(max-width:600px) { .cards { grid-template-columns: 1fr; } }',
      javascript: "const orders = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(orders.filter(o => o.status === 'paid').reduce((sum, o) => sum + (o.amount || 0), 0));",
    };
    const databaseProblem = (await generateRoleAssessment(interview('Database Developer'))).at(-1)!;
    const sql = 'SELECT d.name, COALESCE(SUM(s.amount), 0) FROM departments d LEFT JOIN sales s ON d.id = s.department_id GROUP BY d.id, d.name ORDER BY d.name';
    const result = await Promise.all([
      ...round.slice(1).map(question => {
        const language = question.languages[0] as keyof typeof fullStack;
        return gradeAssessmentProblem(question, { language, source: fullStack[language] }, true);
      }),
      gradeAssessmentProblem(databaseProblem, { language: 'sql', source: sql }, true),
      gradeAssessmentProblem(databaseProblem, { language: 'sql', source: 'SELECT name, 99 FROM departments ORDER BY name' }, true),
    ]);
    for (const settled of result.slice(0, -1)) expect(settled.passedTestCases).toEqual(settled.totalTestCases);
    expect(result.at(-1)?.passedTestCases).toEqual(0);
  }, 150_000);
});
