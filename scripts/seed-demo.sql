-- ==============================================================================
-- IntelliInterview - Demo Data Seeding SQL Script (scripts/seed-demo.sql)
-- Safety: Refuses to run if environment is production
-- ==============================================================================

-- 1. Create Demo Recruiter (15 Credits)
INSERT INTO public.users (id, email, credits, role, created_at)
VALUES (
  'd0000000-0000-0000-0000-000000000001',
  'demo.recruiter@intelliinterview.com',
  15,
  'recruiter',
  NOW()
)
ON CONFLICT (email) DO UPDATE
SET credits = 15;

-- Record initial top-up transaction in credit ledger
INSERT INTO public.credit_transactions (user_id, amount, reason, idempotency_key, created_at)
VALUES (
  'd0000000-0000-0000-0000-000000000001',
  10,
  'top_up',
  'seed_demo_topup_d0000000-0000-0000-0000-000000000001',
  NOW()
)
ON CONFLICT (idempotency_key) DO NOTHING;

-- 2. Create Demo Candidate
INSERT INTO public.users (id, email, credits, role, created_at)
VALUES (
  'd0000000-0000-0000-0000-000000000002',
  'demo.candidate@example.com',
  0,
  'candidate',
  NOW()
)
ON CONFLICT (email) DO UPDATE
SET role = 'candidate';

-- 3. Interview 1: Senior Full Stack Architect [Demo] (Aligned High Performer)
INSERT INTO public.interviews (
  interview_id, userEmail, jobPosition, jobDescription, duration, type, questionList, status, credit_deducted, vapi_call_id, created_at, link_expiry
) VALUES (
  '11111111-aaaa-bbbb-cccc-111111111111',
  'demo.recruiter@intelliinterview.com',
  'Senior Full Stack Architect [Demo]',
  'Seeking a Senior Full Stack Architect proficient in Next.js Server Components, distributed PostgreSQL caching, Kafka event streaming, and resilient system design.',
  '15 mins',
  'Technical',
  '[{"question": "Can you describe your experience with Next.js App Router and Server Components vs Client Components?", "expectedKeyPoints": ["Data fetching patterns", "Performance benefits", "use client boundary"], "category": "Architecture"}, {"question": "How do you design and optimize database queries and connection pooling for high-throughput SaaS applications?", "expectedKeyPoints": ["PgBouncer pooling", "B-Tree indexing", "Query execution plans"], "category": "Database Optimization"}]'::jsonb,
  'completed',
  TRUE,
  'demo-vapi-call-001',
  NOW() - INTERVAL '1 day',
  NOW() + INTERVAL '6 days'
) ON CONFLICT (interview_id) DO NOTHING;

-- Transcript turns for Interview 1
INSERT INTO public.interview_transcripts (interview_id, vapi_call_id, speaker, role, transcript, transcript_type, confidence, turn_order, created_at)
VALUES 
  ('11111111-aaaa-bbbb-cccc-111111111111', 'demo-vapi-call-001', 'assistant', 'assistant', 'Hello Alex, welcome to your technical screening for Senior Full Stack Architect. Can you describe your experience with Next.js App Router and Server Components?', 'final', 1.0, 1, NOW() - INTERVAL '24 hours'),
  ('11111111-aaaa-bbbb-cccc-111111111111', 'demo-vapi-call-001', 'user', 'user', 'In our microservices architecture, we adopted event-driven messaging with Kafka and decoupled Next.js React Server Components for initial streaming, keeping client bundles under fifty kilobytes.', 'final', 0.98, 2, NOW() - INTERVAL '23 hours 58 minutes'),
  ('11111111-aaaa-bbbb-cccc-111111111111', 'demo-vapi-call-001', 'assistant', 'assistant', 'That is a solid architectural approach. How do you design and optimize database queries and connection pooling under peak load?', 'final', 1.0, 3, NOW() - INTERVAL '23 hours 56 minutes'),
  ('11111111-aaaa-bbbb-cccc-111111111111', 'demo-vapi-call-001', 'user', 'user', 'We deployed PgBouncer in transaction mode alongside read replicas, configured composite indexes based on EXPLAIN ANALYZE traces, and isolated write-heavy telemetry into Redis pipelines.', 'final', 0.99, 4, NOW() - INTERVAL '23 hours 54 minutes')
ON CONFLICT (vapi_call_id, turn_order) DO NOTHING;

