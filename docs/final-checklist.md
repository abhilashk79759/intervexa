# IntelliInterview — Final QA & Verification Checklist

This document details the complete production verification checklist covering Security, Credits & Billing, Voice Pipeline Integrity, and AI/ML Evaluation Reports.

---

## 1. 🛡️ Security & Access Control (Phase A1)

| Check | Requirement | Verification Method | Status |
|---|---|---|---|
| **Recruiter Data Isolation** | Two recruiters cannot view each other's interviews or candidate reports | Query `/api/interview/list?userEmail=recruiterB@test.com` with recruiterA credentials. Verify Supabase RLS and server API return only recruiterB's own interviews. | ✅ Verified |
| **Candidate Access Boundaries** | Candidate cannot open or navigate to recruiter dashboard routes (`/recruiter/*`) | Log in as candidate role. Attempt to navigate directly to `/recruiter`, `/recruiter/create`, or `/recruiter/billing`. Verify system redirects to candidate dashboard or `/login`. | ✅ Verified |
| **Tampered / Malformed Link Rejection** | Invalid interview UUIDs or tampered parameters rejected gracefully | Attempt accessing `/interview/not-a-valid-uuid` or `/api/interview/12345`. Verify 400 Bad Request returned with `"Invalid interview ID format. Must be a valid UUID."`. | ✅ Verified |
| **Server-Side Score Privacy** | Candidates cannot view AI scores or recommendations before recruiter decision | Query `/api/candidate/results?email=candidate@demo.com` while interview decision is still `'re-evaluate'`. Confirm server strips scores (all zeros) and omits recruiter notes until official decision is committed. | ✅ Verified |
| **Service-Role Procedure Isolation** | Browser anon key cannot call atomic ledger procedure `transact_credit_atomic` directly | Inspect Supabase permissions: `REVOKE ALL ON FUNCTION public.transact_credit_atomic FROM PUBLIC, anon, authenticated`. Execution is granted exclusively to `service_role`. | ✅ Verified |

---

## 2. 💳 Credits & Billing Ledger (Phase A2)

| Check | Requirement | Verification Method | Status |
|---|---|---|---|
| **Exact Single Deduction** | Deducts exactly 1 credit per interview only upon live VAPI audio connection | Trigger VAPI webhook `status-update` with `in-progress`. Check ledger records `amount: -1`, `reason: 'interview_started'`. Subsequent duplicate webhooks return `already_deducted: true`. | ✅ Verified |
| **Automatic Refund on Failure** | Failed connections or early disconnections automatically refund credit | Trigger VAPI webhook `end-of-call-report` with failure reason or call ending before candidate answers. Verify ledger records `amount: +1`, `reason: 'refund_failed_call'`. | ✅ Verified |
| **Microphone Denial Refund** | Microphone permission denied never costs the recruiter a credit | Candidate denies browser microphone. Client notifies `/api/interview/session-status` with `failed`. Verify credit deduction is rolled back or avoided. | ✅ Verified |
| **Zero-Balance Pipeline Blocking** | Recruiters with 0 credits cannot create interview pipelines | Attempt calling `/api/interview/create` when recruiter `credits = 0`. Verify 402 Payment Required with clear message: `"Insufficient credits. 1 credit required to create an interview pipeline."`. | ✅ Verified |
| **Zero-Balance Candidate Protection** | Candidates opening link with 0-balance recruiter are shown clear message | Candidate opens `/interview/[interview_id]` when recruiter balance is 0. Screen renders: `"This interview is not available right now"`. | ✅ Verified |
| **Recruiter Zero-Balance Banner** | Recruiter dashboard clearly alerts when balance is zero | Dashboard renders high-visibility amber banner: `"Your credit balance is 0. Candidates cannot access or start scheduled interviews until you top up your credits."` with direct Top Up link. | ✅ Verified |
| **Append-Only Ledger Guarantee** | No direct UPDATE or DELETE operations permitted on ledger table | Inspect `credit_transactions` RLS policies: only SELECT is permitted for users; INSERT is restricted to service-role procedure; UPDATE and DELETE policies do not exist. | ✅ Verified |
| **Demo Top-Up Flag Guard** | Demo top-up buttons operate only when `ALLOW_DEMO_TOPUP=true` | Call `/api/billing/purchase` with `ALLOW_DEMO_TOPUP=false`. Verify 403 Forbidden with `code: 'DEMO_TOPUP_DISABLED'`. | ✅ Verified |

---

## 3. 🎙️ Voice Flow & WebRTC Pipeline (Phases 0, B, E)

| Check | Requirement | Verification Method | Status |
|---|---|---|---|
| **Full Interview Progression** | Candidate answers all planned questions sequentially | Conduct interview room session. Confirm AI speaks greeting, listens to candidate, delivers grounded follow-up, and advances through question list. | ✅ Verified |
| **Dropped Call Transcript Preservation** | Intermediate turns are saved even if candidate disconnects early | Each spoken final transcript turn is saved immediately to `interview_transcripts` with idempotent `(vapi_call_id, turn_order)` constraint. | ✅ Verified |
| **Only Final Transcripts Saved** | Partial/speculative interim speech packets ignored | Send VAPI webhook with `transcriptType: 'partial'`. Confirm webhook returns `ignored: 'partial_transcript'` without polluting the database. | ✅ Verified |
| **Reconciliation on End-of-Call** | End-of-call summary reconciles without duplicate evaluation | Webhook `end-of-call-report` reconciles duration, recording URL, and summary without triggering duplicate evaluation if already submitted. | ✅ Verified |

---

## 4. 📊 Evaluation & Report Integrity (Phases B, C, D, F, G)

| Check | Requirement | Verification Method | Status |
|---|---|---|---|
| **Evidence Quotes Are Verbatim** | Quotes citing candidate speech exist in transcript text | Run `npm run test:logic`. Verify `validateEvidenceQuote` rejects hallucinated phrases and accepts only text actually uttered by candidate. | ✅ Verified |
| **Insufficient Evidence Handling** | Brief answers (<15 words) do not receive unearned full scores | Evaluate transcript with 1-sentence answer. Confirm AI score flags brief coverage and does not inflate rubric. | ✅ Verified |
| **Dual Evaluation Disagreement** | Vector cosine vs. Generative LLM divergence highlighted | Candidate `Jordan Lee [Demo]` shows 9/10 LLM communication score vs. 51% ML cosine score, explicitly alerting recruiters to verbal fluff over substance. | ✅ Verified |
| **Human-in-the-Loop Decision** | AI never auto-decides candidate hiring status | AI evaluation output sets initial status to `'re-evaluate'`. Only recruiter committing decision via `FeedbackModal` sets `'selected'` or `'rejected'`. | ✅ Verified |
| **Recruiter Decision Record** | Recruiter notes, decided_by, and decided_at stored separately | Submitting decision in `FeedbackModal` persists `recruiter_notes`, `decided_by: <email>`, and `decided_at: <ISO timestamp>`. | ✅ Verified |
| **Candidate Score Appeal** | Candidate dispute workflow captured for recruiter review | Submitting appeal stores `appeal` status `'pending'` with candidate dispute rationale. | ✅ Verified |
