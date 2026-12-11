# ML Based Mock Interview System (MLMIS)

> **Enterprise AI-Powered Conversational Screening & Evaluation Platform**  
> An automated, voice-based conversational screening and mock interview SaaS platform powered by real-time WebRTC voice synthesis (VAPI AI), LLM evaluation engines (OpenRouter & Gemini), psycholinguistic fluency analytics, evidence-backed scoring, resume claim verification, and an append-only credit ledger.

---

## 🏛️ System Architecture

MLMIS coordinates real-time audio streaming, dual-layer AI/ML assessment, role-based authorization, and billing across four primary tiers:

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                               MLMIS SYSTEM ARCHITECTURE                                 │
└─────────────────────────────────────────────────────────────────────────────────────────┘

     Candidate Browser                          Recruiter Browser
  ┌──────────────────────┐                   ┌──────────────────────┐
  │ • WebRTC Audio Stream│                   │ • Pipeline Dashboard │
  │ • Mic/Net Readiness  │                   │ • Candidate Scores   │
  │ • Real-time Speech   │                   │ • Decision Records   │
  │ • Score Appeals View │                   │ • Ledger & Billing   │
  └──────────┬───────────┘                   └──────────┬───────────┘
             │                                          │
             ▼                                          ▼
  ┌─────────────────────────────────────────────────────────────────┐
  │                 Next.js 14 Web Application                      │
  │  • App Router (React 18, Tailwind CSS, TypeScript)              │
  │  • Serverless API Routes with Zod Request Validation            │
  │  • Environment Configuration Guard (services/envCheck.ts)        │
  │  • Health Probe API (/api/health)                               │
  └────────────────────────┬────────────────────────────────┬───────┘
                           │                                │
             ┌─────────────┴──────────────┐                 │
             ▼                            ▼                 ▼
  ┌──────────────────────┐     ┌──────────────────────┐  ┌──────────────────────┐
  │  VAPI Voice Engine   │     │  AI Evaluation Core  │  │ Python ML Service    │
  │ • WebRTC streaming   │     │ • OpenRouter/Gemini  │  │ • FastAPI Container  │
  │ • Turn aggregation   │     │ • Evidence quotes    │  │ • Random Forest Reg. │
  │ • Webhook dispatcher │     │ • Learning agility   │  │ • [Experimental]    │
  └──────────┬───────────┘     │ • Claim verification │  │   Synthetic baseline │
             │                 └──────────┬───────────┘  └──────────┬───────────┘
             │                            │                         │
             └────────────────────┬───────┴─────────────────────────┘
                                  ▼
  ┌─────────────────────────────────────────────────────────────────┐
  │               Supabase Cloud (PostgreSQL 15+)                   │
  │  • Row-Level Security (RLS) across all tables                   │
  │  • users & interview_access (Role isolation)                    │
  │  • interviews, interview_results & interview_transcripts        │
  │  • candidate_claims & score_appeals                             │
  │  • credit_transactions (Append-only immutable ledger)           │
  │  • transact_credit_atomic() (Atomic balance locking procedure)  │
  └─────────────────────────────────────────────────────────────────┘
