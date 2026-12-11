# IntelliInterview — Production Deployment Guide

This guide details the step-by-step procedure for deploying the **IntelliInterview (MLMIS)** platform to production across **Vercel** (Next.js frontend & API), **Supabase** (PostgreSQL & Auth), a **Container Host** (Render, Railway, or Fly.io for `ml-service`), and **VAPI** (Voice AI pipeline).

---

## Architecture Overview

```
┌─────────────────────────────────┐
│         Vercel (Edge)           │
│   Next.js 14 App Router + APIs  │
└───────┬──────────────┬──────────┘
        │              │
        ▼              ▼
┌──────────────┐ ┌──────────────┐      ┌───────────────────────────┐
│   Supabase   │ │  ML Service  │ ◄──► │ VAPI AI (WebRTC & Webhook)│
│  Postgres +  │ │ Docker Host  │      │  Deepgram Voice Engine    │
│  RLS Ledger  │ │ (Render/Fly) │      └───────────────────────────┘
└──────────────┘ └──────────────┘
```

---

## 1. Supabase Database & Auth Setup

### Step 1.1: Create Project
1. Log into [Supabase](https://supabase.com) and create a new project.
2. Note your **Project URL**, **Anon Public Key**, and **Service Role Secret Key** from `Settings -> API`.

### Step 1.2: Execute Database Migrations (In Strict Order)
Open the Supabase SQL Editor and execute the schema and migration scripts in this order:

1. **Base Schema**: Run [supabase/schema.sql](file:///supabase/schema.sql)
   - Creates `users`, `interviews`, `interview_results` tables.
   - Sets up initial RLS policies and auth trigger.
2. **Hardening Migration**: Run [supabase/migrations/20261125000001_vapi_transcript_hardening.sql](file:///supabase/migrations/20261125000001_vapi_transcript_hardening.sql)
   - Creates `interview_transcripts` and `vapi_call_logs` tables.
   - Creates initial `deduct_interview_credit_atomic` function.
3. **Phase A2 Credit Ledger Migration**: Run [supabase/migrations/20261127000001_credit_ledger_and_billing.sql](file:///supabase/migrations/20261127000001_credit_ledger_and_billing.sql)
   - Creates append-only `credit_transactions` table.
   - Backfills opening balances.
   - Creates atomic PostgreSQL function `transact_credit_atomic`.
   - Adds `recruiter_notes`, `decided_by`, `decided_at` to `interview_results`.

### Step 1.3: Configure Authentication Redirect URLs
Under `Authentication -> URL Configuration`:
- **Site URL**: `https://your-production-domain.com`
- **Redirect URLs**:
  - `https://your-production-domain.com/**`
  - `https://your-production-domain.com/auth/callback`
  - `http://localhost:3000/**` (for local development)

### Step 1.4: Google OAuth (Optional / Production Auth)
Under `Authentication -> Providers -> Google`:
1. Enable Google provider.
2. Enter your Google Cloud Client ID and Secret.
3. In Google Cloud Console, add `https://<supabase-project-id>.supabase.co/auth/v1/callback` as an Authorized Redirect URI.

---

## 2. ML Microservice Deployment (`ml-service`)

The Python ML microservice runs a scikit-learn `RandomForestRegressor` and FastAPI.

### Step 2.1: Deploy to Render or Railway
1. **Repository Root**: Set root directory to `ml-service` (or use Dockerfile build).
2. **Build Settings**:
   - **Environment**: Docker
   - **Dockerfile Path**: `Dockerfile`
   - **Exposed Port**: `8000`
3. **Resources**:
   - Memory: **512 MB** (runtime usage is ~180MB)
   - CPU: **0.5 vCPU**
4. **Environment Variables**:
   ```
   PORT=8000
   MODEL_PATH=/app/model/random_forest_model.joblib
   ```
5. Once deployed, note the service URL (e.g., `https://intelliinterview-ml.onrender.com`). Verify by visiting `https://your-ml-service.com/health` (should return `{"status": "ok", "model_loaded": true}`).

---

## 3. Vercel Next.js App Deployment

### Step 3.1: Import Project to Vercel
1. Connect your Git repository to [Vercel](https://vercel.com).
2. Framework Preset: **Next.js**
3. Root Directory: `./` (or project root)
4. Build Command: `npm run build`
5. Output Directory: `.next`

### Step 3.2: Configure Production Environment Variables
In Vercel Project Settings -> Environment Variables, add:

| Variable Name | Environment | Description / Example |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Production, Preview | `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Production, Preview | Supabase anon public key |
| `SUPABASE_SERVICE_ROLE_KEY` | Production | Supabase secret service role key |
| `NEXT_PUBLIC_APP_URL` | Production | `https://your-production-domain.com` |
| `OPENROUTER_API_KEY` | Production | `sk-or-v1-...` |
| `OPENROUTER_MODEL` | Production | `openai/gpt-4o-mini` |
| `GEMINI_API_KEY` | Production | Google AI Studio API key |
| `GEMINI_MODEL` | Production | `gemini-1.5-flash` |
| `NEXT_PUBLIC_VAPI_PUBLIC_KEY` | Production | Vapi public key |
| `NEXT_PUBLIC_VAPI_ASSISTANT_ID` | Production | Vapi Assistant UUID |
| `VAPI_PRIVATE_KEY` | Production | Vapi private secret key |
| `VAPI_WEBHOOK_SECRET` | Production | Secure webhook secret string |
| `ML_SERVICE_URL` | Production | `https://your-ml-service.com` |
| `ALLOW_DEMO_TOPUP` | Production | Set `false` for real billing mode (or `true` on staging) |
| `NEXT_PUBLIC_ALLOW_DEMO_TOPUP` | Production | Set `false` in production |

---

## 4. VAPI AI Voice & Webhook Setup

1. Log into [Vapi Dashboard](https://dashboard.vapi.ai).
2. Under your Assistant settings:
   - **Transcriber**: Deepgram Nova-3 (`en-US`)
   - **Voice**: Selected conversational voice (e.g., `jennifer-playht` or OpenAI voice)
   - **Server URL**: `https://your-production-domain.com/api/webhook/vapi`
   - **Secret**: Enter the exact secret configured in `VAPI_WEBHOOK_SECRET`.
3. Under **Events**: Ensure `status-update`, `transcript`, and `end-of-call-report` are enabled.

---

## 5. Post-Deployment Verification Checklist

Execute these checks immediately after deployment:

- [ ] **Health Endpoint**:
  Visit `https://your-domain.com/api/health`. Confirm `status: "healthy"`, `database.reachable: true`, and `mlService.reachable: true`.
- [ ] **Authentication Flow**:
  Sign up with a new recruiter account. Confirm user lands on `/recruiter` with 5 opening credits in the ledger.
- [ ] **Billing & Ledger Audit**:
  Visit `https://your-domain.com/recruiter/billing`. Verify balance reads 5 credits and the initial signup bonus row appears in the ledger table.
- [ ] **Interview Creation**:
  Create a new interview role. Confirm link generation format: `https://your-domain.com/interview/<uuid>`.
- [ ] **Candidate Room Validation**:
  Open the interview link in an incognito window. Ensure candidate checklist loads without errors.
- [ ] **Microphone & Voice Connection**:
  Allow microphone and connect to the VAPI assistant. Check that audio speaks and speech waveforms activate.
- [ ] **Atomic Credit Deduction**:
  Verify upon call connect that the recruiter's balance decrements by exactly 1 credit, recorded in `credit_transactions` as `interview_started`.
- [ ] **Report & Recruiter Decision Record**:
  As recruiter, view candidate submission, inspect AI rubric scores and ML similarity cosine. Update hiring status to `selected` with notes. Confirm decision is saved and visible separately from AI scores.
