# IntelliInterview — 5 to 7 Minute Live Demonstration Walkthrough Script

> **Purpose**: A structured presenter guide for showcasing the IntelliInterview platform to evaluators, faculty, or stakeholders.
> **Total Duration**: 5–7 minutes

---

## ⏱️ Timeline & Stage Breakdown

| Minute | Stage | Core Feature Demonstrated |
|---|---|---|
| **0:00 – 1:00** | Stage 1: Pipeline Creation | Job description NLP taxonomy parsing, AI question generation |
| **1:00 – 2:30** | Stage 2: Candidate Voice Interview | WebRTC VAPI audio, live speech waveform, Deepgram Nova-3 transcription |
| **2:30 – 3:30** | Stage 3: Report & Evidence Scores | Verbatim evidence quotes, competency rubric bars (1-10) |
| **3:30 – 4:30** | Stage 4: ML vs AI Disagreement | Statistical TF-IDF vector cosine match vs Generative LLM reasoning |
| **4:30 – 5:30** | Stage 5: Psycholinguistics & Agility | Learning agility, filler ratio, Type-Token Ratio, resume claim checks |
| **5:30 – 6:30** | Stage 6: Human-in-the-Loop & Appeal | Recruiter decision record (notes, decided_by/at), candidate dispute appeal |
| **6:30 – 7:00** | Stage 7: Ledger & Billing | Append-only ledger, single atomic deduction per connect, demo top-up |

---

## 🎙️ Step-by-Step Presenter Script

### Stage 1: Creating an Interview Pipeline (0:00 – 1:00)
- **Click Path**: Navigate to `/recruiter/create`.
- **Action**: Enter Job Title (`Senior Full Stack Architect`), paste job description, click **Generate Questions**.
- **Presenter Narration**:
  > *"Welcome to IntelliInterview, our conversational AI screening and evaluation system. When a recruiter inputs a job specification, our background NLP pipeline extracts technical taxonomies and TF-IDF weighted keywords. Within seconds, generative AI crafts structured technical questions paired with expected conceptual key points. Notice our recruiter's credit balance: creating an interview pipeline checks that credits are available, but does NOT deduct any credits yet. Deductions are strictly deferred until a live candidate actually connects."*

---

### Stage 2: The Candidate Experience (1:00 – 2:30)
- **Click Path**: Copy the interview link and open in a new tab: `/interview/[interview_id]`.
- **Action**: Go through the Pre-Interview Audio Checklist. Click **Start Interview**, speak answer into microphone.
- **Presenter Narration**:
  > *"When the candidate accesses their link, the system checks whether the recruiter has an active credit balance. If the recruiter has zero credits, the candidate sees a clear notice that the interview is unavailable, protecting candidate trust. Once the candidate begins, our WebRTC pipeline connects to VAPI with Deepgram Nova-3 transcription. Notice the live waveform responsiveness. If the candidate denies microphone access or the connection drops before any spoken turn, our platform guarantees no deduction, or triggers an immediate automatic refund."*

---

### Stage 3: Candidate Report & Evidence-Linked Scores (2:30 – 3:30)
- **Click Path**: Return to `/recruiter/interviews/[interview_id]`, click **View Report** for candidate `Alex Rivera [Demo]`.
- **Action**: Point to competency rubric bars and verbatim transcript snippets.
- **Presenter Narration**:
  > *"Here is the evaluation report for our first candidate, Alex Rivera. In Phase B, every rubric score (1 to 10) is directly tied to verbatim transcript citations. Rather than generic praise, the system highlights the exact quote where Alex explained event-driven Kafka messaging and Next.js React Server Components. This creates verifiable, defensible evaluations."*

---

### Stage 4: The ML vs. AI Disagreement Card (3:30 – 4:30)
- **Click Path**: Open the evaluation modal for candidate `Jordan Lee [Demo]`.
- **Action**: Highlight the Disagreement Card: Generative LLM Score (8/10) vs. ML Vector Cosine Match (51%).
- **Presenter Narration**:
  > *"Here is one of our flagship architectural innovations: Dual ML vs Generative AI Evaluation. Candidate Jordan Lee speaks with polished verbal eloquence, achieving an 9/10 communication score from the generative model. However, our mathematical TF-IDF vector cosine similarity model flagged an alarm at 51%. Why? Because while the candidate sounded confident, they completely omitted the core distributed consensus primitives: Raft, quorum consensus, and split-brain recovery. This disagreement card alerts recruiters when rhetorical confidence masks missing technical substance."*
- **What to say about the Random Forest model**:
  > *"Our auxiliary Random Forest predictor was trained on 2,500 synthetic candidate evaluation samples combining cosine similarity, checkpoint coverage ratios, and hesitation metrics. Because real interview scoring distributions are proprietary and scarce, synthetic grounding allows our ensemble trees to identify non-linear feature interactions without bias."*

---

### Stage 5: Psycholinguistic Metrics, Learning Agility & Claims (4:30 – 5:30)
- **Click Path**: Scroll down in `FeedbackModal` to NLP and Linguistic metrics.
- **Action**: Show Filler Word Ratio (1.2%), Vocabulary Richness (74.5%), Learning Agility, and Resume Claims.
- **Presenter Narration**:
  > *"Below the rubric scores, our NLP engine analyzes delivery: filler word percentage (e.g. um, uh, like), lexical diversity using Type-Token Ratio, and speech pace. In Phase D, learning agility detects how quickly candidates adapt when probed with follow-up constraints. In Phase F, candidate claims from their uploaded resume are cross-verified against their spoken answers to detect unverified resume exaggerations."*

---

### Stage 6: Recruiter Decision Record & Candidate Score Appeal (5:30 – 6:30)
- **Click Path**: In `FeedbackModal`, show the **Recruiter Decision Record** section.
- **Action**: Select `Selected`, enter qualitative recruiter notes, click **Save Decision Record**. Show `Samir Patel`'s pending appeal.
- **Presenter Narration**:
  > *"Notice that AI NEVER auto-decides hiring outcomes. The final decision remains human-in-the-loop. The recruiter reviews AI scores, writes qualitative feedback notes, and commits the decision with their email and timestamp recorded permanently. Additionally, if candidate Samir Patel disputes a specific question score, our Phase G candidate score appeal workflow records the appeal for recruiter adjudication."*

---

### Stage 7: Credit Ledger & Billing Audit (6:30 – 7:00)
- **Click Path**: Navigate to `/recruiter/billing`.
- **Action**: Show active balance, ledger table rows, and demo top-up (+10 Credits).
- **Presenter Narration**:
  > *"Finally, here is our Phase A2 Credit Ledger. Every deduction, refund, and top-up is recorded in an immutable, append-only PostgreSQL ledger with unique idempotency keys so network retries never charge twice. For demonstration purposes, with `ALLOW_DEMO_TOPUP=true`, we can add demo credits with one click. In production, as detailed in docs/payments.md, Stripe webhooks invoke this exact same atomic procedure. Notice our balance increased to 25 credits, synchronized across all cards and sidebars."*