```

---

## 🚀 Feature Matrix

### ✅ Production-Built Features

1. **🎙️ Real-Time Conversational Voice Interviews (VAPI AI)**
   - Low-latency WebRTC bi-directional audio streaming via `@vapi-ai/web`.
   - Automated turn-taking, transcription aggregation, and server-side webhook processing (`/api/webhook/vapi`).
   - Resilient speech synthesis and recognition fallbacks.

2. **🧾 Verbatim Evidence-Linked Scoring (Phase B)**
   - Every candidate competency score (1–10) is accompanied by exact verbatim transcript quotes.
   - Evaluator flags answers with "Insufficient Evidence" when candidate responses do not demonstrate the criterion.

3. **⚖️ Dual-Track AI & Machine Learning Evaluation (Phase C)**
   - Side-by-side comparison between LLM evaluation (OpenRouter / Gemini) and statistical NLP models.
   - Highlights scoring agreement, discrepancies, and generates human-readable explanations when gaps exceed 15%.

4. **🌱 Learning Agility & Adaptability Assessment (Phase D)**
   - Measures candidate receptiveness to dynamic follow-up prompts and scenario modifications during the interview.
   - Classifies adaptability into distinct agility tiers with behavioral observations.

5. **📊 Psycholinguistic Fluency & Confidence Modeling (Phase E)**
   - Quantifies verbal hesitation markers (filler word ratio: `um`, `uh`, `like`, `basically`).
   - Computes Type-Token Ratio (TTR) for lexical diversity.
   - Evaluates assertive action verbs versus speculative qualifiers.

6. **🔍 Resume Claim Verification & Fact-Checking (Phase F)**
   - Extracts technical claims, metrics, and project responsibilities from uploaded resumes (PDF/DOCX).
   - Cross-checks spoken candidate explanations against resume claims to generate a verification confidence matrix.

7. **🛡️ Candidate Score Appeals & Recruiter Decision Record (Phase G & A2)**
   - Candidates can submit structured score appeals on specific evaluation criteria with supporting explanations.
   - Recruiter decision console (`FeedbackModal.tsx`) records final selection decisions (`selected` / `rejected`), internal recruiter notes, reviewer identity (`decided_by`), and timestamps (`decided_at`).
   - **Strict AI Invariant**: AI models never auto-decide candidate status; initial state is always pending recruiter review.

8. **💎 Append-Only Credit Ledger & Billing System (Phase A2)**
   - **Immutable Ledger**: `credit_transactions` table with strict append-only RLS (no update or delete permissions).
   - **Atomic Balance Control**: `transact_credit_atomic()` PostgreSQL procedure acquires an exclusive row lock (`FOR UPDATE`), enforces non-negative balance checks, writes ledger entries, and updates the user balance in one atomic transaction.
   - **Idempotent Deduction**: Exactly 1 credit deducted only when the VAPI call transitions to `in-progress`. Idempotency keys prevent double billing.
   - **Failure Auto-Refund**: Automatic `refund_failed_call` credit restoration if the call fails to start, microphone permissions are denied, or the call disconnects before candidate responses occur.
   - **Zero-Balance Guards**: Candidate links display *"This interview is not available right now"* if recruiter credits are exhausted; recruiter dashboard displays balance warnings and blocks interview creation.
   - **Billing Management**: Full recruiter billing portal (`/recruiter/billing`) displaying transaction histories and a gated demo top-up (`ALLOW_DEMO_TOPUP=true`).

9. **🔒 Enterprise Security & Access Isolation (Phase A1)**
   - PostgreSQL Row-Level Security (RLS) on all public tables.
   - Strict separation between recruiter and candidate contexts; recruiters cannot access peer data.
   - Zod request validation across all API routes.
   - Production environment safety validator (`services/envCheck.ts`) logging missing variables without leaking credentials.

---

### 🧪 Experimental & Research Modules

- **Random Forest ML Scoring Microservice (`ml-service/`)**:
  - Standalone Python FastAPI microservice (`ml-service/main.py`) providing a secondary regression benchmark score.
  - **Notice**: The underlying scikit-learn `RandomForestRegressor` is trained at build time on **synthetic feature distributions** (`train.py`) representing linguistic fluency, filler ratios, and lexical diversity. It serves as an experimental baseline to demonstrate multi-model consensus and should not replace human recruiter decisions.

---

## 🛠️ Tech Stack

| Component | Technologies |
|---|---|
| **Frontend Framework** | Next.js 14 (App Router) + React 18 + TypeScript |
| **Styling & Components** | Tailwind CSS + Lucide React + Sonner Toasts + Canvas Confetti |
| **Voice & Speech Engine** | VAPI AI Web SDK (`@vapi-ai/web`) + Web Speech API fallback |
| **LLM Orchestration** | OpenRouter (`openai/gpt-4o-mini`, `deepseek/deepseek-chat`) + Google Gemini 1.5 |
| **Database & Auth** | Supabase (PostgreSQL 15+ with Row-Level Security) |
| **Experimental ML** | Python 3.11, FastAPI, scikit-learn, Docker (`ml-service/`) |
| **Testing** | Vitest (Pure logic & unit suites), TypeScript (`tsc --noEmit`) |

---

## 📁 Repository Structure

```
├── app/
│   ├── (auth)/                  # Recruiter & candidate authentication flows
│   ├── api/                     # Next.js App Router API endpoints with Zod validation
│   │   ├── billing/             # Credit ledger transactions and top-up
│   │   ├── candidate/           # Decision recording, claim checks, and appeals
│   │   ├── health/              # System health, DB & ML service probe
│   │   ├── interview/           # Link creation, access validation, and status updates
│   │   └── webhook/vapi/        # Webhook handler for VAPI call events
│   ├── candidate/               # Candidate self-service portal
│   ├── interview/[interview_id]/ # Candidate voice interview interface
│   ├── recruiter/               # Recruiter dashboard, pipeline, and billing pages
│   └── model-overview/          # Academic ML methodology and interactive sandbox
├── components/                  # UI components (VoiceWaveform, FeedbackModal, TopBar, etc.)
├── docs/                        # Engineering documentation
│   ├── deployment.md            # Production deployment guide (Vercel, Supabase, ML service)
│   ├── payments.md              # Real payment provider webhook integration guide
│   ├── demo-script.md           # 5-to-7 minute presentation walkthrough script
│   └── final-checklist.md       # Pre-flight QA & verification checklist
├── ml-service/                  # Standalone FastAPI Python ML microservice
│   ├── Dockerfile               # Container definition with pre-build model training
│   ├── main.py                  # FastAPI prediction API
│   ├── train.py                 # Synthetic training script for RandomForestRegressor
│   └── requirements.txt         # Python dependencies
├── scripts/
│   ├── seed-demo.ts             # Demo database seeder (safe guard against production)
│   └── seed-demo.sql            # Direct SQL seed script for Supabase SQL Editor
├── services/                    # Core business logic, dbService, ML service, and VAPI adapter
├── supabase/
│   └── migrations/              # Incremental timestamped PostgreSQL migrations with RLS
└── test/                        # Vitest test suites (pure logic, credits, security)
```

---

## 💻 Local Development Setup

### 1. Prerequisites
- **Node.js**: v20.x or higher
- **npm** or **pnpm**
- **Docker** *(Optional, for running `ml-service` locally)*
- **Supabase Account** *(Optional; local development falls back safely if unconfigured)*

### 2. Environment Configuration
Copy `.env.example` to `.env.local` and populate necessary credentials:

```bash
cp .env.example .env.local
```

Key variables:
- `NEXT_PUBLIC_APP_URL=http://localhost:3000`
- `NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key`
- `SUPABASE_SERVICE_ROLE_KEY=your-service-role-key`
- `OPENROUTER_API_KEY=your-openrouter-key`
- `NEXT_PUBLIC_VAPI_API_KEY=your-vapi-public-key`
- `ALLOW_DEMO_TOPUP=true` *(Enables demo credit top-up on `/recruiter/billing`)*

