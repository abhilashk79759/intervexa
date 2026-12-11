import { randomUUID } from 'node:crypto';
import type { Interview } from '../types/database';
import type { CodingDifficulty, CodingLanguage, CodingTestCase } from '../types/coding';
import type { AssessmentLanguage, AssessmentQuestion, AssessmentSolution } from '../types/codingEligibility';
import { passesCodingRound } from '../types/codingEligibility';
import { generateCodingQuestions } from './codingQuestionService';
import { executeTestSuite, type TestSuiteExecutionResult } from './codeExecutionService';

const programmingLanguages: CodingLanguage[] = ['python', 'java', 'cpp'];

function practicalProblem(difficulty: CodingDifficulty, language: AssessmentLanguage, fields: {
  title: string;
  description: string;
  input: string;
  output: string;
  starter: string;
  cases: [string, string][];
}): AssessmentQuestion {
  const cases = fields.cases.map(([input, expected_output], index): CodingTestCase => ({
    id: String(index + 1), input, expected_output, is_hidden: index !== 0,
  }));
  return {
    id: randomUUID(), order_index: 0, difficulty, languages: [language], marks: 25,
    title: fields.title, description: fields.description, topic: language,
    input_format: fields.input, output_format: fields.output, constraints: 'Use the provided interface and supported runtime.',
    starter_code: { [language]: fields.starter }, expected_behavior: fields.output,
    sample_cases: cases.slice(0, 1), hidden_test_cases: cases.slice(1), time_limit_seconds: 2, memory_limit_mb: 128,
  };
}

function sqlProblem(difficulty: CodingDifficulty) {
  const advanced = difficulty !== 'Easy';
  const ranked = difficulty === 'Hard';
  const fixtures = [
    [[1, 'Sales'], [2, 'Support'], [3, 'Billing']],
    [[1, 12], [1, null], [1, 7], [3, 14]],
  ];
  function expected(rows: [string, number][]) {
    const totals = [...new Set(rows.map(([, total]) => total))].sort((left, right) => right - left);
    return JSON.stringify(rows.map(([name, total]) => ranked ? [name, total, totals.indexOf(total) + 1] : advanced ? [name, total] : [name]));
  }
  const cases: [string, string][] = [
    [JSON.stringify(fixtures), expected([['Billing', 14], ['Sales', 19], ['Support', 0]])],
    [JSON.stringify([[[1, 'Tools'], [2, 'Platform'], [3, 'Data']], [[1, null], [1, 0], [2, 50], [2, 5]]]), expected([['Data', 0], ['Platform', 55], ['Tools', 0]])],
    [JSON.stringify([[[4, 'Data']], []]), expected([['Data', 0]])],
  ];
  return practicalProblem(difficulty, 'sql', {
    title: ranked ? 'Department sales ranking' : advanced ? 'Department sales report' : 'Department directory',
    description: ranked
      ? 'Write a single SQLite query that returns each department name, its total sales, and its dense rank by total sales descending. Include departments with no sales, treat NULL amounts as zero, share ranks for ties, and sort the final result alphabetically.'
      : advanced
      ? 'Write a single SQLite query that returns each department name and its total sales amount, sorted alphabetically. Include departments with no sales and treat NULL or missing amounts as zero.'
      : 'Write a single SQLite query that returns all department names, sorted alphabetically, including those with no sales.',
    input: 'Tables: departments(id INTEGER PRIMARY KEY, name TEXT), sales(department_id INTEGER, amount INTEGER NULL). The sample fixture lists rows for each table.',
    output: ranked ? 'Rows of (name, total_sales, sales_rank), sorted by name.' : advanced ? 'Rows of (name, total_sales), sorted by name.' : 'Rows of (name), sorted by name.',
    starter: 'SELECT\n  -- Write the query here\n', cases,
  });
}

function webProblems(difficulty: CodingDifficulty) {
  return [practicalProblem(difficulty, 'html', {
    title: 'Accessible contact form',
    description: 'Create a form with an email input with id and name "email", a visible label bound to that id, and a submit button. Use native HTML controls. The email is required.',
    input: 'No runtime input.', output: 'A semantic HTML form with an associated label, required email input and submit control.',
    starter: '<form>\n  <!-- Add the label and controls -->\n</form>',
    cases: [['form', '1'], ['label', '1'], ['email', '1'], ['submit', '1']],
  }), practicalProblem(difficulty, 'css', {
    title: 'Responsive cards layout',
    description: 'Write a stylesheet for a .cards container. Use Grid, a 1rem gap and two equal columns by default. At widths of 600px or less, use one column.',
    input: 'The page supplies a div with class="cards" containing the cards.',
    output: 'A two-column Grid that collapses at 600px.', starter: '.cards {\n  /* Write the desktop layout */\n}\n\n@media (max-width: 600px) {\n  /* Write the mobile layout */\n}',
    cases: [['grid', '1'], ['gap', '1'], ['columns', '1'], ['mobile', '1']],
  }), practicalProblem(difficulty, 'javascript', {
    title: 'Summarize API order data',
    description: 'Read a JSON array of order records from stdin. Print the sum of amount for paid orders. Ignore cancelled and pending orders and treat a missing amount as zero.',
    input: 'A JSON array of objects with status and optional amount keys.', output: 'Print the total as a number.',
    starter: "const orders = JSON.parse(require('fs').readFileSync(0, 'utf8'));\n// Print the paid total.\n",
    cases: [['[{"status":"paid","amount":20},{"status":"pending","amount":7}]', '20'], ['[]', '0'], ['[{"status":"paid"},{"status":"paid","amount":-3},{"status":"paid","amount":10}]', '7']],
  })];
}