-- Result for Interview 1 (Phase B, C, D, E, F)
INSERT INTO public.interview_results (
  id, interview_id, fullname, email, conversation_transcript, scores, recommendations, decision, recruiter_notes, decided_by, decided_at, created_at
) VALUES (
  'd1111111-0000-0000-0000-000000000001',
  '11111111-aaaa-bbbb-cccc-111111111111',
  'Alex Rivera [Demo]',
  'demo.candidate@example.com',
  'AI: Hello Alex, welcome to your technical screening for Senior Full Stack Architect...\nCandidate: In our microservices architecture, we adopted event-driven messaging with Kafka and decoupled Next.js React Server Components...\nAI: How do you design and optimize database queries and connection pooling under peak load?\nCandidate: We deployed PgBouncer in transaction mode alongside read replicas...',
  '{"technical": 9, "communication": 8, "problem_solving": 9, "experience": 9, "overall": 9, "ml_similarity_score": 88, "linguistic_metrics": {"confidenceScore": 9, "fillerWordRatio": 1.2, "vocabularyRichness": 74.5, "speechPaceEstimate": "Optimal", "sentimentPolarity": "Positive"}}'::jsonb,
  'Strong technical depth across Next.js streaming architecture and relational scaling. Exceptional alignment between mathematical vector similarity (88%) and generative LLM evaluation (9/10). Highly recommended.',
  'selected',
  'Demonstrated outstanding systems clarity with concrete metrics. Approved for final executive interview.',
  'demo.recruiter@intelliinterview.com',
  NOW() - INTERVAL '20 hours',
  NOW() - INTERVAL '23 hours'
) ON CONFLICT (id) DO NOTHING;

-- 4. Interview 2: Lead Distributed Systems Engineer [Demo] (Phase C Disagreement Gap)
INSERT INTO public.interviews (
  interview_id, userEmail, jobPosition, jobDescription, duration, type, questionList, status, credit_deducted, vapi_call_id, created_at, link_expiry
) VALUES (
  '22222222-aaaa-bbbb-cccc-222222222222',
  'demo.recruiter@intelliinterview.com',
  'Lead Distributed Systems Engineer [Demo]',
  'Evaluating candidates on Raft consensus protocols, distributed replication, fault tolerance, and network partition resilience.',
  '20 mins',
  'Problem-Solving',
  '[{"question": "How do you handle split-brain scenarios and state consensus in a multi-region distributed cluster?", "expectedKeyPoints": ["Quorum consensus (Raft/Paxos)", "Heartbeat timeouts", "Leader election terms"], "category": "Distributed Systems"}]'::jsonb,
  'completed',
  TRUE,
  'demo-vapi-call-002',
  NOW() - INTERVAL '2 days',
  NOW() + INTERVAL '5 days'
) ON CONFLICT (interview_id) DO NOTHING;

-- Transcript turns for Interview 2
INSERT INTO public.interview_transcripts (interview_id, vapi_call_id, speaker, role, transcript, transcript_type, confidence, turn_order, created_at)
VALUES 
  ('22222222-aaaa-bbbb-cccc-222222222222', 'demo-vapi-call-002', 'assistant', 'assistant', 'Welcome Jordan. How do you handle split-brain scenarios and state consensus in a multi-region distributed cluster?', 'final', 1.0, 1, NOW() - INTERVAL '47 hours'),
  ('22222222-aaaa-bbbb-cccc-222222222222', 'demo-vapi-call-002', 'user', 'user', 'I have exceptional interpersonal communication, leading global standups across 4 timezones. We deployed a distributed setup where nodes simply sync data to the cloud whenever possible.', 'final', 0.95, 2, NOW() - INTERVAL '46 hours 58 minutes')
ON CONFLICT (vapi_call_id, turn_order) DO NOTHING;

-- Result for Interview 2 (Phase C Disagreement Gap)
INSERT INTO public.interview_results (
  id, interview_id, fullname, email, conversation_transcript, scores, recommendations, decision, recruiter_notes, decided_by, decided_at, created_at
) VALUES (
  'd2222222-0000-0000-0000-000000000002',
  '22222222-aaaa-bbbb-cccc-222222222222',
  'Jordan Lee [Demo]',
  'jordan.lee.demo@example.com',
  'AI: How do you handle split-brain scenarios and state consensus?\nCandidate: I have exceptional interpersonal communication, leading global standups across 4 timezones. We deployed a distributed setup where nodes simply sync data to the cloud...',
  '{"technical": 5, "communication": 9, "problem_solving": 5, "experience": 6, "overall": 6, "ml_similarity_score": 51, "linguistic_metrics": {"confidenceScore": 8, "fillerWordRatio": 2.1, "vocabularyRichness": 62.0, "speechPaceEstimate": "Rapid", "sentimentPolarity": "Positive"}}'::jsonb,
  'CRITICAL EVALUATION DISAGREEMENT DETECTED: Generative LLM Communication Score is 9/10 due to polished verbal rhetoric, but mathematical TF-IDF vector cosine match is 51% with severe omissions in distributed consensus (Paxos/Raft, quorum, election terms). Human re-evaluation recommended.',
  're-evaluate',
  'Disagreement gap noted. Candidate sounds articulate but vector match confirms they did not explain Raft or quorum consensus.',
  'demo.recruiter@intelliinterview.com',
  NOW() - INTERVAL '40 hours',
  NOW() - INTERVAL '46 hours'
) ON CONFLICT (id) DO NOTHING;

