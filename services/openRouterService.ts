/**
 * ML Based Mock Interview System
 * OpenRouter AI Service with integrated Machine Learning & NLP Evaluation Layer
 */

import axios from 'axios';
import { QuestionItem, EvaluationScores, CandidateDecision } from '@/types/database';
import { evaluateCandidateWithML, extractJobContext } from './mlService';
import { validateAndFormatQuestion } from './questionQualityService';

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';

export const isOpenRouterConfigured = (): boolean => {
  return Boolean(OPENROUTER_API_KEY) && !OPENROUTER_API_KEY.includes('your-openrouter');
};

export async function requestOpenRouterEvaluationJson(prompt: string, schema: object): Promise<string> {
  const response = await axios.post(
    'https://openrouter.ai/api/v1/chat/completions',
    {
      model: OPENROUTER_MODEL,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_schema', json_schema: { name: 'voice_evaluation', strict: true, schema } },
      temperature: 0.1,
    },
    {
      headers: { Authorization: `Bearer ${OPENROUTER_API_KEY}` },
      timeout: 30000,
    }
  );
  const content = response.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('OpenRouter returned no evaluation.');
  return content;
}

/**
 * AI Question Generation Engine (ML Based Mock Interview System)
 * Generates role-specific questions and expected key evaluation points from the job description
 */
export async function generateInterviewQuestions(params: {
  jobPosition: string;
  jobDescription: string;
  duration: string;
  type: string;
}): Promise<QuestionItem[]> {
  const { jobPosition, jobDescription, duration, type } = params;
  const jobContext = extractJobContext(jobDescription);

  if (isOpenRouterConfigured()) {
    try {
      const prompt = `You are the AI Question Generation Engine in the "ML Based Mock Interview System".
Generate a structured, balanced set of 5 to 6 insightful interview questions for a real-time voice interview screening.

ROLE CONTEXT:
Target Position: ${jobPosition}
Interview Focus Type: ${type}
Target Duration: ${duration}
Key Responsibilities: ${jobContext.responsibilities.slice(0, 3).join('; ') || 'Core engineering duties'}
Required Technical Skills: ${jobContext.requiredSkills.slice(0, 4).join(', ') || jobContext.allSkills.slice(0, 4).join(', ') || 'Domain fundamentals'}

VOICE INTERVIEW RULES & QUALITY CONSTRAINTS:
1. Balanced Flow & Progressive Difficulty:
   - Candidate background / motivation (Easy)
   - Technical fundamentals (Easy)
   - Technical intermediate implementation (Medium)
   - Practical scenario / problem-solving (Medium or Hard)
   - Advanced technical architecture / scaling (Hard)
   - Behavioral / engineering collaboration (Medium)
2. Ask ONE clear concept per question. Never combine multiple questions into one question.
3. Test practical understanding rather than memorization. Prefer:
   - "How would you..."
   - "Why would you choose..."
   - "What would happen if..."
   - "How would you debug..."
   - "How would you design..."
   - "What trade-offs would you consider?"
4. Questions must be answerable verbally within 30 to 120 seconds.
5. Use natural spoken English without markdown, code blocks, bullet points, or complex symbols.
6. Avoid duplicate or similar questions.

Respond strictly with valid JSON only. Do not add markdown backticks (\`\`\`json).
Return an array of objects matching this exact schema:
[
  {
    "question": "Can you explain how you would handle overfitting in a machine learning model?",
    "category": "Technical",
    "difficulty": "Easy | Medium | Hard",
    "skill": "Machine Learning",
    "reason": "Tests practical understanding of model generalization",
    "expectedKeyPoints": ["Regularization techniques", "Validation sets", "Cross-validation"]
  }
]`;

      const response = await axios.post(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          model: OPENROUTER_MODEL,
          messages: [
            {
              role: 'system',
              content: 'You are the AI Question Generation Engine of the ML Based Mock Interview System. Output strictly valid JSON arrays.',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: 0.6,
        },
        {
          headers: {
            Authorization: `Bearer ${OPENROUTER_API_KEY}`,
            'HTTP-Referer': 'https://ml-based-mock-interview-system.local',
            'X-Title': 'ML Based Mock Interview System',
            'Content-Type': 'application/json',
          },
          timeout: 25000,
        }
      );

      const content = response.data?.choices?.[0]?.message?.content;
      if (content) {
        const cleaned = content.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const validatedList: QuestionItem[] = [];
          const trackedTexts: string[] = [];

          for (const item of parsed) {
            const check = validateAndFormatQuestion(
              {
                question: item.question,
                category: item.category || type,
                difficulty: item.difficulty,
                skill: item.skill,
                reason: item.reason,
                expectedKeyPoints: item.expectedKeyPoints,
              },
              trackedTexts,
              { jobPosition }
            );

            if (check.cleanedQuestion) {
              validatedList.push(check.cleanedQuestion);
              trackedTexts.push(check.cleanedQuestion.question);
            }
          }

          if (validatedList.length >= 3) {
            // Sort progressively: Easy -> Medium -> Hard
            const diffWeight: Record<string, number> = { Easy: 1, Medium: 2, Hard: 3 };
            validatedList.sort((a, b) => (diffWeight[a.difficulty || 'Medium'] || 2) - (diffWeight[b.difficulty || 'Medium'] || 2));

            return validatedList.map((item, index) => ({
              ...item,
              id: `q-${index + 1}`,
            }));
          }
        }
      }
    } catch (err) {
      console.warn('OpenRouter API call failed or timed out, falling back to dynamic ML question generator:', err);
    }
  }

  // Dynamic ML Fallback Questions
  return generateFallbackQuestions(jobPosition, jobDescription, type);
}