### 3. Install Dependencies & Run Next.js
```bash
# Install packages
npm install

# Start local development server
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

### 4. Running the Python ML Microservice (Optional)

Using Docker:
```bash
cd ml-service
docker build -t mlmis-service .
docker run -p 8000:8000 mlmis-service
```

Using Python Virtual Environment:
```bash
cd ml-service
python -m venv venv
# On Windows:
.\venv\Scripts\activate
# On Linux/macOS:
source venv/bin/activate

pip install -r requirements.txt
python train.py
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

---

## 🧪 Testing & Verification

MLMIS features automated unit and pure-logic tests that run without external network dependencies:

```bash
# Run isolated pure logic tests (Confidence formula, quote verification, credit idempotency)
npm run test:logic

# Run TypeScript type-checking across the entire codebase
npx tsc --noEmit

# Run Next.js production build verification
npm run build
```

---

## 🎭 Seeding Demo Data

To populate your development or staging database with a complete demo scenario (1 recruiter, 1 candidate, 3 sample interviews with transcripts, dual scores, agility metrics, claim checks, and an appeal):

```bash
# Run demo seeder (refuses to execute if NODE_ENV=production)
npx tsx scripts/seed-demo.ts
```
*Alternatively, copy `scripts/seed-demo.sql` directly into the Supabase SQL Editor.*

For a guided walkthrough of the presentation scenario, see [`docs/demo-script.md`](file:///c:/Users/Abhilash%20k/OneDrive/Desktop/MINI%20PROJECT%20BACKUP/docs/demo-script.md).

---

## 📚 Technical & Deployment Documentation

- **[Production Deployment Guide](file:///c:/Users/Abhilash%20k/OneDrive/Desktop/MINI%20PROJECT%20BACKUP/docs/deployment.md)**: Step-by-step instructions for deploying to Vercel, Supabase, Render/Railway, and configuring VAPI webhooks.
- **[Payment Provider Webhook Guide](file:///c:/Users/Abhilash%20k/OneDrive/Desktop/MINI%20PROJECT%20BACKUP/docs/payments.md)**: Architecture and code blueprint for connecting Stripe/Razorpay webhooks to the credit ledger.
- **[Demo Walkthrough Script](file:///c:/Users/Abhilash%20k/OneDrive/Desktop/MINI%20PROJECT%20BACKUP/docs/demo-script.md)**: 5–7 minute script demonstrating all platform features to stakeholders.
- **[Pre-Flight QA Checklist](file:///c:/Users/Abhilash%20k/OneDrive/Desktop/MINI%20PROJECT%20BACKUP/docs/final-checklist.md)**: Verification checklist covering security isolation, credit rules, audio streams, and evidence validation.

---

## 📜 Academic Attribution & License

Developed as an advanced engineering project in **Applied Natural Language Processing and Machine Learning Systems**.  
Platform Name: **ML Based Mock Interview System (MLMIS)**.  
Licensed under the [MIT License](LICENSE).