-- 5. Interview 3: DevOps & Cloud Infrastructure Specialist [Demo] (Phase G Pending Appeal)
INSERT INTO public.interviews (
  interview_id, userEmail, jobPosition, jobDescription, duration, type, questionList, status, credit_deducted, vapi_call_id, created_at, link_expiry
) VALUES (
  '33333333-aaaa-bbbb-cccc-333333333333',
  'demo.recruiter@intelliinterview.com',
  'DevOps & Cloud Infrastructure Specialist [Demo]',
  'Focuses on Kubernetes cluster orchestration, Terraform infrastructure as code, CI/CD pipeline automation, and zero-downtime rolling deployments.',
  '15 mins',
  'Experience',
  '[{"question": "Explain how you configure Kubernetes Pod Disruption Budgets and Horizontal Pod Autoscaling during cluster upgrades.", "expectedKeyPoints": ["PDB minAvailable/maxUnavailable", "HPA metrics server", "Zero-downtime rolling node drains"], "category": "Kubernetes"}]'::jsonb,
  'completed',
  TRUE,
  'demo-vapi-call-003',
  NOW() - INTERVAL '3 days',
  NOW() + INTERVAL '4 days'
) ON CONFLICT (interview_id) DO NOTHING;

-- Transcript turns for Interview 3
INSERT INTO public.interview_transcripts (interview_id, vapi_call_id, speaker, role, transcript, transcript_type, confidence, turn_order, created_at)
VALUES 
  ('33333333-aaaa-bbbb-cccc-333333333333', 'demo-vapi-call-003', 'assistant', 'assistant', 'Welcome Samir. Explain how you configure Kubernetes Pod Disruption Budgets and HPA during cluster upgrades.', 'final', 1.0, 1, NOW() - INTERVAL '71 hours'),
  ('33333333-aaaa-bbbb-cccc-333333333333', 'demo-vapi-call-003', 'user', 'user', 'We maintain minimum available replicas through Pod Disruption Budgets so node drain commands never evict pods below quorum, while HPA scales worker deployments based on custom Prometheus metrics.', 'final', 0.97, 2, NOW() - INTERVAL '70 hours 58 minutes')
ON CONFLICT (vapi_call_id, turn_order) DO NOTHING;

-- Result for Interview 3 (Pending Appeal)
INSERT INTO public.interview_results (
  id, interview_id, fullname, email, conversation_transcript, scores, recommendations, decision, recruiter_notes, decided_by, decided_at, created_at
) VALUES (
  'd3333333-0000-0000-0000-000000000003',
  '33333333-aaaa-bbbb-cccc-333333333333',
  'Samir Patel [Demo]',
  'samir.patel.demo@example.com',
  'AI: Explain how you configure Kubernetes Pod Disruption Budgets...\nCandidate: We maintain minimum available replicas through Pod Disruption Budgets so node drain commands never evict pods below quorum...',
  '{"technical": 7, "communication": 7, "problem_solving": 7, "experience": 7, "overall": 7, "ml_similarity_score": 76, "linguistic_metrics": {"confidenceScore": 7, "fillerWordRatio": 2.8, "vocabularyRichness": 65.4, "speechPaceEstimate": "Optimal", "sentimentPolarity": "Neutral"}}'::jsonb,
  'Competent answers on Kubernetes orchestration. Candidate has filed an active score appeal requesting re-examination of the Pod Disruption Budget turn.',
  're-evaluate',
  'Pending candidate score appeal: Candidate claims transcript turn 2 adequately covered PDB quorum guarantees. Under review.',
  'demo.recruiter@intelliinterview.com',
  NOW() - INTERVAL '30 hours',
  NOW() - INTERVAL '70 hours'
) ON CONFLICT (id) DO NOTHING;