function generateFallbackQuestions(position: string, description: string, type: string): QuestionItem[] {
  const isTech = type === 'Technical' || /developer|engineer|fullstack|frontend|backend|devops|data|ml|ai/i.test(position);
  const context = extractJobContext(description);

  const primarySkill = context.allSkills[0] || (isTech ? 'software architecture' : 'domain leadership');
  const secondarySkill = context.allSkills[1] || (isTech ? 'system performance' : 'project delivery');

  const rawQuestions: Partial<QuestionItem>[] = [];

  if (isTech) {
    // 1. Background (Easy)
    rawQuestions.push({
      question: `Could you introduce yourself and explain how your technical background prepares you for the ${position} role?`,
      category: 'Experience & Background',
      difficulty: 'Easy',
      skill: 'Background & Communication',
      reason: 'Evaluates verbal articulation, technical journey, and role alignment',
      expectedKeyPoints: ['Relevant tech stack exposure', 'Key past achievements', 'Communication clarity'],
    });

    // 2. Technical Fundamentals (Easy)
    rawQuestions.push({
      question: `In your work with ${primarySkill}, what core design patterns or principles do you prioritize when building robust production services?`,
      category: 'Technical Fundamentals',
      difficulty: 'Easy',
      skill: primarySkill,
      reason: `Assesses fundamental understanding of design patterns in ${primarySkill}`,
      expectedKeyPoints: ['Separation of concerns', 'Error boundaries and typing', 'Modularity and clean code'],
    });

    // 3. Technical Intermediate: Implementation & Debugging (Medium)
    rawQuestions.push({
      question: `How do you diagnose and debug a difficult bottleneck or unexpected regression in a ${primarySkill} service under concurrent user traffic?`,
      category: 'Problem-Solving & Debugging',
      difficulty: 'Medium',
      skill: `${primarySkill} Debugging`,
      reason: 'Tests systematic root cause analysis, profiling, and debugging methodology',
      expectedKeyPoints: ['Methodical debugging process', 'Observability and logs analysis', 'Profiling and load simulation'],
    });

    // 4. Engineering Best Practices & Quality (Medium)
    rawQuestions.push({
      question: `How do you ensure code maintainability, test coverage, and smooth continuous deployment when collaborating in an engineering team?`,
      category: 'Engineering Best Practices',
      difficulty: 'Medium',
      skill: 'CI/CD & Testing Strategy',
      reason: 'Evaluates automated testing rigor, code reviews, and deployment pipelines',
      expectedKeyPoints: ['CI/CD familiarity', 'Automated testing strategy', 'Peer code reviews'],
    });

    // 5. Advanced System Architecture & Scaling (Hard)
    rawQuestions.push({
      question: `Based on this role's requirements, can you walk me through an architecture or system design decision you made with ${secondarySkill} that significantly impacted scalability?`,
      category: 'System Architecture',
      difficulty: 'Hard',
      skill: 'System Architecture & Scaling',
      reason: 'Probes trade-off evaluation, scalability bottlenecks, and data layer decisions',
      expectedKeyPoints: ['Trade-off evaluation', 'Scalability considerations', 'Bottleneck identification'],
    });

    // 6. Technical Judgment / Behavioral (Medium)
    rawQuestions.push({
      question: `What trade-offs do you consider when deciding whether to refactor legacy code incrementally versus rewriting a component from scratch?`,
      category: 'Technical Judgment',
      difficulty: 'Medium',
      skill: 'Technical Judgment & Debt Stewardship',
      reason: 'Tests pragmatic engineering decision-making and business risk mitigation',
      expectedKeyPoints: ['Business impact', 'Regression risk mitigation', 'Incremental migration strategy'],
    });
  } else {
    // Non-technical / Leadership / Behavioral
    rawQuestions.push({
      question: `Please give a brief overview of your background and what motivated you to apply for the ${position} position.`,
      category: 'Introduction',
      difficulty: 'Easy',
      skill: 'Career Motivation',
      reason: 'Evaluates motivation, professional trajectory, and verbal delivery',
      expectedKeyPoints: ['Career trajectory', 'Motivation & alignment', 'Verbal delivery'],
    });

    rawQuestions.push({
      question: `Describe a complex project or challenge you led recently. What were the key obstacles and how did you navigate them?`,
      category: 'Problem-Solving & Leadership',
      difficulty: 'Medium',
      skill: 'Project Leadership',
      reason: 'Evaluates strategic thinking, execution, and obstacle mitigation',
      expectedKeyPoints: ['Strategic thinking', 'Resourcefulness', 'Measurable outcome'],
    });

    rawQuestions.push({
      question: `Tell me about a situation where you had to manage differing opinions or cross-functional conflict in a team. How did you achieve alignment?`,
      category: 'Communication & Collaboration',
      difficulty: 'Medium',
      skill: 'Stakeholder Alignment',
      reason: 'Tests diplomatic communication, conflict resolution, and active listening',
      expectedKeyPoints: ['Active listening', 'Empathy', 'Diplomatic conflict resolution'],
    });

    rawQuestions.push({
      question: `How do you prioritize competing deadlines and high-pressure deliverables when engineering resources or timelines are constrained?`,
      category: 'Execution & Prioritization',
      difficulty: 'Hard',
      skill: 'Resource Management',
      reason: 'Tests decision frameworks and communication under tight constraints',
      expectedKeyPoints: ['Framework for prioritization', 'Stakeholder communication', 'Adaptability'],
    });

    rawQuestions.push({
      question: `Where do you see yourself adding immediate value to our team and initiatives within your first 90 days?`,
      category: 'Role Impact',
      difficulty: 'Easy',
      skill: 'Onboarding & Strategic Vision',
      reason: 'Assesses proactivity, domain awareness, and goal orientation',
      expectedKeyPoints: ['Understanding of role scope', 'Proactive mindset', 'Goal orientation'],
    });
  }

  // Validate through Question Quality Check
  const validatedList: QuestionItem[] = [];
  const trackedTexts: string[] = [];

  for (const raw of rawQuestions) {
    const check = validateAndFormatQuestion(raw, trackedTexts, { jobPosition: position });
    if (check.cleanedQuestion) {
      validatedList.push(check.cleanedQuestion);
      trackedTexts.push(check.cleanedQuestion.question);
    }
  }

  // Sort by progressive difficulty: Easy -> Medium -> Hard
  const diffWeight: Record<string, number> = { Easy: 1, Medium: 2, Hard: 3 };
  validatedList.sort((a, b) => (diffWeight[a.difficulty || 'Medium'] || 2) - (diffWeight[b.difficulty || 'Medium'] || 2));

  return validatedList.map((q, idx) => ({
    ...q,
    id: `q-${idx + 1}`,
  }));
}

