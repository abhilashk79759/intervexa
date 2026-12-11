import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as analyzeAnswerRoute } from '../app/api/interview/analyze-answer/route';
import {
  extractJobContext,
  extractTechnicalTaxonomy,
  isDuplicateQuestion,
  calculateQuestionSimilarity,
} from '../services/mlService';
import {
  cleanSpokenQuestion,
  isSingleQuestion,
  doesRevealAnswer,
  validateAndFormatQuestion,
} from '../services/questionQualityService';
import {
  generatePersonalizedInterviewQuestions,
  CandidateProfile,
  JobResumeMatch,
} from '../services/resumeService';
import { generateInterviewQuestions } from '../services/openRouterService';

describe('Enhanced Question Generation Engine & Dynamic Follow-Ups', () => {
  const sampleJobDescription = `
    Job Title: Senior AI & Full Stack Engineer
    
    Responsibilities:
    - Architect and build high-throughput microservices using Node.js and TypeScript.
    - Design and train deep learning models using PyTorch and Scikit-learn.
    - Optimize PostgreSQL database query execution plans and manage Redis caching.
    - Collaborate with product managers to deliver scalable AI solutions.
    
    Requirements:
    - 4+ years of experience with TypeScript, Python, and React.
    - Strong background in Machine Learning, PyTorch, and PostgreSQL.
    - Proven track record deploying microservices to Docker and AWS.
    
    Preferred Qualifications:
    - Experience with VAPI voice integration and LLM fine-tuning.
    - Familiarity with Kubernetes and vector embeddings.
  `;

  const sampleCandidateProfile: CandidateProfile = {
    personal: { name: 'Abhilash', email: 'abhilash@example.com', location: 'Bengaluru' },
    education: [
      {
        degree: 'Diploma in Electronics and Communication Engineering',
        branch: 'ECE',
        institution: 'Polytechnic',
        graduationYear: '2021',
      },
      {
        degree: 'B.E. in Artificial Intelligence and Machine Learning',
        branch: 'AIML',
        institution: 'Engineering College',
        graduationYear: '2024',
      },
    ],
    technicalSkills: {
      programmingLanguages: ['Python', 'TypeScript', 'SQL'],
      frameworks: ['React', 'Next.js', 'FastAPI'],
      libraries: ['PyTorch', 'Scikit-learn', 'Pandas'],
      databases: ['PostgreSQL', 'MongoDB'],
      cloudTechnologies: ['AWS'],
      devopsTools: ['Docker', 'Git'],
      aiMlTechnologies: ['Machine Learning', 'NLP', 'Vector Embeddings'],
      developmentTools: ['VS Code'],
      otherTechnicalSkills: ['System Design'],
    },
    experience: [],
    projects: [
      {
        projectName: 'ML-Based Mock Interview and Skill Evaluation System',
        projectDescription: 'Automated voice mock interview platform with real-time NLP feedback and speech analytics.',
        role: 'Lead AI Engineer',
        technologiesUsed: ['Python', 'FastAPI', 'PyTorch', 'Next.js', 'PostgreSQL'],
        methodsOrAlgorithms: ['TF-IDF Feature Mining', 'Cosine Similarity', 'Speech Evaluation'],
        resultsOrAchievements: ['Evaluated 500+ mock interviews with sub-2s latency'],
      },
    ],
    certifications: [
      {
        certificationName: 'Machine Learning Specialization',
        issuingOrganization: 'Coursera / DeepLearning.AI',
        year: '2023',
      },
    ],
    achievements: [],
  };

  const sampleMatch: JobResumeMatch = {
    matchedSkills: ['Python', 'TypeScript', 'PyTorch', 'PostgreSQL', 'Machine Learning', 'AWS'],
    missingOrUndemonstratedSkills: ['Kubernetes', 'VAPI'],
    relevantExperience: [],
    relevantProjects: ['ML-Based Mock Interview and Skill Evaluation System'],
    areasToVerify: ['Depth in PyTorch', 'VAPI voice integration'],
    matchSummary: '6 of 8 required skills matched.',
  };

  describe('1. Job Context and Technical Taxonomy Extraction', () => {
    it('extracts responsibilities, required skills, preferred skills, and taxonomy from Job Description', () => {
      const context = extractJobContext(sampleJobDescription);

      expect(context.responsibilities.length).toBeGreaterThanOrEqual(2);
      expect(context.responsibilities.some((r) => r.toLowerCase().includes('microservices') || r.toLowerCase().includes('architect'))).toBe(true);

      expect(context.requiredSkills.length).toBeGreaterThanOrEqual(1);
      expect(context.preferredSkills.length).toBeGreaterThanOrEqual(1);

      expect(context.allSkills.length).toBeGreaterThanOrEqual(4);
      expect(context.allSkills).toContain('python');
      expect(context.allSkills).toContain('typescript');
      expect(context.allSkills).toContain('pytorch');
      expect(context.allSkills).toContain('postgresql');

      // Categorized taxonomy
      expect(context.taxonomy.programmingLanguages).toContain('python');
      expect(context.taxonomy.frameworks).toContain('react');
      expect(context.taxonomy.libraries).toContain('pytorch');
      expect(context.taxonomy.databases).toContain('postgresql');
      expect(context.taxonomy.cloud).toContain('aws');
    });

    it('categorizes technical skills properly across domain groups', () => {
      const text = 'Full stack engineer with Python, React, Next.js, Docker, Kubernetes, AWS, and MongoDB';
      const taxonomy = extractTechnicalTaxonomy(text);

      expect(taxonomy.programmingLanguages).toContain('python');
      expect(taxonomy.frameworks).toContain('react');
      expect(taxonomy.tools).toContain('docker');
      expect(taxonomy.tools).toContain('kubernetes');
      expect(taxonomy.databases).toContain('mongodb');
      expect(taxonomy.cloud).toContain('aws');
    });
  });

  describe('2. Question Quality Check and Spoken Voice Formatting', () => {
    it('strips markdown, code blocks, lists, and symbols into clean spoken English', () => {
      const raw = '```python def solve(): pass ``` **Can you explain** how you would debug a `PostgreSQL` deadlock -> when transactions collide?';
      const cleaned = cleanSpokenQuestion(raw);

      expect(cleaned).not.toContain('```');
      expect(cleaned).not.toContain('**');
      expect(cleaned).not.toContain('`');
      expect(cleaned).not.toContain('->');
      expect(cleaned.endsWith('?')).toBe(true);
      expect(cleaned).toContain('PostgreSQL');
    });

    it('detects and rejects multi-question compounds that test more than one concept', () => {
      expect(isSingleQuestion('How would you handle caching in Redis?')).toBe(true);
      expect(isSingleQuestion('Can you explain Docker? And also how do you configure Kubernetes?')).toBe(false);
      expect(isSingleQuestion('What is indexing, and additionally why did you choose B-trees?')).toBe(false);
    });

    it('detects when a question inappropriately reveals the answer', () => {
      expect(doesRevealAnswer('How do you prevent SQL injection?')).toBe(false);
      expect(doesRevealAnswer('Since the answer is parameterized queries, why would you use them?')).toBe(true);
      expect(doesRevealAnswer('As we know the solution is using Redis, how do you set it up?')).toBe(true);
    });

    it('detects duplicate and highly similar questions using semantic token similarity', () => {
      const q1 = 'How would you handle database connection pooling in PostgreSQL?';
      const q2 = 'How would you manage PostgreSQL database connection pools under load?';
      const q3 = 'Can you describe a challenging project you built recently?';

      expect(isDuplicateQuestion(q2, [q1])).toBe(true);
      expect(isDuplicateQuestion(q3, [q1])).toBe(false);
    });

    it('validates question quality and returns formatted schema with skill and reason', () => {
      const raw = {
        question: 'Can you explain how you would handle overfitting in a machine learning model?',
        difficulty: 'Medium' as const,
        skill: 'Machine Learning',
        reason: 'Tests practical understanding of model generalization',
      };

      const result = validateAndFormatQuestion(raw, []);
      expect(result.isValid).toBe(true);
      expect(result.cleanedQuestion.question).toBe('Can you explain how you would handle overfitting in a machine learning model?');
      expect(result.cleanedQuestion.skill).toBe('Machine Learning');
      expect(result.cleanedQuestion.difficulty).toBe('Medium');
      expect(result.cleanedQuestion.reason).toBe('Tests practical understanding of model generalization');
    });
  });

  describe('3. Balanced Interview Progression & Grounded Questions', () => {
    it('generates personalized interview questions grounded strictly in candidate resume projects', async () => {
      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'AI Engineer',
        jobDescription: sampleJobDescription,
        duration: '20 mins',
        type: 'Technical',
        candidateProfile: sampleCandidateProfile,
        jobResumeMatch: sampleMatch,
      });

      expect(questions.length).toBeGreaterThanOrEqual(5);

      // Verify questions are grounded in the actual project: ML-Based Mock Interview and Skill Evaluation System
      const allText = questions.map((q) => q.question).join(' ');
      expect(allText).toContain('ML-Based Mock Interview and Skill Evaluation System');

      // Verify progressive difficulty: Easy -> Medium -> Hard
      const diffs = questions.map((q) => q.difficulty);
      expect(diffs).toContain('Easy');
      expect(diffs).toContain('Medium');
      expect(diffs).toContain('Hard');

      const easyIdx = diffs.indexOf('Easy');
      const hardIdx = diffs.lastIndexOf('Hard');
      expect(easyIdx).toBeLessThan(hardIdx);

      // Verify each question has skill and reason populated
      questions.forEach((q) => {
        expect(q.skill).toBeDefined();
        expect(typeof q.skill).toBe('string');
        expect(q.reason).toBeDefined();
        expect(typeof q.reason).toBe('string');
      });
    });

    it('generates role-grounded questions with progressive difficulty when no resume is provided', async () => {
      const questions = await generateInterviewQuestions({
        jobPosition: 'Senior Backend Engineer',
        jobDescription: 'Build microservices with Node.js, PostgreSQL, and Redis. Handle distributed caching and high throughput.',
        duration: '15 mins',
        type: 'Technical',
      });

      expect(questions.length).toBeGreaterThanOrEqual(4);
      const diffs = questions.map((q) => q.difficulty);
      expect(diffs[0]).toBe('Easy');

      // Verify clean question formatting
      questions.forEach((q) => {
        expect(q.question.endsWith('?')).toBe(true);
        expect(q.skill).toBeTruthy();
        expect(q.reason).toBeTruthy();
      });
    });
  });

  describe('4. Dynamic Follow-Up Question Generation for 5 Answer Qualities', () => {
    it('generates deeper follow-up when candidate gives a STRONG answer', async () => {
      const strongAnswer = `
        To handle high concurrent traffic and database bottlenecks, we introduced a multi-tier caching architecture with Redis.
        We configured connection pooling using pg-bouncer with a max pool size of 50 connections, and implemented read replicas
        with strict write-through cache invalidation. We also used composite B-tree indexes to bring p99 query latency down from 200ms to 8ms.
      `;

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: strongAnswer,
          question: 'How do you handle database scaling under heavy concurrent load?',
          jobPosition: 'Backend Engineer',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.success).toBe(true);
      expect(data.answerQuality).toBe('strong');
      expect(data.isFollowUpRecommended).toBe(true);
      expect(data.acknowledgment.toLowerCase()).toMatch(/makes sense|solid|good/);
      expect(data.question).toBeTruthy();
      expect(data.skill).toBeTruthy();
    });

    it('generates clarification question when candidate gives a PARTIALLY CORRECT answer', async () => {
      const partialAnswer = 'I usually add an index on the database table to make queries faster.';

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: partialAnswer,
          question: 'How do you optimize slow database queries?',
          jobPosition: 'Backend Engineer',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.success).toBe(true);
      expect(data.isFollowUpRecommended).toBe(true);
      expect(data.question.endsWith('?')).toBe(true);
    });

    it('prompts candidate to explain further when candidate gives an INCOMPLETE answer', async () => {
      const briefAnswer = 'We use Docker containers.';

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: briefAnswer,
          question: 'How do you deploy your applications to production?',
          jobPosition: 'DevOps Engineer',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.success).toBe(true);
      expect(data.answerQuality).toBe('incomplete');
      expect(data.question.toLowerCase()).toMatch(/expand|step by step|how|explain/);
    });

    it('smoothly moves to next question without repeated pressure when candidate says "I DONT KNOW"', async () => {
      const dontKnowAnswer = "I don't know much about Kubernetes, I have not used it before.";

      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: dontKnowAnswer,
          question: 'How do you configure pod autoscaling in Kubernetes?',
          jobPosition: 'Software Engineer',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data.success).toBe(true);
      expect(data.answerQuality).toBe('dont_know');
      // No aggressive follow-up pressure
      expect(data.isFollowUpRecommended).toBe(false);
      expect(data.acknowledgment.toLowerCase()).toMatch(/no problem|completely fine|move forward/);
      // Moves to a fresh relevant question
      expect(data.question).toBeTruthy();
      expect(data.question.endsWith('?')).toBe(true);
    });

    it('returns clean object matching exact required schema', async () => {
      const req = new NextRequest('http://localhost:3000/api/interview/analyze-answer', {
        method: 'POST',
        body: JSON.stringify({
          candidateAnswer: 'I use L1 and L2 regularization to penalize large weights and prevent overfitting.',
          question: 'Can you explain how you would handle overfitting in a machine learning model?',
          jobPosition: 'ML Engineer',
          candidateName: 'Abhilash',
          isIntroduction: false,
        }),
      });

      const res = await analyzeAnswerRoute(req);
      expect(res.status).toBe(200);
      const data = await res.json();

      expect(data).toHaveProperty('question');
      expect(data).toHaveProperty('category');
      expect(data).toHaveProperty('difficulty');
      expect(data).toHaveProperty('skill');
      expect(data).toHaveProperty('reason');
      expect(data).toHaveProperty('acknowledgment');
      expect(['Easy', 'Medium', 'Hard']).toContain(data.difficulty);
    });
  });
});
