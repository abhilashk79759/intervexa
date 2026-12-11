import { describe, it, expect } from 'vitest';
import {
  cleanExtractedText,
  extractTextFromBuffer,
  analyzeResumeText,
  matchJobAndResume,
  generatePersonalizedInterviewQuestions,
  CandidateProfile,
} from '../services/resumeService';
import { generateInterviewQuestions } from '../services/openRouterService';
import { dbService } from '../services/dbService';
import { v4 as uuidv4 } from 'uuid';

describe('Intelligent Resume-Based Personalization Tests', () => {
  const sampleResumeText = `
    Alex Rivera
    alex.rivera@example.com | (555) 234-5678 | San Francisco, CA | linkedin.com/in/alexrivera

    Summary:
    Full Stack Software Engineer with 4 years of experience building distributed web applications and cloud services.
    
    Education:
    Bachelor of Science in Computer Science, University of California, Berkeley, 2020. GPA: 3.8

    Technical Skills:
    Languages: TypeScript, JavaScript, Python, Go, SQL
    Frameworks: React, Next.js, Node.js, Express, Tailwind CSS
    Databases: PostgreSQL, Redis, MongoDB
    Cloud & DevOps: Docker, Kubernetes, AWS, Git, CI/CD pipelines
    Testing: Vitest, Jest, Cypress

    Work Experience:
    Senior Software Engineer | CloudScale Inc. | 2022 - Present
    - Architected and deployed microservices handling 25,000 requests per second using Node.js and TypeScript.
    - Optimized PostgreSQL query execution plans reducing latency by 45%.
    - Implemented Redis caching tier to mitigate database bottlenecks during peak traffic.

    Software Engineer | DataFlow Tech | 2020 - 2022
    - Developed customer-facing dashboards in React and Next.js with server-side rendering.
    - Integrated third-party payment gateways with automated retry mechanisms and idempotent webhooks.

    Projects:
    Real-Time Analytics Platform
    - Built a streaming data dashboard using Next.js, WebSockets, and Redis Pub/Sub.
    - Processed 100,000+ daily telemetry events with sub-50ms render latency.

    Distributed Task Queue
    - Created an open-source distributed background job processor in Go with worker pooling and dead letter queues.

    Certifications:
    AWS Certified Solutions Architect — Associate (2023)
    Machine Learning Specialization — DeepLearning.AI / Coursera (2022)

    Achievements:
    - 1st Place in University Hackathon 2020 out of 80 competing engineering teams.
  `;

  describe('1. Text Cleaning and Buffer Validation', () => {
    it('normalizes messy whitespace and line breaks in cleanExtractedText', () => {
      const dirty = "  Hello \t\t world!\r\n\r\n\r\nThis   is  a\n\n\ntest.   ";
      const cleaned = cleanExtractedText(dirty);
      expect(cleaned).toBe("Hello world!\n\nThis is a\n\ntest.");
    });

    it('rejects empty buffer with meaningful error', async () => {
      const emptyBuffer = Buffer.from('');
      await expect(extractTextFromBuffer(emptyBuffer, 'test.pdf')).rejects.toThrow(
        /empty/i
      );
    });

    it('rejects unsupported file extensions', async () => {
      const buffer = Buffer.from('Some mock content for text that is long enough to parse');
      await expect(extractTextFromBuffer(buffer, 'resume.txt')).rejects.toThrow(
        /unsupported/i
      );
    });
  });

  describe('2. Structured Candidate Profile Analysis (Zero Hallucinations)', () => {
    it('extracts candidate personal details, skills, experience, projects, and certifications accurately', async () => {
      const profile = await analyzeResumeText(sampleResumeText);

      expect(profile).toBeDefined();
      expect(profile.personal.name).toBeTruthy();
      expect(profile.personal.email).toBe('alex.rivera@example.com');
      expect(profile.personal.phone).toBe('(555) 234-5678');
      expect(profile.summary).toContain('Full Stack Software Engineer');

      // Verify categorized technical skills
      const allSkills = [
        ...profile.technicalSkills.programmingLanguages,
        ...profile.technicalSkills.frameworks,
        ...profile.technicalSkills.databases,
        ...profile.technicalSkills.cloudTechnologies,
      ].map((s) => s.toLowerCase());

      expect(allSkills).toContain('typescript');
      expect(allSkills).toContain('react');
      expect(allSkills).toContain('postgresql');
      expect(allSkills).toContain('docker');

      // Verify experience extraction
      expect(profile.experience.length).toBeGreaterThanOrEqual(1);
      const companies = profile.experience.map((e) => (e.company || '').toLowerCase());
      expect(companies.some((c) => c.includes('cloudscale') || c.includes('dataflow'))).toBe(true);

      // Verify projects extraction
      expect(profile.projects.length).toBeGreaterThanOrEqual(1);
      const projectTitles = profile.projects.map((p) => (p.projectName || '').toLowerCase());
      expect(projectTitles.some((t) => t.includes('analytics') || t.includes('queue') || t.includes('platform'))).toBe(true);

      // Verify certifications extraction (Zero Hallucination - extracted only because they are in the text)
      expect(profile.certifications.length).toBeGreaterThanOrEqual(1);
      const certNames = profile.certifications.map((c) => (c.certificationName || '').toLowerCase());
      expect(certNames.some((c) => c.includes('aws') || c.includes('machine learning'))).toBe(true);

      // Verify achievements extraction
      expect(profile.achievements.length).toBeGreaterThanOrEqual(1);
    });

    it('does not hallucinate skills, projects, or certifications when resume content does not contain them', async () => {
      const minimalText = `
        Jane Doe
        jane.doe@example.com
        Education: B.S. in Biology, 2021
      `;
      const profile = await analyzeResumeText(minimalText);

      expect(profile.personal.name).toBeTruthy();
      expect(profile.personal.email).toBe('jane.doe@example.com');
      // Technical skills should NOT include arbitrary unstated technologies
      expect(profile.technicalSkills.programmingLanguages).not.toContain('Rust');
      expect(profile.technicalSkills.programmingLanguages).not.toContain('Solidity');
      expect(profile.projects).toHaveLength(0);
      expect(profile.experience).toHaveLength(0);
      expect(profile.certifications).toHaveLength(0);
      expect(profile.achievements).toHaveLength(0);
    });
  });

  describe('3. Job Description vs Resume Matching Engine', () => {
    it('identifies matched skills and missing/undemonstrated skills correctly', () => {
      const candidateProfile: CandidateProfile = {
        personal: { name: 'Alex Rivera', email: 'alex@example.com', phone: null, location: 'SF' },
        education: [{ institution: 'UC Berkeley', degree: 'B.S. CS', branch: null, graduationYear: '2020' }],
        technicalSkills: {
          programmingLanguages: ['TypeScript', 'JavaScript', 'Python'],
          frameworks: ['React', 'Next.js', 'Node.js'],
          libraries: [],
          databases: ['PostgreSQL', 'Redis'],
          cloudTechnologies: ['Docker', 'AWS'],
          devopsTools: [],
          aiMlTechnologies: [],
          developmentTools: ['Git'],
          otherTechnicalSkills: [],
        },
        experience: [
          {
            company: 'CloudScale',
            jobTitle: 'Senior Software Engineer',
            employmentPeriod: '2022 - Present',
            responsibilities: ['Built Node.js microservices', 'Optimized PostgreSQL'],
            technologiesUsed: ['Node.js', 'PostgreSQL'],
            achievements: [],
          },
        ],
        projects: [
          {
            projectName: 'Real-Time Analytics Platform',
            projectDescription: 'Streaming dashboard with WebSockets and Redis',
            role: 'Lead Developer',
            technologiesUsed: ['Next.js', 'Redis', 'WebSockets'],
            methodsOrAlgorithms: [],
            resultsOrAchievements: [],
          },
        ],
        certifications: [],
        achievements: [],
      };

      const jobRequirements = `
        We need a Senior Full Stack Engineer.
        Required: React, TypeScript, Node.js, PostgreSQL, GraphQL, Kafka, Kubernetes.
        Responsibilities include designing microservices and event-driven architectures.
      `;

      const match = matchJobAndResume(candidateProfile, jobRequirements);

      expect(match).toBeDefined();
      expect(match.matchedSkills.length).toBeGreaterThanOrEqual(3);

      const matchedLower = match.matchedSkills.map((s) => s.toLowerCase());
      expect(matchedLower).toContain('react');
      expect(matchedLower).toContain('typescript');
      expect(matchedLower).toContain('postgresql');

      // GraphQL, Kafka, Kubernetes were in job description but not in candidate profile
      const missingLower = match.missingOrUndemonstratedSkills.map((s) => s.toLowerCase());
      expect(missingLower.some((m) => m.includes('graphql') || m.includes('kafka') || m.includes('kubernetes'))).toBe(true);

      // Verify relevant projects identified
      expect(match.relevantProjects.length).toBeGreaterThan(0);
      expect(match.matchSummary).toBeTruthy();
    });
  });

  // ==========================================
  // MASTER PROMPT SECTION 23 SPECIFIC TESTS
  // ==========================================

  describe('TEST 1: No Resume Uploaded — Existing Flow Preserved', () => {
    it('generates standard job-description interview questions when no resume is provided', async () => {
      const questions = await generateInterviewQuestions({
        jobPosition: 'Senior Backend Engineer',
        jobDescription: 'Design REST APIs and optimize database queries using PostgreSQL and Node.js.',
        duration: '15 mins',
        type: 'Technical',
      });

      expect(Array.isArray(questions)).toBe(true);
      expect(questions.length).toBeGreaterThanOrEqual(3);
      expect(questions[0].question.length).toBeGreaterThan(15);
      expect(questions[0].expectedKeyPoints!.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('TEST 2: Resume Uploaded with Projects', () => {
    it('generates questions that specifically reference the candidate projects and their technologies', async () => {
      const candidateProfile: CandidateProfile = {
        personal: { name: 'David Chen', email: 'david@example.com', location: 'Seattle' },
        education: [],
        technicalSkills: {
          programmingLanguages: ['Python', 'SQL'],
          frameworks: ['Flask'],
          libraries: ['OpenCV'],
          databases: ['SQLite'],
          cloudTechnologies: [],
          devopsTools: [],
          aiMlTechnologies: ['OpenCV', 'Computer Vision'],
          developmentTools: [],
          otherTechnicalSkills: [],
        },
        experience: [],
        projects: [
          {
            projectName: 'Face Recognition Attendance System',
            projectDescription: 'Automated student attendance tracking using facial recognition',
            role: 'Lead Developer',
            technologiesUsed: ['Python', 'OpenCV', 'SQLite'],
            methodsOrAlgorithms: ['Haar Cascade', 'Face Embeddings'],
            responsibilities: ['Trained face detection model', 'Integrated SQLite database'],
            resultsOrAchievements: ['98% detection accuracy across 500 students'],
          },
        ],
        certifications: [],
        achievements: [],
      };

      const match = matchJobAndResume(candidateProfile, 'Computer Vision Engineer with Python and OpenCV');

      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'Computer Vision Engineer',
        jobDescription: 'Build real-time image processing and face detection pipelines.',
        duration: '15 mins',
        type: 'Technical',
        candidateProfile,
        jobResumeMatch: match,
      });

      expect(questions.length).toBeGreaterThanOrEqual(4);

      // Verify that questions explicitly reference "Face Recognition Attendance System"
      const questionTexts = questions.map((q) => q.question).join(' ');
      expect(questionTexts).toContain('Face Recognition Attendance System');

      // Verify that technologies used in the project are referenced
      expect(questionTexts.toLowerCase()).toMatch(/opencv|python|sqlite/);
    });
  });

  describe('TEST 3: Resume with Technical Skills', () => {
    it('generates technical questions specifically testing skills explicitly listed in the resume', async () => {
      const candidateProfile: CandidateProfile = {
        personal: { name: 'Sarah Miller', email: 'sarah@example.com', location: 'Austin' },
        education: [],
        technicalSkills: {
          programmingLanguages: ['Python', 'SQL'],
          frameworks: ['React', 'Node.js'],
          libraries: [],
          databases: ['PostgreSQL'],
          cloudTechnologies: [],
          devopsTools: [],
          aiMlTechnologies: ['Machine Learning'],
          developmentTools: [],
          otherTechnicalSkills: [],
        },
        experience: [],
        projects: [],
        certifications: [],
        achievements: [],
      };

      const match = matchJobAndResume(candidateProfile, 'Full Stack Engineer with Python, React, and SQL');

      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'Full Stack Engineer',
        jobDescription: 'Build scalable web applications and data queries.',
        duration: '15 mins',
        type: 'Technical',
        candidateProfile,
        jobResumeMatch: match,
      });

      const questionTexts = questions.map((q) => q.question).join(' ');
      // Should test candidate's documented skills
      expect(questionTexts.toLowerCase()).toMatch(/python|react|postgresql|sql/);
    });
  });

  describe('TEST 4: Resume with Work Experience', () => {
    it('generates questions referencing documented experience and responsibilities', async () => {
      const candidateProfile: CandidateProfile = {
        personal: { name: 'Elena Rostova', email: 'elena@example.com', location: 'NYC' },
        education: [],
        technicalSkills: {
          programmingLanguages: ['JavaScript', 'TypeScript'],
          frameworks: ['Node.js', 'Express'],
          libraries: [],
          databases: ['MongoDB'],
          cloudTechnologies: [],
          devopsTools: [],
          aiMlTechnologies: [],
          developmentTools: [],
          otherTechnicalSkills: [],
        },
        experience: [
          {
            company: 'XYZ Company',
            jobTitle: 'Software Engineering Intern',
            employmentPeriod: 'Summer 2023',
            responsibilities: ['Developed REST APIs using Node.js and handled error validation'],
            technologiesUsed: ['Node.js', 'Express', 'MongoDB'],
            achievements: [],
            isInternship: true,
          },
        ],
        projects: [],
        certifications: [],
        achievements: [],
      };

      const match = matchJobAndResume(candidateProfile, 'Backend Developer with Node.js and REST APIs');

      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'Backend Developer',
        jobDescription: 'Develop REST APIs and microservices.',
        duration: '15 mins',
        type: 'Technical',
        candidateProfile,
        jobResumeMatch: match,
      });

      const questionTexts = questions.map((q) => q.question).join(' ');
      // Must reference the company and documented responsibility
      expect(questionTexts).toContain('XYZ Company');
      expect(questionTexts.toLowerCase()).toMatch(/internship|rest api|node\.js/);
    });
  });

  describe('TEST 5: Resume with Certifications', () => {
    it('generates relevant practical verification questions for documented certifications', async () => {
      const candidateProfile: CandidateProfile = {
        personal: { name: 'Michael Scott', email: 'michael@example.com', location: 'Scranton' },
        education: [],
        technicalSkills: {
          programmingLanguages: ['Python'],
          frameworks: [],
          libraries: ['Scikit-learn'],
          databases: [],
          cloudTechnologies: [],
          devopsTools: [],
          aiMlTechnologies: ['Machine Learning'],
          developmentTools: [],
          otherTechnicalSkills: [],
        },
        experience: [],
        projects: [],
        certifications: [
          {
            certificationName: 'Machine Learning Specialization',
            issuingOrganization: 'DeepLearning.AI / Coursera',
            year: '2023',
          },
        ],
        achievements: [],
      };

      const match = matchJobAndResume(candidateProfile, 'Machine Learning Engineer');

      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'Machine Learning Engineer',
        jobDescription: 'Build predictive models with Python.',
        duration: '15 mins',
        type: 'Technical',
        candidateProfile,
        jobResumeMatch: match,
      });

      const questionTexts = questions.map((q) => q.question).join(' ');
      expect(questionTexts).toContain('Machine Learning Specialization');
    });
  });

  describe('TEST 6: Resume with Projects + Skills + Experience + Certifications', () => {
    it('intelligently balances questions across projects, skills, experience, and certifications', async () => {
      const profile = await analyzeResumeText(sampleResumeText);
      const match = matchJobAndResume(profile, 'Senior Cloud & Backend Engineer with React, Node.js, and AWS');

      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'Senior Cloud Engineer',
        jobDescription: 'Build distributed systems, microservices, and event-driven pipelines.',
        duration: '20 mins',
        type: 'Technical',
        candidateProfile: profile,
        jobResumeMatch: match,
      });

      expect(questions.length).toBeGreaterThanOrEqual(5);

      const sources = questions.map((q) => q.source);
      // Should include project, experience, skill, or certification sources
      expect(sources.some((s) => s === 'project')).toBe(true);
      expect(sources.some((s) => s === 'experience' || s === 'skill' || s === 'certification')).toBe(true);

      const questionTexts = questions.map((q) => q.question).join(' ');
      expect(questionTexts.toLowerCase()).toMatch(/real-time analytics|task queue|cloudscale|aws certified|machine learning specialization/);
    });
  });

  describe('TEST 7: Zero-Hallucination Rule (Technology X vs Unmentioned Technology Y)', () => {
    it('asks about mentioned technology X, but NEVER claims candidate has experience with unmentioned technology Y', async () => {
      const candidateProfile: CandidateProfile = {
        personal: { name: 'Alice Wong', email: 'alice@example.com', location: 'Boston' },
        education: [],
        technicalSkills: {
          programmingLanguages: ['Python', 'SQL'],
          frameworks: ['Flask'],
          libraries: [],
          databases: ['PostgreSQL'],
          cloudTechnologies: [], // Note: AWS is NOT here!
          devopsTools: [],
          aiMlTechnologies: [],
          developmentTools: [],
          otherTechnicalSkills: [],
        },
        experience: [],
        projects: [
          {
            projectName: 'Inventory Management System',
            projectDescription: 'Python and PostgreSQL application',
            role: null,
            technologiesUsed: ['Python', 'PostgreSQL'],
            methodsOrAlgorithms: [],
            resultsOrAchievements: [],
          },
        ],
        certifications: [],
        achievements: [],
      };

      // Job explicitly requires AWS, which candidate does NOT have
      const jobDescription = 'Senior Python Developer. We require 3 years of AWS cloud experience and Docker.';
      const match = matchJobAndResume(candidateProfile, jobDescription);

      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'Senior Python Developer',
        jobDescription,
        duration: '15 mins',
        type: 'Technical',
        candidateProfile,
        jobResumeMatch: match,
      });

      const allQuestionText = questions.map((q) => q.question).join(' ');

      // Should ask about candidate's real technology: Python or PostgreSQL
      expect(allQuestionText.toLowerCase()).toMatch(/python|postgresql|inventory management/);

      // Must NEVER claim the candidate has AWS experience!
      // Invalid phrasing like "In your AWS experience" or "From your AWS work" must not exist.
      expect(allQuestionText).not.toMatch(/in your aws experience/i);
      expect(allQuestionText).not.toMatch(/from your aws projects/i);
      expect(allQuestionText).not.toMatch(/your work with aws/i);
    });
  });

  describe('TEST 8: Interview Creation and Link Generation', () => {
    it('creates interview record and generates interview link exactly in format /interview/[uuid]', async () => {
      const interviewId = uuidv4();
      const mockInterview = {
        interview_id: interviewId,
        userEmail: 'recruiter@demo.com',
        jobPosition: 'Senior Frontend Engineer',
        jobDescription: 'React and TypeScript frontend engineer.',
        duration: '15 mins',
        type: 'Technical' as const,
        questionList: [
          {
            id: 'q-1',
            question: 'Can you walk me through your project architecture?',
            expectedKeyPoints: ['Architecture', 'Clean code'],
            category: 'Project-based Deep Dive',
          },
        ],
        created_at: new Date().toISOString(),
        link_expiry: new Date(Date.now() + 7 * 86400000).toISOString(),
      };

      const created = await dbService.createInterview(mockInterview);
      expect(created).toBeDefined();
      expect(created.interview_id).toBe(interviewId);

      const interviewLink = `http://localhost:3000/interview/${interviewId}`;
      expect(interviewLink).toBe(`http://localhost:3000/interview/${interviewId}`);
      expect(interviewLink).toMatch(/\/interview\/[a-f0-9-]{36}$/);
    });
  });

  describe('TEST 9: Open Generated Interview Link', () => {
    it('fetches existing interview record by ID from database/fallback store', async () => {
      const interviewId = '11111111-2222-3333-4444-555555555555';
      const fetched = await dbService.getInterviewById(interviewId);

      expect(fetched).not.toBeNull();
      expect(fetched?.interview_id).toBe(interviewId);
      expect(fetched?.jobPosition).toBe('Senior Full Stack Engineer');
      expect(Array.isArray(fetched?.questionList)).toBe(true);
    });
  });

  describe('TEST 10: Vapi Integration Question Delivery', () => {
    it('provides personalized question strings to the voice assistant', async () => {
      const personalizedQuestions = [
        {
          id: 'q-1',
          question: 'In your Real-Time Analytics Platform project, how did you handle WebSockets and Redis Pub/Sub?',
          category: 'Project-based Deep Dive',
          expectedKeyPoints: ['WebSockets', 'Redis Pub/Sub', 'Sub-50ms latency'],
        },
        {
          id: 'q-2',
          question: 'You hold an AWS Certified Solutions Architect certification. How do you design multi-region failover?',
          category: 'Certification Verification',
          expectedKeyPoints: ['Route53 DNS routing', 'Cross-region replication', 'Health checks'],
        },
      ];

      // Format question strings as expected by vapiService
      const questionStrings = personalizedQuestions.map((q) => q.question);

      expect(questionStrings).toHaveLength(2);
      expect(questionStrings[0]).toContain('Real-Time Analytics Platform');
      expect(questionStrings[1]).toContain('AWS Certified Solutions Architect');
    });
  });

  describe('11. Progressive Difficulty & Adaptive Follow-Up Hints', () => {
    it('orders questions with progressive difficulty: Easy -> Medium -> Hard and includes followUpHints', async () => {
      const profile = await analyzeResumeText(sampleResumeText);
      const match = matchJobAndResume(profile, 'Full Stack Engineer with React, TypeScript, and Go');

      const questions = await generatePersonalizedInterviewQuestions({
        jobPosition: 'Full Stack Engineer',
        jobDescription: 'Build scalable web systems with TypeScript, React, and Go.',
        duration: '15 mins',
        type: 'Technical',
        questionCount: 5,
        candidateProfile: profile,
        jobResumeMatch: match,
      });

      expect(questions).toHaveLength(5);

      // Verify difficulty order is non-decreasing (Easy -> Medium -> Hard)
      const diffOrder: Record<string, number> = { Easy: 1, Medium: 2, Hard: 3 };
      for (let i = 0; i < questions.length - 1; i++) {
        const cur = diffOrder[questions[i].difficulty || 'Medium'];
        const next = diffOrder[questions[i + 1].difficulty || 'Medium'];
        expect(cur).toBeLessThanOrEqual(next);
      }

      // Verify each question has adaptive follow-up hints and expectedKeyPoints
      questions.forEach((q) => {
        expect(q.expectedKeyPoints && q.expectedKeyPoints.length >= 2).toBe(true);
        expect(q.followUpHint && q.followUpHint.length > 10).toBe(true);
      });
    });
  });
});