/**
 * Evaluates candidate interview transcript using the hybrid ML Embedding + LLM qualitative pipeline
 */
export async function evaluateInterviewTranscript(params: {
  jobPosition: string;
  jobDescription: string;
  transcript: string;
  questionList?: any;
}): Promise<{
  scores: EvaluationScores;
  recommendations: string;
  decision: CandidateDecision;
}> {
  const { jobPosition, jobDescription, transcript, questionList = [] } = params;

  // 1. Extract expected keypoints from questions
  const expectedKeyPoints: string[] = [];
  if (Array.isArray(questionList)) {
    questionList.forEach((q: any) => {
      if (q && Array.isArray(q.expectedKeyPoints)) {
        expectedKeyPoints.push(...q.expectedKeyPoints);
      }
    });
  }

  if (expectedKeyPoints.length === 0) {
    expectedKeyPoints.push(
      'Relevant domain experience',
      'Technical proficiency and system architecture',
      'Problem-solving methodology',
      'Clarity and structure in communication'
    );
  }

  // 2. Compute Machine Learning Vector Cosine Similarity & Linguistic Fluency
  const mlResult = evaluateCandidateWithML({
    expectedKeyPoints,
    candidateTranscript: transcript,
    jobDescription,
  });

  // 3. Qualitative Evaluation via OpenRouter LLM (conditioned on ML metrics)
  if (isOpenRouterConfigured()) {
    try {
      const prompt = `You are the Evaluation Engine in the "ML Based Mock Interview System".
Evaluate the candidate interview transcript for the role of: "${jobPosition}".

Job Description:
${jobDescription}

Candidate Interview Transcript:
${transcript}

Underlying Machine Learning Pre-computed Metrics:
- Semantic Cosine Vector Similarity: ${mlResult.similarityScore}% (${mlResult.similarityScoreOutOfTen}/10)
- Semantically Covered Keypoints: ${mlResult.matchedKeyPoints.join(', ') || 'General coverage'}
- Linguistic Confidence Score: ${mlResult.linguisticMetrics.confidenceScore}/10
- Filler Word Ratio: ${mlResult.linguisticMetrics.fillerWordRatio}%
- Vocabulary Richness: ${mlResult.linguisticMetrics.vocabularyRichness}%

Synthesize these findings and evaluate the candidate across 5 numerical criteria (1 to 10 integer):
1. technical: Technical depth, conceptual accuracy, architectural reasoning
2. communication: Clarity, fluency, structure, tone
3. problem_solving: Analytical structure, critical thinking, handling edge cases
4. experience: Relevance of practical background, past projects
5. overall: Composite balanced score (1 to 10)

Provide:
- A structured evaluation summary citing strengths, areas for improvement, and ML alignment notes.
- A definitive decision: strictly either "selected" (overall >= 7), "re-evaluate" (overall 5-6), or "rejected" (overall < 5).

Respond strictly in valid JSON format with NO markdown backticks:
{
  "scores": {
    "technical": 8,
    "communication": 8,
    "problem_solving": 7,
    "experience": 8,
    "overall": 8
  },
  "recommendations": "Detailed evaluation summary...",
  "decision": "selected"
}`;

      const response = await axios.post(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          model: OPENROUTER_MODEL,
          messages: [
            {
              role: 'system',
              content: 'You are the evaluation engine of the ML Based Mock Interview System. Output strictly valid JSON.',
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          temperature: 0.3,
        },
        {
          headers: {
            Authorization: `Bearer ${OPENROUTER_API_KEY}`,
            'HTTP-Referer': 'https://ml-based-mock-interview-system.local',
            'X-Title': 'ML Based Mock Interview System',
            'Content-Type': 'application/json',
          },
          timeout: 30000,
        }
      );

      const content = response.data?.choices?.[0]?.message?.content;
      if (content) {
        const cleaned = content.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (parsed.scores && parsed.decision) {
          return {
            scores: {
              technical: Number(parsed.scores.technical) || 7,
              communication: Number(parsed.scores.communication) || 7,
              problem_solving: Number(parsed.scores.problem_solving) || 7,
              experience: Number(parsed.scores.experience) || 7,
              overall: Number(parsed.scores.overall) || 7,
              ml_similarity_score: mlResult.similarityScore,
              linguistic_metrics: mlResult.linguisticMetrics,
            },
            recommendations: parsed.recommendations || 'Solid interview performance.',
            decision: (['selected', 'rejected', 're-evaluate'].includes(parsed.decision)
              ? parsed.decision
              : 're-evaluate') as CandidateDecision,
          };
        }
      }
    } catch (err) {
      console.warn('OpenRouter evaluation failed, fallback scoring applied:', err);
    }
  }

  // Fallback intelligent heuristic evaluator with ML integration
  return evaluateFallbackTranscript(transcript, jobPosition, mlResult);
}

function evaluateFallbackTranscript(
  transcript: string, 
  position: string,
  mlResult: ReturnType<typeof evaluateCandidateWithML>
): {
  scores: EvaluationScores;
  recommendations: string;
  decision: CandidateDecision;
} {
  const words = transcript.trim().split(/\s+/).length;
  const hasSubstance = words > 50;
  const isExtensive = words > 140;

  const technical = isExtensive ? 8 : (hasSubstance ? 7 : 5);
  const communication = isExtensive ? 9 : (hasSubstance ? 7 : 6);
  const problem_solving = isExtensive ? 8 : (hasSubstance ? 6 : 5);
  const experience = isExtensive ? 8 : (hasSubstance ? 7 : 5);
  const overall = Math.round((technical + communication + problem_solving + experience + mlResult.similarityScoreOutOfTen) / 5);

  // Requirement: AI never auto-decides. Initial status remains 're-evaluate' for recruiter determination.
  const decision: CandidateDecision = 're-evaluate';

  const aiAssessment =
    overall >= 7 && mlResult.similarityScore >= 60
      ? 'Strong candidate profile. Recommended for recruiter review to advance.'
      : overall >= 5
      ? 'Borderline threshold. Recruiter review recommended to assess specific depth.'
      : 'Did not meet the prerequisite semantic alignment or technical depth for this level.';

  const recommendations = `Candidate completed the automated interview screening for ${position} within the ML Based Mock Interview System.
• ML Semantic Cosine Match: ${mlResult.similarityScore}% vector alignment against target evaluation rubrics.
• Linguistic Fluency: Confidence rated at ${mlResult.linguisticMetrics.confidenceScore}/10 with a ${mlResult.linguisticMetrics.fillerWordRatio}% filler word ratio (${mlResult.linguisticMetrics.sentimentPolarity} delivery).
• Key Domain Checkpoints: ${
    mlResult.matchedKeyPoints.length > 0
      ? `Covered [${mlResult.matchedKeyPoints.slice(0, 3).join(', ')}]`
      : 'General topical responses provided'
  }.
• AI Assessment: ${aiAssessment}`;

  return {
    scores: {
      technical,
      communication,
      problem_solving,
      experience,
      overall,
      ml_similarity_score: mlResult.similarityScore,
      linguistic_metrics: mlResult.linguisticMetrics,
    },
    recommendations,
    decision,
  };
}