export async function generateRoleAssessment(interview: Interview): Promise<AssessmentQuestion[]> {
  const role = interview.jobPosition;
  const context = `${role} ${interview.jobDescription || ''}`;
  const difficulty = assessmentDifficulty(interview);
  const languages = /\bpython\b/i.test(role) ? (['python'] as const)
    : /\bjava\b/i.test(role) ? (['java'] as const) : programmingLanguages;
  const practical = /full[\s-]*stack|front[\s-]*end|web developer/i.test(role)
    ? webProblems(difficulty)
    : /\bdatabase\b|\bsql\b|data analyst/i.test(role) || /\bsql\b.{0,25}\brequired\b/i.test(context)
    ? [sqlProblem(difficulty)] : [];
  const general = await generateCodingQuestions({
    jobPosition: role, jobDescription: interview.jobDescription || '', experienceLevel: interview.experience_level,
    difficulty, languages: [...languages], topics: [], questionCount: practical.length ? 1 : 2,
  });
  const programming = general.questions.map(question => ({
    ...question, languages: [...languages], marks: 25,
  }));
  if (programming.length === 0 || programming.some(question => !question.hidden_test_cases.length || !question.sample_cases.length)) {
    throw new Error('The Coding Round could not generate enough verified test cases. Please retry.');
  }
  return [...programming, ...practical].map((question, order_index) => ({ ...question, order_index }));
}

export function assessmentDifficulty(interview: Interview): CodingDifficulty {
  const firstQuestion = interview.questionList?.find(question => typeof question !== 'string' && question.difficulty);
  return interview.coding_config?.difficulty || (typeof firstQuestion === 'object' ? firstQuestion.difficulty : undefined) || 'Medium';
}

const markupJudge = String.raw`
from html.parser import HTMLParser
import re

class FormParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.forms = 0
        self.depth = 0
        self.tags = []
        self.label = None
        self.labels = set()

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == 'form':
            self.forms += 1
            self.depth += 1
        if self.depth:
            self.tags.append((tag, attrs))
            if tag == 'label':
                self.label = attrs.get('for')

    def handle_endtag(self, tag):
        if tag == 'form':
            self.depth = max(0, self.depth - 1)
        if tag == 'label':
            self.label = None

    def handle_data(self, data):
        if self.label and data.strip():
            self.labels.add(self.label)

if KIND == 'html':
    parser = FormParser()
    parser.feed(ANSWER)
    checks = {
        'form': parser.forms == 1,
        'label': 'email' in parser.labels,
        'email': any(t == 'input' and a.get('id') == 'email' and a.get('name') == 'email' and a.get('type') == 'email' and 'required' in a for t, a in parser.tags),
        'submit': any((t == 'button' and a.get('type', 'submit') == 'submit') or (t == 'input' and a.get('type') == 'submit') for t, a in parser.tags),
    }
else:
    def declarations(text):
        result = {}
        for selector, body in re.findall(r'([^{}]+)\{([^{}]*)\}', text):
            if '.cards' not in [part.strip() for part in selector.split(',')]:
                continue
            for item in body.split(';'):
                name, sep, value = item.partition(':')
                if sep:
                    result[name.strip().lower()] = re.sub(r'\s+', '', value.lower())
        return result
    css = re.sub(r'/\*[\s\S]*?\*/', '', ANSWER)
    query = r'@media\s*(?:screen\s+and\s*)?\(\s*max-width\s*:\s*600px\s*\)\s*\{((?:[^{}]|\{[^{}]*\})*)\}'
    mobile = re.search(query, css, re.I)
    base = declarations(re.sub(query, '', css, flags=re.I))
    narrow = declarations(mobile.group(1)) if mobile else {}
    checks = {
        'grid': base.get('display') == 'grid',
        'gap': base.get('gap') == '1rem',
        'columns': base.get('grid-template-columns') in ('repeat(2,1fr)', '1fr1fr'),
        'mobile': narrow.get('grid-template-columns') in ('repeat(1,1fr)', '1fr'),
    }
print(int(checks.get(input().strip(), False)))
`;

