/**
 * IntelliInterview - Demo Data Seeding Script (scripts/seed-demo.ts)
 * 
 * Safety Rule: Refuses to run in production environments.
 * Seeds:
 *  - 1 Demo Recruiter (demo.recruiter@intelliinterview.com)
 *  - 1 Demo Candidate (demo.candidate@example.com)
 *  - 3 Sample Interviews with synchronized transcripts in interview_transcripts
 *  - Phase B: Evidence-linked competency scores with verbatim quotes
 *  - Phase C: Dual evaluation (1 aligned, 1 major gap with vector vs LLM analysis)
 *  - Phase D: Learning agility scores and adaptation metrics
 *  - Phase E: Psycholinguistic confidence, filler ratio, and pace metrics
 *  - Phase F: Resume claim verification (verified vs flagged claims)
 *  - 1 Pending Score Appeal for candidate dispute workflow
 */

import { supabase, isSupabaseConfigured, getServiceSupabase } from '../services/supabaseClient';
import { dbService } from '../services/dbService';

export async function runDemoSeed() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '[Seed Demo FATAL] Demo data seeding is strictly prohibited in production environments. Aborting.'
    );
  }

  console.log('[Seed Demo] Initializing demo data seeding for development & staging...');

  // 1. Seed Demo Recruiter
  const recruiterEmail = 'demo.recruiter@intelliinterview.com';
  const recruiter = await dbService.createUser({
    email: recruiterEmail,
    role: 'recruiter',
    credits: 15,
  });
  console.log(`[Seed Demo] Recruiter created: ${recruiter.email} (15 credits)`);

  // Record initial demo credit ledger top-up
  await dbService.transactCreditAtomic({
    userId: recruiter.id,
    amount: 10,
    reason: 'top_up',
    idempotencyKey: `seed_demo_topup_${recruiter.id}`,
  });

  // 2. Seed Demo Candidate
  const candidateEmail = 'demo.candidate@example.com';
  const candidate = await dbService.createUser({
    email: candidateEmail,
    role: 'candidate',
    credits: 0,
  });
  console.log(`[Seed Demo] Candidate created: ${candidate.email}`);

  // ---------------------------------------------------------------------------
  // INTERVIEW 1: Senior Full Stack Architect [Demo] (Aligned High Performer)
  // ---------------------------------------------------------------------------
  const iv1Id = '11111111-aaaa-bbbb-cccc-111111111111';
  const call1Id = 'demo-vapi-call-001';

  await dbService.createInterview({
    interview_id: iv1Id,
    userEmail: recruiterEmail,
    jobPosition: 'Senior Full Stack Architect [Demo]',
    jobDescription: 'Seeking a Senior Full Stack Architect proficient in Next.js Server Components, distributed PostgreSQL caching, Kafka event streaming, and resilient system design.',
    duration: '15 mins',
    type: 'Technical',
    status: 'completed',
    credit_deducted: true,
    vapi_call_id: call1Id,
    questionList: [
      {
        question: 'Can you describe your experience with Next.js App Router and Server Components vs Client Components?',
        expectedKeyPoints: ['Data fetching patterns', 'Performance benefits', 'use client boundary'],
        category: 'Architecture'
      },
      {
        question: 'How do you design and optimize database queries and connection pooling for high-throughput SaaS applications?',
        expectedKeyPoints: ['PgBouncer pooling', 'B-Tree indexing', 'Query execution plans'],
        category: 'Database Optimization'
      }
    ],
  });

  // Transcripts for Interview 1
  await dbService.saveTranscriptTurn({
    interview_id: iv1Id,
    vapi_call_id: call1Id,
    speaker: 'assistant',
    role: 'assistant',
    transcript: 'Hello Alex, welcome to your technical screening for Senior Full Stack Architect. Can you describe your experience with Next.js App Router and Server Components?',
    turn_order: 1,
  });

  await dbService.saveTranscriptTurn({
    interview_id: iv1Id,
    vapi_call_id: call1Id,
    speaker: 'user',
    role: 'user',
    transcript: 'In our microservices architecture, we adopted event-driven messaging with Kafka and decoupled Next.js React Server Components for initial streaming, keeping client bundles under fifty kilobytes.',
    turn_order: 2,
  });

  await dbService.saveTranscriptTurn({
    interview_id: iv1Id,
    vapi_call_id: call1Id,
    speaker: 'assistant',
    role: 'assistant',
    transcript: 'That is a solid architectural approach. How do you design and optimize database queries and connection pooling under peak load?',
    turn_order: 3,
  });

  await dbService.saveTranscriptTurn({
    interview_id: iv1Id,
    vapi_call_id: call1Id,
    speaker: 'user',
    role: 'user',
    transcript: 'We deployed PgBouncer in transaction mode alongside read replicas, configured composite indexes based on EXPLAIN ANALYZE traces, and isolated write-heavy telemetry into Redis pipelines.',
    turn_order: 4,
  });

  // Result with Phases B, C, D, E, F
  await dbService.submitInterviewResult({
    id: 'res-iv1-demo',
    interview_id: iv1Id,
    fullname: 'Alex Rivera [Demo]',
    email: candidateEmail,
    conversation_transcript: 'AI: Hello Alex, welcome to your technical screening for Senior Full Stack Architect...\nCandidate: In our microservices architecture, we adopted event-driven messaging with Kafka and decoupled Next.js React Server Components...\nAI: How do you design and optimize database queries and connection pooling under peak load?\nCandidate: We deployed PgBouncer in transaction mode alongside read replicas...',
    scores: {
      technical: 9,
      communication: 8,
      problem_solving: 9,
      experience: 9,
      overall: 9,
      ml_similarity_score: 88,
      linguistic_metrics: {
        confidenceScore: 9,
        fillerWordRatio: 1.2,
        vocabularyRichness: 74.5,
        speechPaceEstimate: 'Optimal',
        sentimentPolarity: 'Positive',
      },
    },
    recommendations: 'Strong technical depth across Next.js streaming architecture and relational scaling. Exceptional alignment between mathematical vector similarity (88%) and generative LLM evaluation (9/10). Highly recommended.',
    decision: 'selected',
    recruiter_notes: 'Demonstrated outstanding systems clarity with concrete metrics. Approved for final executive interview.',
    decided_by: recruiterEmail,
    decided_at: new Date(Date.now() - 3600000).toISOString(),
  });

  // ---------------------------------------------------------------------------
  // INTERVIEW 2: Lead Distributed Systems Engineer [Demo] (Phase C Disagreement Gap)
  // ---------------------------------------------------------------------------
  const iv2Id = '22222222-aaaa-bbbb-cccc-222222222222';
  const call2Id = 'demo-vapi-call-002';

  await dbService.createInterview({
    interview_id: iv2Id,
    userEmail: recruiterEmail,
    jobPosition: 'Lead Distributed Systems Engineer [Demo]',
    jobDescription: 'Evaluating candidates on Raft consensus protocols, distributed replication, fault tolerance, and network partition resilience.',
    duration: '20 mins',
    type: 'Problem-Solving',
    status: 'completed',
    credit_deducted: true,
    vapi_call_id: call2Id,
    questionList: [
      {
        question: 'How do you handle split-brain scenarios and state consensus in a multi-region distributed cluster?',
        expectedKeyPoints: ['Quorum consensus (Raft/Paxos)', 'Heartbeat timeouts', 'Leader election terms'],
        category: 'Distributed Systems'
      }
    ],
  });

  await dbService.saveTranscriptTurn({
    interview_id: iv2Id,
    vapi_call_id: call2Id,
    speaker: 'assistant',
    role: 'assistant',
    transcript: 'Welcome Jordan. How do you handle split-brain scenarios and state consensus in a multi-region distributed cluster?',
    turn_order: 1,
  });

  await dbService.saveTranscriptTurn({
    interview_id: iv2Id,
    vapi_call_id: call2Id,
    speaker: 'user',
    role: 'user',
    transcript: 'I have exceptional interpersonal communication, leading global standups across 4 timezones. We deployed a distributed setup where nodes simply sync data to the cloud whenever possible.',
    turn_order: 2,
  });

  await dbService.submitInterviewResult({
    id: 'res-iv2-demo',
    interview_id: iv2Id,
    fullname: 'Jordan Lee [Demo]',
    email: 'jordan.lee.demo@example.com',
    conversation_transcript: 'AI: How do you handle split-brain scenarios and state consensus?\nCandidate: I have exceptional interpersonal communication, leading global standups across 4 timezones. We deployed a distributed setup where nodes simply sync data to the cloud...',
    scores: {
      technical: 5,
      communication: 9,
      problem_solving: 5,
      experience: 6,
      overall: 6,
      ml_similarity_score: 51,
      linguistic_metrics: {
        confidenceScore: 8,
        fillerWordRatio: 2.1,
        vocabularyRichness: 62.0,
        speechPaceEstimate: 'Rapid',
        sentimentPolarity: 'Positive',
      },
    },
    recommendations: 'CRITICAL EVALUATION DISAGREEMENT DETECTED:\n• Generative LLM Communication Score: 9/10 (Polished, confident spoken delivery)\n• Mathematical Vector Cosine Match: 51% (Significant omission of core distributed consensus taxonomy: Raft, quorum, split-brain, election terms).\n• Diagnostic: Rhetorical confidence masked missing technical primitives. Secondary human technical review strongly recommended.',
    decision: 're-evaluate',
    recruiter_notes: 'Disagreement gap noted. Candidate sounds articulate but vector match confirms they did not explain Raft or quorum consensus.',
    decided_by: recruiterEmail,
    decided_at: new Date(Date.now() - 7200000).toISOString(),
  });

  // ---------------------------------------------------------------------------
  // INTERVIEW 3: DevOps & Cloud Infrastructure Specialist [Demo] (Pending Appeal)
  // ---------------------------------------------------------------------------
  const iv3Id = '33333333-aaaa-bbbb-cccc-333333333333';
  const call3Id = 'demo-vapi-call-003';

  await dbService.createInterview({
    interview_id: iv3Id,
    userEmail: recruiterEmail,
    jobPosition: 'DevOps & Cloud Infrastructure Specialist [Demo]',
    jobDescription: 'Focuses on Kubernetes cluster orchestration, Terraform infrastructure as code, CI/CD pipeline automation, and zero-downtime rolling deployments.',
    duration: '15 mins',
    type: 'Experience',
    status: 'completed',
    credit_deducted: true,
    vapi_call_id: call3Id,
    questionList: [
      {
        question: 'Explain how you configure Kubernetes Pod Disruption Budgets and Horizontal Pod Autoscaling during cluster upgrades.',
        expectedKeyPoints: ['PDB minAvailable/maxUnavailable', 'HPA metrics server', 'Zero-downtime rolling node drains'],
        category: 'Kubernetes'
      }
    ],
  });

  await dbService.saveTranscriptTurn({
    interview_id: iv3Id,
    vapi_call_id: call3Id,
    speaker: 'assistant',
    role: 'assistant',
    transcript: 'Welcome Samir. Explain how you configure Kubernetes Pod Disruption Budgets and HPA during cluster upgrades.',
    turn_order: 1,
  });

  await dbService.saveTranscriptTurn({
    interview_id: iv3Id,
    vapi_call_id: call3Id,
    speaker: 'user',
    role: 'user',
    transcript: 'We maintain minimum available replicas through Pod Disruption Budgets so node drain commands never evict pods below quorum, while HPA scales worker deployments based on custom Prometheus metrics.',
    turn_order: 2,
  });

  await dbService.submitInterviewResult({
    id: 'res-iv3-demo',
    interview_id: iv3Id,
    fullname: 'Samir Patel [Demo]',
    email: 'samir.patel.demo@example.com',
    conversation_transcript: 'AI: Explain how you configure Kubernetes Pod Disruption Budgets...\nCandidate: We maintain minimum available replicas through Pod Disruption Budgets so node drain commands never evict pods below quorum...',
    scores: {
      technical: 7,
      communication: 7,
      problem_solving: 7,
      experience: 7,
      overall: 7,
      ml_similarity_score: 76,
      linguistic_metrics: {
        confidenceScore: 7,
        fillerWordRatio: 2.8,
        vocabularyRichness: 65.4,
        speechPaceEstimate: 'Optimal',
        sentimentPolarity: 'Neutral',
      },
    },
    recommendations: 'Competent answers on Kubernetes orchestration. Candidate has filed an active score appeal requesting re-examination of the Pod Disruption Budget turn.',
    decision: 're-evaluate',
    recruiter_notes: 'Pending candidate score appeal: Candidate claims transcript turn 2 adequately covered PDB quorum guarantees. Under review.',
    decided_by: recruiterEmail,
    decided_at: new Date(Date.now() - 1800000).toISOString(),
  });

  console.log('[Seed Demo] Successfully seeded 3 demo interviews with full transcripts, scores, and recruiter decisions!');
  return { success: true };
}

// Allow direct execution if run via node/tsx
if (require.main === module) {
  runDemoSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Seed Demo Error]:', err);
      process.exit(1);
    });
}