const sqlJudge = `
import sqlite3, sys
departments, sales = json.load(sys.stdin)
db = sqlite3.connect(':memory:')
db.executescript('CREATE TABLE departments(id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE sales(department_id INTEGER, amount INTEGER);')
db.executemany('INSERT INTO departments VALUES (?, ?)', departments)
db.executemany('INSERT INTO sales VALUES (?, ?)', sales)
allowed_functions = {'sum', 'total', 'count', 'coalesce', 'ifnull', 'round', 'avg', 'min', 'max', 'lower', 'upper', 'row_number', 'rank', 'dense_rank'}
def authorize(action, name, detail, database, source):
    allowed = action == sqlite3.SQLITE_SELECT or action == sqlite3.SQLITE_RECURSIVE
    allowed = allowed or (action == sqlite3.SQLITE_READ and name in ('departments', 'sales'))
    allowed = allowed or (action == sqlite3.SQLITE_FUNCTION and detail.lower() in allowed_functions)
    return sqlite3.SQLITE_OK if allowed else sqlite3.SQLITE_DENY
db.set_authorizer(authorize)
print(json.dumps(db.execute(ANSWER).fetchall(), ensure_ascii=False, separators=(',', ':')))
`;

export function buildSandboxSubmission(solution: AssessmentSolution) {
  const { language, source } = solution;
  if (language === 'html' || language === 'css' || language === 'sql') {
    const encoded = Buffer.from(source, 'utf8').toString('base64');
    const prefix = `import base64, json\nANSWER = base64.b64decode('${encoded}').decode('utf-8')\nKIND = '${language}'\n`;
    return { language: 'python' as const, sourceCode: prefix + (language === 'sql' ? sqlJudge : markupJudge) };
  }
  return { language, sourceCode: source };
}

export async function gradeAssessmentProblem(question: AssessmentQuestion, solution: AssessmentSolution, includeHidden: boolean) {
  const execution = await executeTestSuite({
    ...buildSandboxSubmission(solution), sampleCases: question.sample_cases,
    hiddenCases: includeHidden ? question.hidden_test_cases : [],
    timeLimitSeconds: question.time_limit_seconds, memoryLimitMb: question.memory_limit_mb,
  });
  if (!execution.totalTestCases || execution.results.some(result => ['Execution Service Unavailable', 'Internal Error'].includes(result.status))) {
    throw new Error('The code execution service is unavailable. Your round can be retried.');
  }
  return execution;
}

export function summarizeAssessmentExecution(question: AssessmentQuestion, solution: AssessmentSolution, execution: TestSuiteExecutionResult) {
  const correctness = execution.passedTestCases / execution.totalTestCases;
  const measured = ['python', 'java', 'cpp', 'javascript'].includes(solution.language);
  const efficient = execution.results.filter(test => test.passed &&
    (test.execution_time_ms ?? Infinity) <= question.time_limit_seconds * 750 &&
    (test.memory_used_kb ?? Infinity) <= question.memory_limit_mb * 768).length / execution.totalTestCases;
  const readable = solution.source.split(/\r?\n/).every(line => line.trimEnd().length <= 160);
  // Programming marks combine executed correctness, measured resource use and source readability.
  // Practical SQL and markup are scored against their own result-set and structural requirements.
  const credit = measured ? .85 * correctness + .1 * efficient + .05 * correctness * Number(readable) : correctness;
  return {
    id: question.id, passed: execution.passedTestCases, total: execution.totalTestCases, marks: question.marks, credit,
    averageTimeMs: execution.averageTimeMs, maxMemoryKb: execution.maxMemoryKb,
  };
}

export function summarizeUnansweredQuestion(question: AssessmentQuestion) {
  return {
    id: question.id,
    passed: 0,
    total: question.sample_cases.length + question.hidden_test_cases.length,
    marks: question.marks,
    credit: 0,
    unanswered: true,
  };
}

export function scoreRoleAssessment(results: { passed: number; total: number; marks: number; credit?: number }[]) {
  if (!results.length || results.some(result => result.total <= 0 || result.marks <= 0)) throw new Error('Incomplete assessment.');
  const available = results.reduce((sum, result) => sum + result.marks, 0);
  const earned = results.reduce((sum, result) => sum + result.marks * (result.credit ?? result.passed / result.total), 0);
  const score = Math.floor((earned / available * 100 + 1e-9) * 100) / 100;
  return { score, status: passesCodingRound(score) ? 'passed' as const : 'failed' as const };
}
