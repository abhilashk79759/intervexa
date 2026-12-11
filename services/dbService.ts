import { DEFAULT_INTERVIEW_DURATION } from '../types/interviewDuration';
import crypto from 'crypto';
import { supabase, isSupabaseConfigured, getServiceSupabase, requireServiceSupabase } from './supabaseClient';
import { 
  UserProfile, 
  Interview, 
  InterviewResult, 
  UserRole,
  InterviewStatus,
  InterviewTranscriptTurn,
  VapiCallLog,
  CreditTransaction,
  CreditTransactionReason,
  CandidateDecision
} from '../types/database';
import {
  CodingEvaluation,
  CodingQuestion,
  CodingRound,
  CodingRoundStatus,
  CodingSession,
  CodingSubmission,
  UnifiedInterviewStage,
} from '../types/coding';
import { v4 as uuidv4 } from 'uuid';
import {
  PRACTICE_INTERVIEW_ID,
  PRACTICE_OWNER_EMAIL,
  getPracticeInterviewTemplate,
} from './interviewSessionTokenService';

const isProduction = process.env.NODE_ENV === 'production';

function isOfflineTestTransportError(err: any): boolean {
  const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === 'test');
  if (!isTestEnv || !err) return false;
  const msg = String(err?.message || err?.details || err || '');
  return /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(msg);
}

const inFlightSubmissionSlots = new Set<string>();
const inFlightResultSaves = new Map<string, Promise<InterviewResult>>();
const inFlightCreditOps = new Set<string>();

function isMissingColumnError(err: any, columnName?: string): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  const matchesCode = code === 'PGRST204' || code === '42703';
  const matchesMsg = /column .* does not exist|could not find the .* column/i.test(msg);
  if (!matchesCode && !matchesMsg) return false;
  if (!columnName) return true;
  return msg.toLowerCase().includes(columnName.toLowerCase());
}

function hydrateInterviewResult(row: any): InterviewResult {
  if (!row) return row;
  const rawScores = row.scores && typeof row.scores === 'object' ? { ...row.scores } : {};
  const metaNotes = typeof rawScores._recruiter_notes === 'string' ? rawScores._recruiter_notes : undefined;
  const metaDecidedBy = typeof rawScores._decided_by === 'string' ? rawScores._decided_by : undefined;
  const metaDecidedAt = typeof rawScores._decided_at === 'string' ? rawScores._decided_at : undefined;

  delete rawScores._recruiter_notes;
  delete rawScores._decided_by;
  delete rawScores._decided_at;

  return {
    ...row,
    scores: rawScores,
    recruiter_notes: row.recruiter_notes ?? metaNotes,
    decided_by: row.decided_by ?? metaDecidedBy,
    decided_at: row.decided_at ?? metaDecidedAt,
  } as InterviewResult;
}

function isDisconnectedPlaceholder(row: any): boolean {
  if (!row) return false;
  return (
    row.fullname === 'Candidate (Disconnected Session)' ||
    (typeof row.scores?.overall === 'number' &&
      row.scores.overall === 0 &&
      typeof row.recommendations === 'string' &&
      row.recommendations.includes('disconnected prior to manual submission'))
  );
}

function getPrivilegedClient(action: string) {
  return requireServiceSupabase(action);
}

export function assertDatabaseConfigured(action: string) {
  if (!isSupabaseConfigured()) {
    if (isProduction) {
      const msg = `[Database Service FATAL] Database operation '${action}' failed: Supabase is not configured in production environment. In-memory FallbackStore is disabled in production.`;
      console.error(msg);
      throw new Error(msg);
    } else {
      console.warn(`[Database Service Notice] Supabase not configured. Using development in-memory FallbackStore for '${action}'.`);
    }
  }
}

// In-memory / localStorage fallback storage for development or when Supabase keys are not yet configured
export class FallbackStore {
  private users: Map<string, UserProfile> = new Map();
  private interviews: Map<string, Interview> = new Map();
  private results: Map<string, InterviewResult> = new Map();
  private transcripts: Map<string, Map<number, InterviewTranscriptTurn>> = new Map();
  private callLogs: Map<string, VapiCallLog> = new Map();
  private transactions: CreditTransaction[] = [];
  private codingRounds: Map<string, CodingRound> = new Map();
  private codingQuestions: Map<string, CodingQuestion> = new Map();
  private codingSubmissions: Map<string, CodingSubmission> = new Map();
  private codingEvaluations: Map<string, CodingEvaluation> = new Map();
  private codingSessions: Map<string, CodingSession> = new Map();

  private assertNotProduction(action: string) {
    if (isProduction) {
      const msg = `[FallbackStore FATAL] In-memory FallbackStore is strictly disabled in production. Operation '${action}' was rejected because database is not configured.`;
      console.error(msg);
      throw new Error(msg);
    }
  }

  constructor() {
    this.seedDefaultData();
  }

  public reset() {
    this.users.clear();
    this.interviews.clear();
    this.results.clear();
    this.transcripts.clear();
    this.callLogs.clear();
    this.transactions = [];
    this.codingRounds.clear();
    this.codingQuestions.clear();
    this.codingSubmissions.clear();
    this.codingEvaluations.clear();
    this.codingSessions.clear();
    this.seedDefaultData();
  }

  private seedDefaultData() {
    const demoRecruiter: UserProfile = {
      id: 'demo-recruiter-uuid',
      email: 'recruiter@demo.com',
      credits: 5,
      role: 'recruiter',
      created_at: new Date().toISOString(),
    };

    const demoCandidate: UserProfile = {
      id: 'demo-candidate-uuid',
      email: 'candidate@demo.com',
      credits: 0,
      role: 'candidate',
      created_at: new Date().toISOString(),
    };

    this.users.set(demoRecruiter.email.toLowerCase(), demoRecruiter);
    this.users.set(demoCandidate.email.toLowerCase(), demoCandidate);

    this.transactions.push({
      id: 'tx-seed-recruiter',
      user_id: demoRecruiter.id,
      amount: demoRecruiter.credits,
      reason: 'signup_bonus',
      idempotency_key: `backfill_user_${demoRecruiter.id}`,
      created_at: demoRecruiter.created_at,
      balance_after: demoRecruiter.credits,
    });

    const demoInterviewId = '11111111-2222-3333-4444-555555555555';
    // Valid RFC 4122 v4 UUID for genuine practice sessions
    const genuinePracticeInterviewId = 'e0309b03-b76b-4399-b097-6f13cdf67089';
    const demoInterview: Interview = {
      interview_id: genuinePracticeInterviewId,
      userEmail: 'recruiter@demo.com',
      jobPosition: 'Senior Full Stack Engineer',
      jobDescription: 'Looking for a Senior Full Stack Engineer proficient with React, Next.js, TypeScript, Node.js, and System Design.',
      duration: DEFAULT_INTERVIEW_DURATION,
      type: 'Technical',
      questionList: [
        {
          question: 'Can you describe your experience with Next.js App Router and Server Components vs Client Components?',
          expectedKeyPoints: ['Data fetching patterns', 'Performance benefits', 'use client directive'],
          category: 'Technical Architecture'
        },
        {
          question: 'How do you design and optimize database queries and indexes for high-throughput SaaS applications?',
          expectedKeyPoints: ['Indexing strategies', 'Connection pooling', 'Caching layers'],
          category: 'Database Optimization'
        },
        {
          question: 'Tell me about a time you resolved a critical production bug under time pressure.',
          expectedKeyPoints: ['Root cause analysis', 'Communication with stakeholders', 'Preventive measures'],
          category: 'Problem-Solving'
        }
      ],
      created_at: new Date(Date.now() - 86400000).toISOString(),
      link_expiry: new Date(Date.now() + 6 * 86400000).toISOString(),
    };

    this.interviews.set(genuinePracticeInterviewId, demoInterview);
    // Backward-compatibility alias for existing test suites
    this.interviews.set(demoInterviewId, { ...demoInterview, interview_id: demoInterviewId });

    const demoResult: InterviewResult = {
      id: 'result-1',
      interview_id: demoInterviewId,
      fullname: 'Alex Johnson',
      email: 'alex.johnson@example.com',
      conversation_transcript: 'AI: Hello Alex, welcome! Can you tell me about your experience with Next.js App Router?\nAlex: Absolutely! I have been building Next.js apps with App Router for over 2 years, utilizing Server Components for initial rendering and streaming, while keeping interactivity in Client Components.',
      scores: {
        technical: 9,
        communication: 9,
        problem_solving: 8,
        experience: 9,
        overall: 9,
        ml_similarity_score: 89,
        linguistic_metrics: {
          confidenceScore: 9,
          fillerWordRatio: 1.2,
          vocabularyRichness: 64.5,
          speechPaceEstimate: 'Optimal',
          sentimentPolarity: 'Positive',
        },
      },
      recommendations: 'Strong technical background with clean explanations of Next.js and architectural trade-offs. Highly recommended for the on-site interview.',
      decision: 'selected',
      created_at: new Date(Date.now() - 3600000).toISOString(),
    };

    this.results.set(demoResult.id!, demoResult);
  }

  getUser(identifier: string, options?: { authId?: string; email?: string }): UserProfile | null {
    if (!identifier && !options?.email && !options?.authId) return null;
    const clean = (identifier || options?.email || options?.authId || '').trim();
    const lower = clean.toLowerCase();
    const isEmail = lower.includes('@');
    const targetEmail = isEmail ? lower : options?.email?.trim()?.toLowerCase();
    const authId = options?.authId || (!isEmail ? clean : undefined);

    if (targetEmail) {
      const byEmail = this.users.get(targetEmail);
      if (byEmail) {
        if (authId && byEmail.id !== authId) {
          byEmail.id = authId;
        }
        return byEmail;
      }
    }

    for (const u of Array.from(this.users.values())) {
      if ((authId && u.id === authId) || (targetEmail && u.email.toLowerCase() === targetEmail) || u.id === clean) {
        if (authId && u.id !== authId) {
          u.id = authId;
        }
        return u;
      }
    }
    return null;
  }

  syncUserId(email: string, newAuthId: string): UserProfile {
    const cleanEmail = email.trim().toLowerCase();
    let user = this.users.get(cleanEmail);
    if (!user) {
      for (const u of Array.from(this.users.values())) {
        if (u.email.toLowerCase() === cleanEmail) {
          user = u;
          break;
        }
      }
    }
    if (!user) {
      return this.createUser({ id: newAuthId, email: cleanEmail, role: 'recruiter', credits: 5 });
    }
    user.id = newAuthId;
    this.users.set(cleanEmail, user);
    for (const tx of this.transactions) {
      if (tx.user_id === user.id) {
        tx.user_id = newAuthId;
      }
    }
    return user;
  }

  createUser(profile: Partial<UserProfile> & { email: string }): UserProfile {
    const existing = this.getUser(profile.id || profile.email, { authId: profile.id, email: profile.email });
    if (existing) {
      if (profile.id && existing.id !== profile.id) existing.id = profile.id;
      if (profile.role) existing.role = profile.role;
      if (profile.credits !== undefined) existing.credits = profile.credits;
      return existing;
    }
    const defaultCredits =
      profile.credits !== undefined
        ? profile.credits
        : profile.role === 'candidate'
        ? 0
        : 5;
    const newUser: UserProfile = {
      id: profile.id || uuidv4(),
      email: profile.email.toLowerCase(),
      credits: defaultCredits,
      role: profile.role || 'recruiter',
      created_at: new Date().toISOString(),
    };
    this.users.set(newUser.email, newUser);
    return newUser;
  }

  transactCreditAtomic(params: {
    userId: string;
    amount: number;
    reason: CreditTransactionReason;
    idempotencyKey: string;
    interviewId?: string;
    userEmail?: string;
  }): { success: boolean; already_processed?: boolean; error?: string; new_balance?: number; transaction_id?: string } {
    this.assertNotProduction('transactCreditAtomic');
    const existingTx = this.transactions.find((t) => t.idempotency_key === params.idempotencyKey);
    const user = this.getUser(params.userId, { email: params.userEmail, authId: params.userId });
    if (!user) {
      return { success: false, error: 'User not found' };
    }
    if (existingTx) {
      return {
        success: true,
        already_processed: true,
        new_balance: user.credits,
        transaction_id: existingTx.id,
      };
    }
    if (params.amount < 0 && user.credits + params.amount < 0) {
      return {
        success: false,
        error: 'Insufficient credits',
        new_balance: user.credits,
      };
    }
    user.credits += params.amount;
    this.users.set(user.email.toLowerCase(), user);
    const txId = uuidv4();
    const newTx: CreditTransaction = {
      id: txId,
      user_id: user.id,
      interview_id: params.interviewId || null,
      amount: params.amount,
      reason: params.reason,
      idempotency_key: params.idempotencyKey,
      created_at: new Date().toISOString(),
      balance_after: user.credits,
    };
    this.transactions.push(newTx);
    return {
      success: true,
      already_processed: false,
      new_balance: user.credits,
      transaction_id: txId,
    };
  }

  refundInterviewCreditAtomic(
    interviewId: string,
    reason: CreditTransactionReason = 'refund_failed_call',
    customKey?: string
  ): { success: boolean; refunded?: boolean; alreadyRefunded?: boolean; error?: string; remainingCredits?: number } {
    this.assertNotProduction('refundInterviewCreditAtomic');
    if (interviewId === PRACTICE_INTERVIEW_ID) {
      return { success: true, alreadyRefunded: true };
    }
    const lockKey = `refund:${interviewId}`;
    if (inFlightCreditOps.has(lockKey)) {
      return { success: true, alreadyRefunded: true };
    }
    inFlightCreditOps.add(lockKey);
    try {
      const interview = this.interviews.get(interviewId);
      if (!interview) {
        return { success: false, error: 'Interview not found' };
      }
      if (interview.status === 'completed') {
        return { success: false, error: 'Completed interviews cannot be refunded.' };
      }
      if (!interview.credit_deducted) {
        return { success: true, alreadyRefunded: true };
      }
      const user = this.getUser(interview.userEmail);
      if (!user) {
        return { success: false, error: 'Recruiter not found for interview' };
      }
      const idempotencyKey = customKey || `refund_failed_call_${interviewId}`;
      const txRes = this.transactCreditAtomic({
        userId: user.id,
        amount: 1,
        reason,
        idempotencyKey,
        interviewId,
      });
      if (txRes.success) {
        interview.credit_deducted = false;
        this.interviews.set(interviewId, interview);
        return { success: true, refunded: true, remainingCredits: txRes.new_balance };
      }
      return { success: false, error: txRes.error };
    } finally {
      inFlightCreditOps.delete(lockKey);
    }
  }

  getCreditTransactions(identifier: string): CreditTransaction[] {
    this.assertNotProduction('getCreditTransactions');
    const user = this.getUser(identifier);
    if (!user) return [];
    const userTxs = this.transactions
      .filter((t) => t.user_id === user.id)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    let running = 0;
    const enriched = userTxs.map((t) => {
      running += t.amount;
      return { ...t, balance_after: running };
    });
    return enriched.reverse();
  }

  updateRecruiterDecision(
    resultId: string,
    recruiterEmail: string,
    decision: CandidateDecision,
    notes?: string
  ): { success: boolean; error?: string } {
    this.assertNotProduction('updateRecruiterDecision');
    let item = this.results.get(resultId);
    if (!item) {
      for (const res of Array.from(this.results.values())) {
        if (res.id === resultId || res.interview_id === resultId) {
          item = res;
          break;
        }
      }
    }
    if (!item) {
      return { success: false, error: 'Interview result not found' };
    }
    item.decision = decision;
    item.recruiter_notes = notes;
    item.decided_by = recruiterEmail.toLowerCase();
    item.decided_at = new Date().toISOString();
    this.results.set(item.id!, item);
    return { success: true };
  }

  deductCredit(identifier: string, amount: number = 1): { success: boolean; newCredits: number; error?: string } {
    this.assertNotProduction('deductCredit');
    const user = this.getUser(identifier);
    if (!user) {
      return { success: false, newCredits: 0, error: 'User not found' };
    }
    const res = this.transactCreditAtomic({
      userId: user.id,
      amount: -Math.abs(amount),
      reason: 'admin_adjustment',
      idempotencyKey: `deduct_${user.id}_${Date.now()}_${Math.random()}`,
    });
    if (!res.success) {
      return { success: false, newCredits: user.credits, error: res.error || 'Insufficient credits' };
    }
    return { success: true, newCredits: res.new_balance! };
  }

  addCredits(email: string, amount: number): { success: boolean; newCredits: number } {
    this.assertNotProduction('addCredits');
    let user = this.getUser(email);
    if (!user) {
      user = this.createUser({ email, credits: 0 });
    }
    const res = this.transactCreditAtomic({
      userId: user.id,
      amount: Math.abs(amount),
      reason: 'top_up',
      idempotencyKey: `topup_${user.id}_${Date.now()}_${Math.random()}`,
    });
    return { success: true, newCredits: res.new_balance! };
  }

  createInterview(interview: any): Interview {
    const interview_id = interview.interview_id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : uuidv4());
    const userEmail = interview.userEmail || interview.useremail || '';
    const jobPosition = interview.jobPosition || interview.jobposition || 'Software Engineer';
    const jobDescription = interview.jobDescription || interview.jobdescription || '';
    const duration = interview.duration || DEFAULT_INTERVIEW_DURATION;
    const type = interview.type || 'Technical';
    const questionList = interview.questionList || interview.questionlist || [];
    const created_at = interview.created_at || new Date().toISOString();
    const link_expiry = interview.link_expiry || new Date(Date.now() + 7 * 86400000).toISOString();

    if (userEmail && !this.users.has(userEmail.toLowerCase())) {
      this.createUser({
        email: userEmail.toLowerCase(),
        role: 'recruiter',
        credits: 5,
      });
    }

    const normalized: Interview = {
      interview_id,
      userEmail,
      jobPosition,
      jobDescription,
      duration,
      type,
      questionList,
      created_at,
      link_expiry,
      status: interview.status || 'created',
      credit_deducted: Boolean(interview.credit_deducted),
      vapi_call_id: interview.vapi_call_id,
      coding_enabled: Boolean(interview.coding_enabled),
      coding_config: interview.coding_config || null,
      interview_stage: interview.interview_stage || 'INTRODUCTION',
    };
    this.interviews.set(interview_id, normalized);
    return normalized;
  }

  createInterviewAndDeductCreditAtomic(params: {
    interview: any;
    idempotencyKey: string;
    userId?: string;
    codingRound?: CodingRound | null;
    codingQuestions?: CodingQuestion[];
  }): {
    success: boolean;
    already_processed?: boolean;
    error?: string;
    interview?: Interview;
    codingRound?: CodingRound | null;
    remainingCredits?: number;
  } {
    this.assertNotProduction('createInterviewAndDeductCreditAtomic');
    const existingTx = this.transactions.find((t) => t.idempotency_key === params.idempotencyKey);
    const email = (params.interview.userEmail || params.interview.useremail || '').toLowerCase();
    const authId = params.userId || (params.interview as any).userId;
    let user = this.getUser(email, { authId, email });
    if (!user && authId) {
      user = this.getUser(authId, { email });
    }
    if (!user) {
      return {
        success: false,
        error: 'Recruiter account not found. Please sign in with a registered recruiter account.',
      };
    }
    if (user.role !== 'recruiter' && user.role !== 'admin') {
      return {
        success: false,
        error: 'Only recruiter or admin accounts can create interviews.',
      };
    }
    if (Boolean(params.interview.coding_enabled) && (!params.interview.coding_config || !params.codingRound)) {
      return {
        success: false,
        error: 'Invalid coding configuration: coding_config is required when coding_enabled is TRUE.',
      };
    }
    if (existingTx) {
      const existingInterview = this.interviews.get(params.interview.interview_id);
      const existingRound = this.getCodingRoundByInterviewId(params.interview.interview_id);
      return {
        success: true,
        already_processed: true,
        interview: existingInterview || params.interview,
        codingRound: existingRound,
        remainingCredits: user.credits,
      };
    }
    if (user.credits < 1) {
      return {
        success: false,
        error: 'Insufficient credits. 1 credit required to create an interview pipeline.',
        remainingCredits: user.credits,
      };
    }

    // 1. Create interview record first
    const createdInterview = this.createInterview({
      ...params.interview,
      credit_deducted: true,
      status: 'created',
    });

    // 2. Persist coding_round & coding_questions BEFORE deducting credit (rollback if anything throws)
    let savedRound: CodingRound | null = null;
    try {
      if (params.codingRound) {
        savedRound = this.createOrUpdateCodingRound(params.codingRound);
      }
      if (params.codingQuestions && params.codingQuestions.length > 0) {
        this.saveCodingQuestions(params.codingQuestions);
      }
    } catch (err) {
      this.interviews.delete(createdInterview.interview_id);
      if (savedRound) this.codingRounds.delete(savedRound.id);
      throw err;
    }

    // 3. Deduct 1 credit ONLY after persistence succeeded
    user.credits -= 1;
    this.users.set(user.email.toLowerCase(), user);

    // 4. Record immutable transaction in ledger
    const txId = uuidv4();
    this.transactions.push({
      id: txId,
      user_id: user.id,
      interview_id: createdInterview.interview_id,
      amount: -1,
      reason: 'interview_created',
      idempotency_key: params.idempotencyKey,
      created_at: new Date().toISOString(),
      balance_after: user.credits,
    });

    return {
      success: true,
      already_processed: false,
      interview: createdInterview,
      codingRound: savedRound,
      remainingCredits: user.credits,
    };
  }

  getInterview(id: string): Interview | null {
    return this.interviews.get(id) || null;
  }

  getInterviewsByRecruiter(email: string): Interview[] {
    const cleanEmail = email.trim().toLowerCase();
    const list: Interview[] = [];
    for (const interview of Array.from(this.interviews.values())) {
      const creatorEmail = (interview.userEmail || (interview as any).useremail || '').toLowerCase();
      if (creatorEmail === cleanEmail) {
        list.push(interview);
      }
    }
    return list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  deleteInterview(interview_id: string, email: string): boolean {
    const item = this.interviews.get(interview_id);
    if (!item) return false;
    const creatorEmail = (item.userEmail || (item as any).useremail || '').toLowerCase();
    if (creatorEmail !== email.toLowerCase()) return false;
    this.interviews.delete(interview_id);

    // Cascade deletion of dependent candidate results, transcripts, and evaluations
    for (const [resId, res] of Array.from(this.results.entries())) {
      if (res.interview_id === interview_id) {
        this.results.delete(resId);
      }
    }
    for (const [rId, round] of Array.from(this.codingRounds.entries())) {
      if (round.interview_id === interview_id) {
        this.codingRounds.delete(rId);
      }
    }
    for (const [sessId, sess] of Array.from(this.codingSessions.entries())) {
      if (sess.interview_id === interview_id) {
        this.codingSessions.delete(sessId);
      }
    }
    for (const [qId, q] of Array.from(this.codingQuestions.entries())) {
      if (q.interview_id === interview_id) {
        this.codingQuestions.delete(qId);
      }
    }
    for (const [sId, s] of Array.from(this.codingSubmissions.entries())) {
      if (s.interview_id === interview_id) {
        this.codingSubmissions.delete(sId);
        for (const [eId, ev] of Array.from(this.codingEvaluations.entries())) {
          if (ev.submission_id === sId) {
            this.codingEvaluations.delete(eId);
          }
        }
      }
    }
    return true;
  }

  deleteInterviewResult(resultId: string, email: string): boolean {
    const cleanEmail = email.trim().toLowerCase();
    const item = this.results.get(resultId);
    if (item) {
      if (item.email.toLowerCase() !== cleanEmail) return false;
      this.results.delete(resultId);
      return true;
    }

    // Check if resultId was actually an interview_id for this candidate
    for (const [resId, res] of Array.from(this.results.entries())) {
      if (res.interview_id === resultId && res.email.toLowerCase() === cleanEmail) {
        this.results.delete(resId);
        return true;
      }
    }
    return false;
  }

  saveResult(result: InterviewResult): InterviewResult {
    const cleanEmail = (result.email || '').trim().toLowerCase();
    const isPractice = result.interview_id === PRACTICE_INTERVIEW_ID;

    // Upgrade disconnected placeholder or deduplicate repeated completion for same (interview_id, email)
    for (const [existingId, existing] of Array.from(this.results.entries())) {
      if (existing.interview_id !== result.interview_id) continue;

      const sameCandidate = (existing.email || '').trim().toLowerCase() === cleanEmail;
      if (isDisconnectedPlaceholder(existing)) {
        const updated: InterviewResult = {
          ...existing,
          ...result,
          id: existingId,
          email: cleanEmail,
          created_at: existing.created_at || result.created_at || new Date().toISOString(),
        };
        this.results.set(existingId, updated);
        if (!isDisconnectedPlaceholder(updated)) {
          this.updateInterviewStatus(updated.interview_id, 'completed');
        }
        return updated;
      }

      if (sameCandidate) {
        if (!isPractice) {
          if ((existing.scores?.overall || 0) === 0 && (result.scores?.overall || 0) > 0) {
            const updated: InterviewResult = {
              ...existing,
              ...result,
              id: existingId,
              email: cleanEmail,
              created_at: existing.created_at || result.created_at || new Date().toISOString(),
            };
            this.results.set(existingId, updated);
            this.updateInterviewStatus(updated.interview_id, 'completed');
            return updated;
          }
          return existing;
        }
        if (
          (existing.conversation_transcript || '').trim() ===
          (result.conversation_transcript || '').trim()
        ) {
          return existing;
        }
      }
    }

    const record: InterviewResult = {
      ...result,
      email: cleanEmail,
      id: result.id || uuidv4(),
      created_at: result.created_at || new Date().toISOString(),
    };
    this.results.set(record.id!, record);
    if (!isDisconnectedPlaceholder(record)) {
      this.updateInterviewStatus(record.interview_id, 'completed');
    }
    return record;
  }

  submitResult(result: InterviewResult): InterviewResult {
    return this.saveResult(result);
  }

  getResultById(resultId: string): InterviewResult | null {
    const cleanId = (resultId || '').trim();
    if (!cleanId) return null;
    const direct = this.results.get(cleanId);
    if (direct) return direct;
    for (const res of Array.from(this.results.values())) {
      if (res.id === cleanId) {
        return res;
      }
    }
    return null;
  }

  getResultsByInterview(interview_id: string): InterviewResult[] {
    const list: InterviewResult[] = [];
    for (const res of Array.from(this.results.values())) {
      if (res.interview_id === interview_id) {
        list.push(res);
      }
    }
    return list.sort((a, b) => new Date(b.created_at || '').getTime() - new Date(a.created_at || '').getTime());
  }

  getResultsByCandidate(email: string): InterviewResult[] {
    const cleanEmail = email.trim().toLowerCase();
    const list: InterviewResult[] = [];
    const seenResultIds = new Set<string>();
    const seenInterviewIdsWithResults = new Set<string>();

    for (const res of Array.from(this.results.values())) {
      const interview = this.interviews.get(res.interview_id);
      const isCandidate = (res.email || '').toLowerCase() === cleanEmail;
      const recruiterEmail = (interview?.userEmail || (interview as any)?.useremail || '').toLowerCase();
      const isRecruiter = Boolean(
        recruiterEmail &&
          recruiterEmail === cleanEmail &&
          res.interview_id !== PRACTICE_INTERVIEW_ID
      );

      if (isCandidate || isRecruiter) {
        const recordId = res.id || res.interview_id;
        if (!seenResultIds.has(recordId)) {
          seenResultIds.add(recordId);
          seenInterviewIdsWithResults.add(res.interview_id);
          list.push({
            ...res,
            jobPosition: interview?.jobPosition || (interview as any)?.jobposition || res.jobPosition || 'Interview Session',
            type: interview?.type || res.type || 'Technical',
            duration: interview?.duration || res.duration || DEFAULT_INTERVIEW_DURATION,
            jobDescription: interview?.jobDescription || (interview as any)?.jobdescription || res.jobDescription || '',
            userEmail: interview?.userEmail || (interview as any)?.useremail || '',
          });
        }
      }
    }

    // Include interviews created by this user that do not yet have candidate evaluation submissions
    for (const interview of Array.from(this.interviews.values())) {
      const recruiterEmail = (interview.userEmail || (interview as any).useremail || '').toLowerCase();
      if (recruiterEmail === cleanEmail && !seenInterviewIdsWithResults.has(interview.interview_id)) {
        list.push({
          id: interview.interview_id,
          interview_id: interview.interview_id,
          fullname: 'Evaluation Pending',
          email: interview.userEmail || (interview as any).useremail || '',
          jobPosition: interview.jobPosition || (interview as any).jobposition || 'Interview Session',
          type: interview.type || 'Technical',
          duration: interview.duration || DEFAULT_INTERVIEW_DURATION,
          jobDescription: interview.jobDescription || (interview as any).jobdescription || '',
          userEmail: interview.userEmail || (interview as any).useremail || '',
          scores: { overall: 0, technical: 0, communication: 0, problem_solving: 0, experience: 0 },
          decision: 'pending' as any,
          recommendations: 'Interview pipeline created. Candidate evaluation pending.',
          created_at: interview.created_at,
          conversation_transcript: '',
        });
      }
    }

    return list.sort((a, b) => new Date(b.created_at || '').getTime() - new Date(a.created_at || '').getTime());
  }

  saveTranscriptTurn(turn: InterviewTranscriptTurn): InterviewTranscriptTurn {
    if (!this.transcripts.has(turn.vapi_call_id)) {
      this.transcripts.set(turn.vapi_call_id, new Map());
    }
    const callTurns = this.transcripts.get(turn.vapi_call_id)!;
    if (!callTurns.has(turn.turn_order)) {
      callTurns.set(turn.turn_order, {
        ...turn,
        id: turn.id || uuidv4(),
        created_at: turn.created_at || new Date().toISOString(),
      });
    }
    return callTurns.get(turn.turn_order)!;
  }

  getTranscriptsByInterview(interviewId: string): InterviewTranscriptTurn[] {
    const list: InterviewTranscriptTurn[] = [];
    for (const callTurns of Array.from(this.transcripts.values())) {
      for (const turn of Array.from(callTurns.values())) {
        if (turn.interview_id === interviewId) {
          list.push(turn);
        }
      }
    }
    return list.sort((a, b) => a.turn_order - b.turn_order);
  }

  recordVapiCallEvent(callData: VapiCallLog): VapiCallLog {
    const existing = this.callLogs.get(callData.vapi_call_id);
    const updated: VapiCallLog = {
      ...existing,
      ...callData,
      id: existing?.id || callData.id || uuidv4(),
      created_at: existing?.created_at || callData.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    this.callLogs.set(callData.vapi_call_id, updated);
    return updated;
  }

  getVapiCallLog(vapiCallId: string): VapiCallLog | null {
    return this.callLogs.get(vapiCallId) || null;
  }

  deductInterviewCreditAtomic(
    interviewId: string,
    vapiCallId: string
  ): { success: boolean; deducted?: boolean; alreadyDeducted?: boolean; error?: string; remainingCredits?: number } {
    this.assertNotProduction('deductInterviewCreditAtomic');
    if (interviewId === PRACTICE_INTERVIEW_ID) {
      return { success: true, alreadyDeducted: true };
    }
    const lockKey = `deduct:${interviewId}`;
    if (inFlightCreditOps.has(lockKey)) {
      return { success: true, alreadyDeducted: true };
    }
    inFlightCreditOps.add(lockKey);
    try {
      const interview = this.interviews.get(interviewId);
      if (!interview) {
        return { success: false, error: 'Interview not found' };
      }
      if (interview.userEmail?.toLowerCase() === PRACTICE_OWNER_EMAIL) {
        return { success: true, alreadyDeducted: true };
      }
      if (interview.credit_deducted) {
        return { success: true, alreadyDeducted: true };
      }
      if (interview.status === 'completed' || interview.status === 'failed' || interview.status === 'incomplete') {
        return { success: false, error: `Cannot deduct credit for interview in status '${interview.status}'.` };
      }
      const user = this.getUser(interview.userEmail);
      if (!user || user.credits < 1) {
        interview.status = 'failed';
        interview.vapi_call_id = vapiCallId;
        return { success: false, error: 'Insufficient credits' };
      }
      const tx = this.transactCreditAtomic({
        userId: user.id,
        amount: -1,
        reason: 'interview_started',
        idempotencyKey: `interview_started_${interviewId}`,
        interviewId,
      });
      if (!tx.success) {
        interview.status = 'failed';
        interview.vapi_call_id = vapiCallId;
        return { success: false, error: tx.error || 'Failed to deduct credit' };
      }
      interview.credit_deducted = true;
      interview.status = 'in-progress';
      interview.vapi_call_id = vapiCallId;
      this.interviews.set(interviewId, interview);
      return { success: true, deducted: true, remainingCredits: tx.new_balance };
    } finally {
      inFlightCreditOps.delete(lockKey);
    }
  }

  updateInterviewStatus(interviewId: string, status: InterviewStatus, vapiCallId?: string): boolean {
    const interview = this.interviews.get(interviewId);
    if (!interview) return false;
    interview.status = status;
    if (vapiCallId) interview.vapi_call_id = vapiCallId;
    this.interviews.set(interviewId, interview);
    return true;
  }

  updateInterviewStage(interviewId: string, stage: UnifiedInterviewStage): boolean {
    const interview = this.interviews.get(interviewId);
    if (!interview) return false;
    interview.interview_stage = stage;
    this.interviews.set(interviewId, interview);
    return true;
  }

  createOrUpdateCodingRound(round: CodingRound): CodingRound {
    for (const [id, existing] of Array.from(this.codingRounds.entries())) {
      if (existing.interview_id === round.interview_id) {
        const merged = { ...existing, ...round, id: existing.id };
        this.codingRounds.set(id, merged);
        return merged;
      }
    }
    const created = { ...round, id: round.id || uuidv4(), created_at: round.created_at || new Date().toISOString() };
    this.codingRounds.set(created.id, created);
    return created;
  }

  getCodingRoundByInterviewId(interviewId: string): CodingRound | null {
    for (const round of Array.from(this.codingRounds.values())) {
      if (round.interview_id === interviewId) return round;
    }
    return null;
  }

  getCodingRoundById(roundId: string): CodingRound | null {
    return this.codingRounds.get(roundId) || null;
  }

  updateCodingRound(roundId: string, patch: Partial<CodingRound>): CodingRound | null {
    const existing = this.codingRounds.get(roundId);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    this.codingRounds.set(roundId, updated);
    return updated;
  }

  saveCodingQuestions(questions: CodingQuestion[]): CodingQuestion[] {
    if (questions.length === 0) return [];
    const roundId = questions[0]?.coding_round_id;
    const submittedIds = new Set(
      Array.from(this.codingSubmissions.values())
        .filter((s) => !roundId || s.coding_round_id === roundId)
        .map((s) => s.question_id)
    );
    const incomingIds = new Set(questions.map((q) => q.id).filter(Boolean));

    if (roundId) {
      for (const [existingId, existingQ] of Array.from(this.codingQuestions.entries())) {
        if (
          existingQ.coding_round_id === roundId &&
          !submittedIds.has(existingId) &&
          !incomingIds.has(existingId)
        ) {
          this.codingQuestions.delete(existingId);
        }
      }
    }

    const saved: CodingQuestion[] = [];
    for (const q of questions) {
      const targetId = q.id || uuidv4();
      if (submittedIds.has(targetId)) {
        const existingSubmitted = this.codingQuestions.get(targetId);
        if (existingSubmitted) {
          saved.push(existingSubmitted);
          continue;
        }
      }
      const record: CodingQuestion = {
        ...q,
        id: targetId,
        created_at: q.created_at || new Date().toISOString(),
      };
      this.codingQuestions.set(record.id, record);
      saved.push(record);
    }
    return saved;
  }

  getCodingQuestionsByRoundId(roundId: string): CodingQuestion[] {
    return Array.from(this.codingQuestions.values())
      .filter((q) => q.coding_round_id === roundId)
      .sort((a, b) => a.order_index - b.order_index);
  }

  getCodingQuestionsByInterviewId(interviewId: string): CodingQuestion[] {
    return Array.from(this.codingQuestions.values())
      .filter((q) => q.interview_id === interviewId)
      .sort((a, b) => a.order_index - b.order_index);
  }

  getCodingQuestionById(questionId: string): CodingQuestion | null {
    return this.codingQuestions.get(questionId) || null;
  }

  saveCodingSubmission(submission: CodingSubmission): CodingSubmission {
    const record: CodingSubmission = {
      ...submission,
      id: submission.id || uuidv4(),
      submitted_at: submission.submitted_at || new Date().toISOString(),
    };
    this.codingSubmissions.set(record.id, record);
    return record;
  }

  getCodingSubmissionsByRoundId(roundId: string): CodingSubmission[] {
    return Array.from(this.codingSubmissions.values())
      .filter((s) => s.coding_round_id === roundId)
      .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime());
  }

  getCodingSubmissionsByInterviewId(interviewId: string): CodingSubmission[] {
    return Array.from(this.codingSubmissions.values())
      .filter((s) => s.interview_id === interviewId)
      .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime());
  }

  saveCodingEvaluation(evaluation: CodingEvaluation): CodingEvaluation {
    const record: CodingEvaluation = {
      ...evaluation,
      id: evaluation.id || uuidv4(),
      created_at: evaluation.created_at || new Date().toISOString(),
    };
    this.codingEvaluations.set(record.id, record);
    return record;
  }

  getCodingEvaluationsByRoundId(roundId: string): CodingEvaluation[] {
    return Array.from(this.codingEvaluations.values())
      .filter((e) => e.coding_round_id === roundId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  createOrGetCodingSession(params: {
    id?: string;
    interview_id: string;
    coding_round_id: string;
    candidate_email: string;
    candidate_name?: string | null;
    coding_url?: string;
    session_token_hash?: string | null;
    token_expires_at?: string | null;
  }): CodingSession {
    const cleanEmail = params.candidate_email.trim().toLowerCase();
    for (const sess of Array.from(this.codingSessions.values())) {
      if (sess.interview_id === params.interview_id && sess.candidate_email.toLowerCase() === cleanEmail) {
        if (params.session_token_hash !== undefined) {
          const updated: CodingSession = {
            ...sess,
            session_token_hash: params.session_token_hash,
            token_expires_at: params.token_expires_at ?? sess.token_expires_at ?? null,
          };
          this.codingSessions.set(sess.id, updated);
          return updated;
        }
        return sess;
      }
    }
    const id = params.id || uuidv4();
    const session: CodingSession = {
      id,
      interview_id: params.interview_id,
      coding_round_id: params.coding_round_id,
      candidate_email: cleanEmail,
      candidate_name: params.candidate_name || null,
      status: 'created',
      coding_url: params.coding_url || `/candidate/coding/${id}`,
      session_token_hash: params.session_token_hash ?? null,
      token_expires_at: params.token_expires_at ?? null,
      started_at: null,
      expires_at: null,
      completed_at: null,
      created_at: new Date().toISOString(),
    };
    this.codingSessions.set(id, session);
    return session;
  }

  getCodingSessionById(sessionId: string): CodingSession | null {
    return this.codingSessions.get(sessionId) || null;
  }

  getCodingSessionByTokenHash(tokenHash: string): CodingSession | null {
    if (!tokenHash) return null;
    for (const sess of Array.from(this.codingSessions.values())) {
      if (sess.session_token_hash === tokenHash) {
        return sess;
      }
    }
    return null;
  }

  getCodingSessionByInterview(interviewId: string, candidateEmail?: string): CodingSession | null {
    const cleanEmail = candidateEmail?.trim().toLowerCase();
    for (const sess of Array.from(this.codingSessions.values())) {
      if (sess.interview_id === interviewId) {
        if (!cleanEmail || sess.candidate_email.toLowerCase() === cleanEmail) {
          return sess;
        }
      }
    }
    return null;
  }

  updateCodingSession(sessionId: string, patch: Partial<CodingSession>): CodingSession | null {
    const existing = this.codingSessions.get(sessionId);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    this.codingSessions.set(sessionId, updated);
    return updated;
  }
}

// Global fallback store instance
const fallback = new FallbackStore();

export const dbService = {
  resetStore(): void {
    fallback.reset();
    inFlightSubmissionSlots.clear();
    inFlightResultSaves.clear();
  },

  async findExistingUserReadOnly(params: {
    id?: string | null;
    email?: string | null;
  }): Promise<UserProfile | null> {
    const cleanId = params.id?.trim() || undefined;
    const cleanEmail = params.email?.trim().toLowerCase() || undefined;
    if (!cleanId && !cleanEmail) return null;

    if (!isSupabaseConfigured()) {
      return fallback.getUser(cleanId || cleanEmail || '', {
        authId: cleanId,
        email: cleanEmail,
      });
    }

    try {
      const client = getPrivilegedClient('findExistingUserReadOnly');
      const isUuid = Boolean(
        cleanId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)
      );

      if (isUuid && cleanId) {
        const { data: byId, error: idErr } = await client
          .from('users')
          .select('*')
          .eq('id', cleanId)
          .maybeSingle();
        if (idErr) {
          if (isOfflineTestTransportError(idErr)) {
            return fallback.getUser(cleanId || cleanEmail || '', { authId: cleanId, email: cleanEmail });
          }
          throw new Error(idErr.message);
        }
        if (byId) return byId as UserProfile;
      }

      if (cleanEmail) {
        const { data: byEmail, error: emailErr } = await client
          .from('users')
          .select('*')
          .eq('email', cleanEmail)
          .maybeSingle();
        if (emailErr) {
          if (isOfflineTestTransportError(emailErr)) {
            return fallback.getUser(cleanId || cleanEmail || '', { authId: cleanId, email: cleanEmail });
          }
          throw new Error(emailErr.message);
        }
        if (byEmail) return byEmail as UserProfile;
      }

      return null;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getUser(cleanId || cleanEmail || '', { authId: cleanId, email: cleanEmail });
      }
      throw err;
    }
  },

  async getUser(identifier: string, options?: { authId?: string; email?: string }): Promise<UserProfile | null> {
    if (!identifier && !options?.email && !options?.authId) return null;
    const clean = (identifier || options?.email || options?.authId || '').trim();
    const lower = clean.toLowerCase();
    const isEmail = lower.includes('@');
    const targetEmail = isEmail ? lower : options?.email?.trim()?.toLowerCase();
    const authId = options?.authId || (!isEmail ? clean : undefined);

    if (!isSupabaseConfigured()) {
      return fallback.getUser(identifier, options);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);

      // 1. Read-only lookup in public.users by UUID or email (never auto-create accounts or grant credits)
      let pubUser: UserProfile | null = null;
      if (isUuid) {
        const { data: byId, error: byIdErr } = await client
          .from('users')
          .select('*')
          .eq('id', clean)
          .maybeSingle();
        if (byIdErr && isOfflineTestTransportError(byIdErr)) {
          return fallback.getUser(identifier, options);
        }
        if (byId) pubUser = byId as UserProfile;
      }

      if (!pubUser && targetEmail) {
        const { data: byEmail, error: byEmailErr } = await client
          .from('users')
          .select('*')
          .eq('email', targetEmail)
          .maybeSingle();
        if (byEmailErr && isOfflineTestTransportError(byEmailErr)) {
          return fallback.getUser(identifier, options);
        }
        if (byEmail) pubUser = byEmail as UserProfile;
      }

      return pubUser;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getUser(identifier, options);
      }
      return null;
    }
  },

  async ensureRecruiterProfile(params: { email: string; authId?: string }): Promise<UserProfile> {
    const cleanEmail = params.email.trim().toLowerCase();
    const authId = params.authId;
    const user = await this.findExistingUserReadOnly({ id: authId, email: cleanEmail });
    if (!user) {
      throw new Error('User profile not found. Automatic profile provisioning is disabled.');
    }
    return user;
  },

  async syncUserId(email: string, newAuthId: string): Promise<UserProfile> {
    const cleanEmail = email.trim().toLowerCase();
    if (!isSupabaseConfigured()) {
      return fallback.syncUserId(cleanEmail, newAuthId);
    }
    const client = getPrivilegedClient('syncUserId');
    const { data: existing } = await client
      .from('users')
      .select('*')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (!existing) {
      throw new Error(`Cannot synchronize user ID: user ${cleanEmail} does not exist in public.users.`);
    }
    return existing as UserProfile;
  },

  async createUser(profile: Partial<UserProfile> & { email: string }): Promise<UserProfile> {
    if (!isSupabaseConfigured()) {
      return fallback.createUser(profile);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const defaultCredits =
        profile.credits !== undefined
          ? profile.credits
          : profile.role === 'candidate'
          ? 0
          : 5;

      const record: Record<string, any> = {
        email: profile.email.toLowerCase(),
        role: profile.role || 'recruiter',
        credits: defaultCredits,
      };
      if (profile.id) {
        record.id = profile.id;
      }

      const { data, error } = await client
        .from('users')
        .upsert(record, { onConflict: 'email' })
        .select()
        .single();

      if (error || !data) {
        return fallback.createUser(profile);
      }
      return data as UserProfile;
    } catch {
      return fallback.createUser(profile);
    }
  },

  async deductCredit(identifier: string, amount: number = 1): Promise<{ success: boolean; newCredits: number; error?: string }> {
    if (!identifier) {
      return { success: false, newCredits: 0, error: 'User identifier is required.' };
    }
    const clean = identifier.trim();
    const isEmail = clean.includes('@');
    const user = await this.findExistingUserReadOnly({
      id: !isEmail ? clean : undefined,
      email: isEmail ? clean : undefined,
    });
    if (!user) {
      if (!isSupabaseConfigured()) return fallback.deductCredit(identifier, amount);
      assertDatabaseConfigured('deductCredit');
      return { success: false, newCredits: 0, error: 'User not found' };
    }
    const res = await this.transactCreditAtomic({
      userId: user.id,
      amount: -Math.abs(amount),
      reason: 'admin_adjustment',
      idempotencyKey: `deduct_${user.id}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    });
    if (!res.success) {
      return { success: false, newCredits: res.new_balance ?? user.credits, error: res.error || 'Insufficient credits' };
    }
    return { success: true, newCredits: res.new_balance! };
  },

  async addCredits(email: string, amount: number, customIdempotencyKey?: string): Promise<{ success: boolean; newCredits: number; error?: string }> {
    const user = await this.findExistingUserReadOnly({ email });
    if (!user) {
      return { success: false, newCredits: 0, error: 'User not found' };
    }
    const res = await this.transactCreditAtomic({
      userId: user.id,
      amount: Math.abs(amount),
      reason: 'top_up',
      idempotencyKey: customIdempotencyKey || `topup_${user.id}_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    });
    if (!res.success) {
      return { success: false, newCredits: user.credits, error: res.error || 'Failed to add credits' };
    }
    return { success: true, newCredits: res.new_balance! };
  },

  async createInterview(interview: Partial<Interview> & { userEmail: string }): Promise<Interview> {
    const interview_id = interview.interview_id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : uuidv4());
    const now = new Date();
    const fullInterview: Interview = {
      interview_id,
      userEmail: interview.userEmail.toLowerCase(),
      jobPosition: interview.jobPosition || 'Software Engineer',
      jobDescription: interview.jobDescription || '',
      duration: interview.duration || DEFAULT_INTERVIEW_DURATION,
      type: (interview.type as any) || 'Technical',
      questionList: interview.questionList || [],
      created_at: interview.created_at || now.toISOString(),
      link_expiry: interview.link_expiry || new Date(now.getTime() + 7 * 86400000).toISOString(),
      status: interview.status || 'created',
      credit_deducted: Boolean(interview.credit_deducted),
      vapi_call_id: interview.vapi_call_id,
      resume_filename: interview.resume_filename,
      resume_url: interview.resume_url,
      resume_analysis: interview.resume_analysis,
      resume_match: interview.resume_match,
      coding_enabled: Boolean(interview.coding_enabled),
      coding_config: interview.coding_config || null,
      interview_stage: interview.interview_stage || 'INTRODUCTION',
    };

    if (!isSupabaseConfigured()) {
      return fallback.createInterview(fullInterview);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const payload: Record<string, any> = {
        interview_id: fullInterview.interview_id,
        useremail: fullInterview.userEmail,
        jobposition: fullInterview.jobPosition,
        jobdescription: fullInterview.jobDescription,
        duration: fullInterview.duration,
        type: fullInterview.type,
        questionlist: fullInterview.questionList,
        link_expiry: fullInterview.link_expiry,
        status: fullInterview.status,
        credit_deducted: fullInterview.credit_deducted,
        vapi_call_id: fullInterview.vapi_call_id,
        coding_enabled: fullInterview.coding_enabled,
        coding_config: fullInterview.coding_config,
        interview_stage: fullInterview.interview_stage,
      };

      if (interview.resume_filename) payload.resume_filename = interview.resume_filename;
      if (interview.resume_url) payload.resume_url = interview.resume_url;
      if (interview.resume_analysis) payload.resume_analysis = interview.resume_analysis;
      if (interview.resume_match) payload.resume_match = interview.resume_match;
      if ((interview as any).company_name) payload.company_name = (interview as any).company_name;
      if ((interview as any).experience_level) payload.experience_level = (interview as any).experience_level;

      let { data, error } = await client
        .from('interviews')
        .insert(payload)
        .select()
        .single();

      // Graceful fallback ONLY for non-coding optional columns; never silently strip coding columns when coding_enabled is true
      if (error && (error.message?.includes('column') || error.code === 'PGRST204')) {
        if (fullInterview.coding_enabled) {
          console.error('[CodingDB] Cannot insert coding-enabled interview because Supabase interviews table is missing coding columns:', {
            code: error.code,
            message: error.message,
          });
          throw new Error(
            `Database schema missing coding columns on interviews table (${error.message}). Apply supabase/migrations/20261201000001_coding_interview_module.sql.`
          );
        }
        delete payload.resume_filename;
        delete payload.resume_url;
        delete payload.resume_analysis;
        delete payload.resume_match;
        delete payload.company_name;
        delete payload.experience_level;
        delete payload.status;
        delete payload.credit_deducted;
        delete payload.vapi_call_id;
        delete payload.coding_enabled;
        delete payload.coding_config;
        delete payload.interview_stage;

        const retry = await client
          .from('interviews')
          .insert(payload)
          .select()
          .single();
        data = retry.data;
        error = retry.error;
      }

      if (error || !data) {
        console.error('Error inserting interview to Supabase:', error);
        if (!isOfflineTestTransportError(error)) {
          throw new Error(`Failed to insert interview to Supabase: ${error?.message || 'Unknown error'}`);
        }
        return fallback.createInterview(interview);
      }
      return {
        ...data,
        interview_id: data.interview_id || interview_id,
        userEmail: data.useremail || data.userEmail,
        jobPosition: data.jobposition || data.jobPosition,
        jobDescription: data.jobdescription || data.jobDescription,
        questionList: data.questionlist || data.questionList,
        status: data.status || interview.status || 'created',
        credit_deducted: Boolean(data.credit_deducted ?? interview.credit_deducted),
        vapi_call_id: data.vapi_call_id || interview.vapi_call_id,
        resume_filename: data.resume_filename || interview.resume_filename,
        resume_url: data.resume_url || interview.resume_url,
        resume_analysis: data.resume_analysis || interview.resume_analysis,
        resume_match: data.resume_match || interview.resume_match,
        company_name: data.company_name || (interview as any).company_name,
        experience_level: data.experience_level || (interview as any).experience_level,
        coding_enabled: Boolean(data.coding_enabled ?? interview.coding_enabled),
        coding_config: data.coding_config ?? interview.coding_config ?? null,
        interview_stage: data.interview_stage ?? interview.interview_stage ?? 'INTRODUCTION',
      } as Interview;
    } catch {
      return fallback.createInterview(interview);
    }
  },

  async createInterviewAndDeductCreditAtomic(params: {
    interview: Partial<Interview> & { userEmail: string };
    idempotencyKey?: string;
    userId?: string;
    codingRound?: CodingRound | null;
    codingQuestions?: CodingQuestion[];
  }): Promise<{
    success: boolean;
    already_processed?: boolean;
    error?: string;
    interview?: Interview;
    codingRound?: CodingRound | null;
    remainingCredits?: number;
  }> {
    const interview_id =
      params.interview.interview_id ||
      (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : uuidv4());
    const idempotencyKey = params.idempotencyKey || `create_iv_${interview_id}`;
    const now = new Date();
    const expiry = params.interview.link_expiry || new Date(now.getTime() + 7 * 86400000).toISOString();
    const authId = params.userId || (params.interview as any).userId;

    const fullInterview: Interview = {
      interview_id,
      userEmail: params.interview.userEmail.toLowerCase(),
      jobPosition: params.interview.jobPosition || 'Software Engineer',
      jobDescription: params.interview.jobDescription || '',
      duration: params.interview.duration || DEFAULT_INTERVIEW_DURATION,
      type: (params.interview.type as any) || 'Technical',
      questionList: params.interview.questionList || [],
      created_at: params.interview.created_at || now.toISOString(),
      link_expiry: expiry,
      status: 'created',
      credit_deducted: true,
      resume_filename: params.interview.resume_filename || undefined,
      resume_url: params.interview.resume_url || undefined,
      resume_analysis: params.interview.resume_analysis || undefined,
      resume_match: params.interview.resume_match || undefined,
      company_name: params.interview.company_name || undefined,
      experience_level: params.interview.experience_level || undefined,
      coding_enabled: Boolean(params.interview.coding_enabled),
      coding_config: params.interview.coding_config || null,
      interview_stage: params.interview.interview_stage || 'INTRODUCTION',
    };

    const preparedRound = params.codingRound
      ? { ...params.codingRound, interview_id }
      : null;
    const preparedQuestions = (params.codingQuestions || []).map((q, idx) => ({
      ...q,
      id: q.id || uuidv4(),
      coding_round_id: preparedRound?.id || q.coding_round_id,
      interview_id,
      order_index: q.order_index ?? idx,
    }));

    if (!idempotencyKey || !idempotencyKey.trim()) {
      return { success: false, error: 'idempotencyKey is required.' };
    }

    if (fullInterview.coding_enabled && !fullInterview.coding_config) {
      return {
        success: false,
        error: 'Invalid coding configuration: coding_config is required when coding_enabled is true.',
      };
    }

    if (!isSupabaseConfigured()) {
      return fallback.createInterviewAndDeductCreditAtomic({
        interview: fullInterview,
        idempotencyKey,
        userId: authId,
        codingRound: preparedRound,
        codingQuestions: preparedQuestions,
      });
    }

    try {
      const client = getPrivilegedClient('createInterviewAndDeductCreditAtomic');

      // 1. Read-only lookup of existing recruiter account (never auto-creates accounts or grants free credits)
      const user = await this.findExistingUserReadOnly({
        id: authId,
        email: fullInterview.userEmail,
      });
      if (!user) {
        return {
          success: false,
          error: 'Recruiter account not found. Please sign in with a registered recruiter account.',
        };
      }
      if (user.role !== 'recruiter' && user.role !== 'admin') {
        return {
          success: false,
          error: 'Only recruiter or admin accounts can create interviews.',
        };
      }

      // 2. Prefer single-transaction ACID RPC covering interview + coding_rounds + coding_questions + credit
      const { data: unifiedData, error: unifiedError } = await client.rpc(
        'create_interview_with_coding_atomic',
        {
          p_interview_id: interview_id,
          p_user_email: fullInterview.userEmail,
          p_job_position: fullInterview.jobPosition,
          p_job_description: fullInterview.jobDescription,
          p_duration: fullInterview.duration,
          p_type: fullInterview.type,
          p_question_list: fullInterview.questionList,
          p_link_expiry: fullInterview.link_expiry,
          p_idempotency_key: idempotencyKey,
          p_resume_filename: fullInterview.resume_filename || null,
          p_resume_url: fullInterview.resume_url || null,
          p_resume_analysis: fullInterview.resume_analysis || null,
          p_resume_match: fullInterview.resume_match || null,
          p_company_name: fullInterview.company_name || null,
          p_experience_level: fullInterview.experience_level || null,
          p_auth_user_id: user.id || null,
          p_coding_enabled: fullInterview.coding_enabled,
          p_coding_config: fullInterview.coding_config,
          p_coding_round_id: preparedRound?.id || null,
          p_coding_questions: preparedQuestions,
        }
      );

      if (!unifiedError && unifiedData) {
        const parsed = typeof unifiedData === 'string' ? JSON.parse(unifiedData) : unifiedData;
        if (parsed.success) {
          const persistedRound = preparedRound
            ? (await this.getCodingRoundByInterviewId(interview_id)) || preparedRound
            : null;
          if (process.env.NODE_ENV !== 'production') {
            fallback.createInterviewAndDeductCreditAtomic({
              interview: fullInterview,
              idempotencyKey,
              userId: user.id,
              codingRound: persistedRound,
              codingQuestions: preparedQuestions,
            });
          }
          return {
            success: true,
            already_processed: Boolean(parsed.already_processed),
            interview: fullInterview,
            codingRound: persistedRound,
            remainingCredits: parsed.remaining_credits,
          };
        }
        return {
          success: false,
          error: parsed.error || 'Failed to create interview and deduct credit',
          remainingCredits: parsed.current_balance,
        };
      }

      if (unifiedError) {
        console.warn('RPC create_interview_with_coding_atomic notice:', unifiedError.message);
        if (isOfflineTestTransportError(unifiedError)) {
          return fallback.createInterviewAndDeductCreditAtomic({
            interview: fullInterview,
            idempotencyKey,
            userId: authId,
            codingRound: preparedRound,
            codingQuestions: preparedQuestions,
          });
        }
        // Only fall back to multi-step persistence if the atomic RPC is not yet deployed (PGRST202)
        if (unifiedError.code !== 'PGRST202' && !String(unifiedError.message || '').includes('Could not find the function')) {
          return {
            success: false,
            error: unifiedError.message || 'Database rejected atomic interview creation.',
            remainingCredits: user.credits,
          };
        }
      }

      // 3. Multi-step safe fallback: persist interview + coding_rounds + coding_questions FIRST,
      // verify persistence, and ONLY THEN deduct 1 credit. Roll back on any failure.
      if (user.credits < 1) {
        return {
          success: false,
          error: 'Insufficient credits. 1 credit required to create an interview pipeline.',
          remainingCredits: user.credits,
        };
      }

      // Idempotency check if credit_transactions table is available
      try {
        const { data: existingTx } = await client
          .from('credit_transactions')
          .select('id, interview_id')
          .eq('idempotency_key', idempotencyKey)
          .maybeSingle();
        if (existingTx) {
          const existingInterview = await this.getInterviewById(
            existingTx.interview_id || interview_id
          );
          const existingRound = await this.getCodingRoundByInterviewId(
            existingTx.interview_id || interview_id
          );
          return {
            success: true,
            already_processed: true,
            interview: existingInterview || fullInterview,
            codingRound: existingRound,
            remainingCredits: user.credits,
          };
        }
      } catch {}

      let createdInterview: Interview | null = null;
      let savedRound: CodingRound | null = null;
      try {
        // Step A: Insert interview with credit_deducted = false until credit deduction commits
        createdInterview = await this.createInterview({
          ...fullInterview,
          credit_deducted: false,
        });

        // Step B: Persist coding_rounds & coding_questions when coding is enabled
        if (fullInterview.coding_enabled && preparedRound) {
          savedRound = await this.createOrUpdateCodingRound(preparedRound);
          if (preparedQuestions.length > 0) {
            await this.saveCodingQuestions(
              preparedQuestions.map((q) => ({ ...q, coding_round_id: savedRound!.id }))
            );
          }
          // Step C: Verify coding_rounds persistence in Supabase
          const verifiedRound = await this.getCodingRoundByInterviewId(interview_id);
          if (!verifiedRound) {
            throw new Error('Coding round persistence verification failed in Supabase.');
          }
          savedRound = verifiedRound;
        }
      } catch (persistErr: any) {
        // Roll back partial interview record so failed inserts never leave incomplete records
        if (createdInterview) {
          try {
            await client.from('interviews').delete().eq('interview_id', interview_id);
          } catch {}
        }
        return {
          success: false,
          error:
            persistErr?.message ||
            'Failed to persist interview and coding configuration. No credit was deducted.',
          remainingCredits: user.credits,
        };
      }

      // Step D: Deduct 1 credit ONLY after interview + coding_rounds persistence succeeded
      const tx = await this.transactCreditAtomic({
        userId: user.id,
        userEmail: user.email,
        amount: -1,
        reason: 'interview_created',
        idempotencyKey,
        interviewId: interview_id,
      });

      if (!tx.success) {
        // Roll back interview (and cascaded coding_round) if credit deduction fails
        try {
          await client.from('interviews').delete().eq('interview_id', interview_id);
        } catch {}
        return {
          success: false,
          error: tx.error || 'Credit deduction failed. Interview creation rolled back.',
          remainingCredits: tx.new_balance ?? user.credits,
        };
      }

      // Mark credit_deducted = true on the persisted interview
      try {
        await client
          .from('interviews')
          .update({ credit_deducted: true })
          .eq('interview_id', interview_id);
      } catch {}

      return {
        success: true,
        already_processed: Boolean(tx.already_processed),
        interview: { ...createdInterview, credit_deducted: true },
        codingRound: savedRound,
        remainingCredits: tx.new_balance,
      };
    } catch (err: any) {
      console.error('Exception in createInterviewAndDeductCreditAtomic:', err);
      if (isOfflineTestTransportError(err)) {
        return fallback.createInterviewAndDeductCreditAtomic({
          interview: fullInterview,
          idempotencyKey,
          userId: authId,
          codingRound: preparedRound,
          codingQuestions: preparedQuestions,
        });
      }
      return {
        success: false,
        error: err?.message || 'Failed to create interview in Supabase.',
      };
    }
  },

  async getInterviewById(interview_id: string): Promise<Interview | null> {
    if (!isSupabaseConfigured()) {
      return fallback.getInterview(interview_id);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('interviews')
        .select('*')
        .eq('interview_id', interview_id)
        .maybeSingle();

      if (error || !data) {
        const fb = fallback.getInterview(interview_id);
        if (fb) return fb;
        if (interview_id === PRACTICE_INTERVIEW_ID) {
          return getPracticeInterviewTemplate();
        }
        return null;
      }
      return {
        ...data,
        interview_id: data.interview_id || interview_id,
        userEmail: data.useremail || data.userEmail,
        jobPosition: data.jobposition || data.jobPosition,
        jobDescription: data.jobdescription || data.jobDescription,
        questionList: data.questionlist || data.questionList,
        status: data.status || 'created',
        credit_deducted: Boolean(data.credit_deducted),
        vapi_call_id: data.vapi_call_id,
        resume_filename: data.resume_filename,
        resume_url: data.resume_url,
        resume_analysis: data.resume_analysis,
        resume_match: data.resume_match,
        coding_enabled: Boolean(data.coding_enabled),
        coding_config: data.coding_config || null,
        interview_stage: data.interview_stage || 'INTRODUCTION',
      } as Interview;
    } catch {
      return fallback.getInterview(interview_id);
    }
  },

  async getInterviewsByRecruiter(email: string): Promise<Interview[]> {
    if (!isSupabaseConfigured()) {
      return fallback.getInterviewsByRecruiter(email);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const cleanEmail = email.trim().toLowerCase();
      const { data, error } = await client
        .from('interviews')
        .select('*')
        .eq('useremail', cleanEmail)
        .order('created_at', { ascending: false });

      if (error || !data) {
        return fallback.getInterviewsByRecruiter(cleanEmail);
      }
      return data.map((item: any) => ({
        ...item,
        interview_id: item.interview_id || item.id,
        userEmail: item.useremail || item.userEmail,
        jobPosition: item.jobposition || item.jobPosition,
        jobDescription: item.jobdescription || item.jobDescription,
        questionList: item.questionlist || item.questionList,
      })) as Interview[];
    } catch {
      return fallback.getInterviewsByRecruiter(email);
    }
  },

  async deleteInterview(
    interview_id: string,
    userEmail: string
  ): Promise<{ success: boolean; notFound?: boolean; unauthorized?: boolean; error?: string }> {
    const cleanEmail = userEmail.trim().toLowerCase();
    if (!isSupabaseConfigured()) {
      const fallbackItem = fallback.getInterview(interview_id);
      if (!fallbackItem) {
        return { success: false, notFound: true, error: 'Interview not found' };
      }
      if (fallbackItem.userEmail.toLowerCase() !== cleanEmail) {
        return {
          success: false,
          unauthorized: true,
          error: 'Unauthorized: You do not have permission to delete this interview.'
        };
      }
      fallback.deleteInterview(interview_id, cleanEmail);
      return { success: true };
    }
    try {
      const client = getPrivilegedClient('dbService');

      // 1. Fetch interview from Supabase to verify it exists and verify ownership
      const { data: existing, error: fetchErr } = await client
        .from('interviews')
        .select('*')
        .eq('interview_id', interview_id)
        .maybeSingle();

      if (fetchErr) {
        console.error('Error checking interview before delete:', fetchErr);
        return { success: false, error: fetchErr.message };
      }

      if (!existing) {
        // Check fallback store in case Supabase is empty or in dev mode
        const fallbackItem = fallback.getInterview(interview_id);
        if (fallbackItem) {
          const ownerEmail = (fallbackItem.userEmail || '').trim().toLowerCase();
          if (ownerEmail !== cleanEmail) {
            return {
              success: false,
              unauthorized: true,
              error: 'Unauthorized: You do not have permission to delete this interview.'
            };
          }
          fallback.deleteInterview(interview_id, cleanEmail);
          return { success: true };
        }
        return { success: false, notFound: true, error: 'Interview not found' };
      }

      const ownerEmail = (existing.useremail || existing.userEmail || '').trim().toLowerCase();
      if (ownerEmail !== cleanEmail) {
        // Unauthorized: User is NOT the creator/owner of this interview
        return {
          success: false,
          unauthorized: true,
          error: 'Unauthorized: You do not have permission to delete this interview.'
        };
      }

      // 2. Delete interview from public.interviews.
      // Database ON DELETE CASCADE on public.interview_results automatically removes
      // all child candidate results, questions, transcripts, and evaluations.
      const { error: delErr } = await client
        .from('interviews')
        .delete()
        .eq('interview_id', interview_id);

      if (delErr) {
        console.error('Error deleting interview from Supabase:', delErr);
        return { success: false, error: delErr.message };
      }

      // Ensure fallback store stays clean if mirrored
      fallback.deleteInterview(interview_id, cleanEmail);
      return { success: true };
    } catch (err: any) {
      console.error('Exception deleting interview:', err);
      return { success: false, error: err.message || 'Failed to delete interview' };
    }
  },

  async deleteInterviewResult(identifier: string, email: string): Promise<boolean> {
    const cleanEmail = email.trim().toLowerCase();
    if (!isSupabaseConfigured()) {
      return fallback.deleteInterviewResult(identifier, cleanEmail);
    }
    try {
      const client = getPrivilegedClient('dbService');

      // Look up candidate result by id or by interview_id + candidate email
      let targetResultId: string | null = null;

      const { data: resById } = await client
        .from('interview_results')
        .select('id, email')
        .eq('id', identifier)
        .maybeSingle();

      if (resById) {
        if ((resById.email || '').trim().toLowerCase() !== cleanEmail) {
          return false; // Unauthorized: does not belong to this candidate
        }
        targetResultId = resById.id;
      } else {
        const { data: resByInterview } = await client
          .from('interview_results')
          .select('id, email')
          .eq('interview_id', identifier)
          .eq('email', cleanEmail)
          .maybeSingle();

        if (resByInterview) {
          targetResultId = resByInterview.id;
        }
      }

      if (!targetResultId) {
        return fallback.deleteInterviewResult(identifier, cleanEmail);
      }

      const { error: delErr } = await client
        .from('interview_results')
        .delete()
        .eq('id', targetResultId);

      if (delErr) {
        console.error('Error deleting interview result:', delErr);
        return fallback.deleteInterviewResult(identifier, cleanEmail);
      }

      fallback.deleteInterviewResult(identifier, cleanEmail);
      return true;
    } catch (err) {
      console.error('Exception deleting interview result:', err);
      return fallback.deleteInterviewResult(identifier, cleanEmail);
    }
  },

  async submitInterviewResult(result: InterviewResult): Promise<InterviewResult> {
    const cleanEmail = (result.email || '').trim().toLowerCase();
    const normalizedResult: InterviewResult = {
      ...result,
      email: cleanEmail,
    };

    if (!isSupabaseConfigured()) {
      return fallback.saveResult(normalizedResult);
    }

    const lockKey = `${result.interview_id}:${cleanEmail}`;
    const existingPromise = inFlightResultSaves.get(lockKey);
    if (existingPromise) {
      return existingPromise;
    }

    const runSave = async (): Promise<InterviewResult> => {
      try {
        const client = getPrivilegedClient('submitInterviewResult');
        const isPractice = result.interview_id === PRACTICE_INTERVIEW_ID;

        // Ensure designated practice interview parent row exists so FK never fails on fresh databases
        if (isPractice) {
          const { data: practiceRow } = await client
            .from('interviews')
            .select('interview_id')
            .eq('interview_id', PRACTICE_INTERVIEW_ID)
            .maybeSingle();

          if (!practiceRow) {
            const template = getPracticeInterviewTemplate();
            await client.from('interviews').upsert(
              {
                interview_id: template.interview_id,
                useremail: template.userEmail,
                jobposition: template.jobPosition,
                jobdescription: template.jobDescription,
                duration: template.duration,
                type: template.type,
                questionlist: template.questionList,
                link_expiry: template.link_expiry,
                status: 'created',
                credit_deducted: true,
              },
              { onConflict: 'interview_id' }
            );
          }
        }

        // Check existing results for idempotency and disconnected-session placeholder upgrades
        const { data: existingRows, error: lookupErr } = await client
          .from('interview_results')
          .select('*')
          .eq('interview_id', result.interview_id)
          .order('created_at', { ascending: false });

        if (lookupErr) {
          if (isOfflineTestTransportError(lookupErr)) {
            return fallback.saveResult(normalizedResult);
          }
          throw new Error(`Failed to verify existing interview results: ${lookupErr.message}`);
        }

        const rows = Array.isArray(existingRows) ? existingRows : [];
        const placeholderRow = rows.find((row: any) =>
          isDisconnectedPlaceholder(row) &&
          (!isPractice || (row.email || '').trim().toLowerCase() === cleanEmail)
        );
        const sameCandidateRow = rows.find(
          (row: any) => (row.email || '').trim().toLowerCase() === cleanEmail
        );

        let targetRowIdToUpdate: string | null = null;
        if (placeholderRow) {
          targetRowIdToUpdate = placeholderRow.id;
        } else if (sameCandidateRow) {
          if (!isPractice) {
            const existingScore = Number(sameCandidateRow.scores?.overall || 0);
            const incomingScore = Number(result.scores?.overall || 0);
            if (existingScore === 0 && incomingScore > 0) {
              targetRowIdToUpdate = sameCandidateRow.id;
            } else {
              await client
                .from('interviews')
                .update({ status: 'completed' })
                .eq('interview_id', result.interview_id);
              return hydrateInterviewResult(sameCandidateRow);
            }
          } else {
            const sameTranscript =
              (sameCandidateRow.conversation_transcript || '').trim() ===
              (result.conversation_transcript || '').trim();
            if (sameTranscript) {
              return hydrateInterviewResult(sameCandidateRow);
            }
          }
        }

        const baseScores: Record<string, any> =
          result.scores && typeof result.scores === 'object' ? { ...result.scores } : {};

        const buildPayload = (includeRecruiterNotesCol: boolean): Record<string, any> => {
          const scoresPayload: Record<string, any> = { ...baseScores };
          if (!includeRecruiterNotesCol && result.recruiter_notes) {
            scoresPayload._recruiter_notes = result.recruiter_notes;
          }

          const payload: Record<string, any> = {
            interview_id: result.interview_id,
            fullname: result.fullname,
            email: cleanEmail,
            conversation_transcript: result.conversation_transcript,
            scores: scoresPayload,
            recommendations: result.recommendations,
            decision: result.decision,
          };

          if (includeRecruiterNotesCol && result.recruiter_notes !== undefined) {
            payload.recruiter_notes = result.recruiter_notes;
          }

          return payload;
        };

        const executeWrite = async (includeRecruiterNotesCol: boolean) => {
          const payload = buildPayload(includeRecruiterNotesCol);
          if (targetRowIdToUpdate) {
            return client
              .from('interview_results')
              .update(payload)
              .eq('id', targetRowIdToUpdate)
              .select()
              .single();
          }
          return client
            .from('interview_results')
            .insert(payload)
            .select()
            .single();
        };

        // Only send optional recruiter_notes column when populated; gracefully retry inside scores JSONB if column doesn't exist
        const shouldTryRecruiterNotesCol = result.recruiter_notes !== undefined;
        let { data, error } = await executeWrite(shouldTryRecruiterNotesCol);

        if (error && shouldTryRecruiterNotesCol && isMissingColumnError(error, 'recruiter_notes')) {
          const retry = await executeWrite(false);
          data = retry.data;
          error = retry.error;
        }

        if (error || !data) {
          if (isOfflineTestTransportError(error)) {
            return fallback.saveResult(normalizedResult);
          }
          console.error('[DB] Failed to persist interview_results:', {
            interviewId: result.interview_id,
            email: cleanEmail,
            code: error?.code,
            message: error?.message,
            details: error?.details,
          });
          throw new Error(
            `Failed to persist interview evaluation in Supabase: ${error?.message || 'No record returned'}`
          );
        }

        // Update interview completion status only AFTER evaluation persistence succeeds
        const { error: statusErr } = await client
          .from('interviews')
          .update({ status: 'completed' })
          .eq('interview_id', result.interview_id);

        if (statusErr) {
          console.warn('[DB] Notice updating interviews.status to completed:', statusErr.message);
        }

        const hydrated = hydrateInterviewResult(data);
        fallback.saveResult(hydrated);
        return hydrated;
      } catch (err: any) {
        if (isOfflineTestTransportError(err)) {
          return fallback.saveResult(normalizedResult);
        }
        throw err;
      } finally {
        inFlightResultSaves.delete(lockKey);
      }
    };

    const promise = runSave();
    inFlightResultSaves.set(lockKey, promise);
    return promise;
  },

  async getInterviewResultById(resultId: string): Promise<InterviewResult | null> {
    const cleanId = (resultId || '').trim();
    if (!cleanId) return null;

    if (!isSupabaseConfigured()) {
      return fallback.getResultById(cleanId);
    }

    try {
      const client = getPrivilegedClient('getInterviewResultById');
      const { data, error } = await client
        .from('interview_results')
        .select('*')
        .eq('id', cleanId)
        .maybeSingle();

      if (error) {
        if (error.code === '22P02') {
          return null;
        }
        if (isOfflineTestTransportError(error)) {
          return fallback.getResultById(cleanId);
        }
        throw new Error(error.message || 'Failed to fetch interview result');
      }

      if (!data) {
        return null;
      }

      return hydrateInterviewResult(data);
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getResultById(cleanId);
      }
      throw err;
    }
  },

  async getResultsByInterviewId(interview_id: string): Promise<InterviewResult[]> {
    if (!isSupabaseConfigured()) {
      return fallback.getResultsByInterview(interview_id);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('interview_results')
        .select('*')
        .eq('interview_id', interview_id)
        .order('created_at', { ascending: false });

      if (error) {
        if (isOfflineTestTransportError(error)) {
          return fallback.getResultsByInterview(interview_id);
        }
        throw new Error(error.message || 'Failed to fetch interview results');
      }

      if (!data || data.length === 0) {
        if (process.env.VITEST) {
          const fallbackResults = fallback.getResultsByInterview(interview_id);
          if (fallbackResults.length > 0) {
            return fallbackResults;
          }
        }
        return [];
      }
      return data.map((row: any) => hydrateInterviewResult(row));
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getResultsByInterview(interview_id);
      }
      throw err;
    }
  },

  async getResultsByCandidateEmail(email: string): Promise<InterviewResult[]> {
    const cleanEmail = email.trim().toLowerCase();
    if (!isSupabaseConfigured()) {
      return fallback.getResultsByCandidate(cleanEmail);
    }
    try {
      const client = getPrivilegedClient('dbService');

      // 1. Fetch all interviews created by this user (as recruiter/owner)
      const { data: userInterviews, error: invErr } = await client
        .from('interviews')
        .select('*')
        .eq('useremail', cleanEmail)
        .order('created_at', { ascending: false });

      if (invErr) {
        if (isOfflineTestTransportError(invErr)) {
          return fallback.getResultsByCandidate(cleanEmail);
        }
        console.error('Error fetching user interviews:', invErr);
        throw new Error(invErr.message || 'Failed to fetch user interviews');
      }

      const interviewIds = (userInterviews || [])
        .map((i: any) => i.interview_id)
        .filter((id: string) => id !== PRACTICE_INTERVIEW_ID);

      // 2. Fetch completed candidate evaluations for those interviews
      let resultsForUserInterviews: any[] = [];
      if (interviewIds.length > 0) {
        const { data: resData, error: resErr } = await client
          .from('interview_results')
          .select('*, interviews(*)')
          .in('interview_id', interviewIds)
          .order('created_at', { ascending: false });

        if (resErr) {
          if (isOfflineTestTransportError(resErr)) {
            return fallback.getResultsByCandidate(cleanEmail);
          }
          throw new Error(resErr.message || 'Failed to fetch interview results');
        }
        if (resData) {
          resultsForUserInterviews = resData;
        }
      }

      // 3. Fetch submissions where the user was the candidate
      const { data: candidateResults, error: candErr } = await client
        .from('interview_results')
        .select('*, interviews(*)')
        .eq('email', cleanEmail)
        .order('created_at', { ascending: false });

      if (candErr) {
        if (isOfflineTestTransportError(candErr)) {
          return fallback.getResultsByCandidate(cleanEmail);
        }
        console.error('Error fetching candidate submissions:', candErr);
        throw new Error(candErr.message || 'Failed to fetch candidate results');
      }

      const combined: InterviewResult[] = [];
      const seenResultIds = new Set<string>();
      const seenInterviewIdsWithResults = new Set<string>();

      const allResults = [...resultsForUserInterviews, ...(candidateResults || [])];

      for (const item of allResults) {
        if (
          item.interview_id === PRACTICE_INTERVIEW_ID &&
          (item.email || '').trim().toLowerCase() !== cleanEmail
        ) {
          continue;
        }
        const recordId = item.id || item.interview_id;
        if (!seenResultIds.has(recordId)) {
          seenResultIds.add(recordId);
          seenInterviewIdsWithResults.add(item.interview_id);
          const interview = item.interviews || {};
          const hydrated = hydrateInterviewResult(item);
          combined.push({
            ...hydrated,
            jobPosition: interview.jobposition || interview.jobPosition || hydrated.jobPosition || 'Interview Session',
            type: interview.type || hydrated.type || 'Technical',
            duration: interview.duration || hydrated.duration || DEFAULT_INTERVIEW_DURATION,
            jobDescription: interview.jobdescription || interview.jobDescription || hydrated.jobDescription || '',
            userEmail: interview.useremail || interview.userEmail || '',
          });
        }
      }

      // 4. Include interviews created by user that are pending candidate completion
      for (const inv of (userInterviews || [])) {
        if (
          inv.interview_id !== PRACTICE_INTERVIEW_ID &&
          !seenInterviewIdsWithResults.has(inv.interview_id)
        ) {
          combined.push({
            id: inv.interview_id,
            interview_id: inv.interview_id,
            fullname: 'Evaluation Pending',
            email: inv.useremail,
            jobPosition: inv.jobposition || inv.jobPosition || 'Interview Session',
            type: inv.type || 'Technical',
            duration: inv.duration || DEFAULT_INTERVIEW_DURATION,
            jobDescription: inv.jobdescription || inv.jobDescription || '',
            userEmail: inv.useremail || '',
            scores: { overall: 0, technical: 0, communication: 0, problem_solving: 0, experience: 0 },
            decision: 'pending' as any,
            recommendations: 'Interview pipeline created. Candidate evaluation pending.',
            created_at: inv.created_at,
            conversation_transcript: '',
          });
        }
      }

      combined.sort((a, b) => new Date(b.created_at || '').getTime() - new Date(a.created_at || '').getTime());
      return combined;
    } catch (err: any) {
      console.error('Exception fetching interview history:', err);
      if (isOfflineTestTransportError(err)) {
        return fallback.getResultsByCandidate(cleanEmail);
      }
      throw err;
    }
  },

  async saveTranscriptTurn(turn: InterviewTranscriptTurn): Promise<InterviewTranscriptTurn> {
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('saveTranscriptTurn');
      return fallback.saveTranscriptTurn(turn);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const payload = {
        interview_id: turn.interview_id,
        vapi_call_id: turn.vapi_call_id,
        speaker: turn.speaker,
        role: turn.role || 'user',
        transcript: turn.transcript,
        transcript_type: turn.transcript_type || 'final',
        confidence: turn.confidence ?? 1.0,
        turn_order: turn.turn_order,
      };

      const { data, error } = await client
        .from('interview_transcripts')
        .upsert(payload, { onConflict: 'vapi_call_id,turn_order' })
        .select()
        .maybeSingle();

      if (error) {
        console.error('Error saving transcript turn to Supabase:', error);
        assertDatabaseConfigured('saveTranscriptTurn');
        return fallback.saveTranscriptTurn(turn);
      }
      return (data || turn) as InterviewTranscriptTurn;
    } catch (err) {
      console.error('Exception saving transcript turn:', err);
      assertDatabaseConfigured('saveTranscriptTurn');
      return fallback.saveTranscriptTurn(turn);
    }
  },

  async getTranscriptTurnsByInterviewId(interviewId: string): Promise<InterviewTranscriptTurn[]> {
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('getTranscriptTurnsByInterviewId');
      return fallback.getTranscriptsByInterview(interviewId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('interview_transcripts')
        .select('*')
        .eq('interview_id', interviewId)
        .order('turn_order', { ascending: true });

      if (error || !data) {
        assertDatabaseConfigured('getTranscriptTurnsByInterviewId');
        return fallback.getTranscriptsByInterview(interviewId);
      }
      return data as InterviewTranscriptTurn[];
    } catch (err) {
      console.error('Exception getting transcripts:', err);
      assertDatabaseConfigured('getTranscriptTurnsByInterviewId');
      return fallback.getTranscriptsByInterview(interviewId);
    }
  },

  async recordVapiCallEvent(callData: VapiCallLog): Promise<VapiCallLog> {
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('recordVapiCallEvent');
      return fallback.recordVapiCallEvent(callData);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const payload: Record<string, any> = {
        interview_id: callData.interview_id,
        vapi_call_id: callData.vapi_call_id,
        status: callData.status,
        ended_reason: callData.ended_reason,
        duration_seconds: callData.duration_seconds || 0,
        recording_url: callData.recording_url,
        summary: callData.summary,
        transcript: callData.transcript,
        cost: callData.cost || 0.0,
        metadata: callData.metadata || {},
        updated_at: new Date().toISOString(),
      };

      const { data, error } = await client
        .from('vapi_call_logs')
        .upsert(payload, { onConflict: 'vapi_call_id' })
        .select()
        .maybeSingle();

      if (error) {
        console.error('Error recording VAPI call event to Supabase:', error);
        assertDatabaseConfigured('recordVapiCallEvent');
        return fallback.recordVapiCallEvent(callData);
      }
      return (data || callData) as VapiCallLog;
    } catch (err) {
      console.error('Exception recording VAPI call log:', err);
      assertDatabaseConfigured('recordVapiCallEvent');
      return fallback.recordVapiCallEvent(callData);
    }
  },

  async getVapiCallLog(vapiCallId: string): Promise<VapiCallLog | null> {
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('getVapiCallLog');
      return fallback.getVapiCallLog(vapiCallId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('vapi_call_logs')
        .select('*')
        .eq('vapi_call_id', vapiCallId)
        .maybeSingle();

      if (error || !data) {
        assertDatabaseConfigured('getVapiCallLog');
        return fallback.getVapiCallLog(vapiCallId);
      }
      return data as VapiCallLog;
    } catch (err) {
      console.error('Exception getting VAPI call log:', err);
      assertDatabaseConfigured('getVapiCallLog');
      return fallback.getVapiCallLog(vapiCallId);
    }
  },

  async transactCreditAtomic(params: {
    userId: string;
    amount: number;
    reason: CreditTransactionReason;
    idempotencyKey: string;
    interviewId?: string;
    userEmail?: string;
  }): Promise<{ success: boolean; already_processed?: boolean; error?: string; new_balance?: number; transaction_id?: string }> {
    if (!params.idempotencyKey || !params.idempotencyKey.trim()) {
      return { success: false, error: 'idempotencyKey is required' };
    }
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('transactCreditAtomic');
      return fallback.transactCreditAtomic(params);
    }
    try {
      const client = getPrivilegedClient('transactCreditAtomic');
      let targetUserId = params.userId;
      let targetEmail = params.userEmail;

      // 1. Read-only user resolution (never auto-create accounts or grant free credits)
      const isEmailId = targetUserId.includes('@');
      const existingUser = await this.findExistingUserReadOnly({
        id: !isEmailId ? targetUserId : undefined,
        email: targetEmail || (isEmailId ? targetUserId : undefined),
      });
      if (!existingUser) {
        return { success: false, error: 'User not found' };
      }
      targetUserId = existingUser.id;
      targetEmail = existingUser.email;

      // 2. Execute RPC
      const { data, error } = await client.rpc('transact_credit_atomic', {
        p_user_id: targetUserId,
        p_amount: params.amount,
        p_reason: params.reason,
        p_idempotency_key: params.idempotencyKey,
        p_interview_id: params.interviewId || null,
      });

      if (!error && data) {
        const parsed = typeof data === 'string' ? JSON.parse(data) : data;
        if (parsed.success) {
          fallback.transactCreditAtomic({ ...params, userId: targetUserId, userEmail: targetEmail });
          return {
            success: true,
            already_processed: Boolean(parsed.already_processed),
            new_balance: parsed.new_balance ?? parsed.balance,
            transaction_id: parsed.transaction_id,
          };
        }

        return {
          success: false,
          error: parsed.error || 'Transaction failed',
          new_balance: parsed.current_balance,
        };
      }

      if (error) {
        console.warn('RPC transact_credit_atomic notice:', error.message);
        if (isOfflineTestTransportError(error)) {
          return fallback.transactCreditAtomic({ ...params, userId: targetUserId, userEmail: targetEmail });
        }
        return {
          success: false,
          error: error.message || 'Credit transaction failed',
        };
      }
      return { success: false, error: 'Credit transaction returned empty response' };
    } catch (err: any) {
      console.error('Exception in transactCreditAtomic:', err);
      if (isOfflineTestTransportError(err)) {
        return fallback.transactCreditAtomic(params);
      }
      return {
        success: false,
        error: err?.message || 'Credit transaction exception',
      };
    }
  },

  async deductInterviewCreditAtomic(
    interviewId: string,
    vapiCallId: string
  ): Promise<{ success: boolean; deducted?: boolean; alreadyDeducted?: boolean; error?: string; remainingCredits?: number }> {
    if (interviewId === PRACTICE_INTERVIEW_ID) {
      return { success: true, alreadyDeducted: true };
    }
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('deductInterviewCreditAtomic');
      return fallback.deductInterviewCreditAtomic(interviewId, vapiCallId);
    }
    const lockKey = `deduct:${interviewId}`;
    if (inFlightCreditOps.has(lockKey)) {
      return { success: true, alreadyDeducted: true };
    }
    inFlightCreditOps.add(lockKey);
    try {
      const client = getPrivilegedClient('deductInterviewCreditAtomic');
      const interview = await this.getInterviewById(interviewId);
      if (!interview) {
        return { success: false, error: 'Interview not found' };
      }
      if (interview.userEmail?.toLowerCase() === PRACTICE_OWNER_EMAIL) {
        return { success: true, alreadyDeducted: true };
      }
      if (interview.credit_deducted) {
        return { success: true, alreadyDeducted: true };
      }
      if (interview.status === 'completed' || interview.status === 'failed' || interview.status === 'incomplete') {
        return { success: false, error: `Cannot deduct credit for interview in status '${interview.status}'.` };
      }

      const recruiter = await this.findExistingUserReadOnly({ email: interview.userEmail });
      if (!recruiter || recruiter.credits < 1) {
        await client
          .from('interviews')
          .update({ status: 'failed', vapi_call_id: vapiCallId })
          .eq('interview_id', interviewId)
          .eq('credit_deducted', false);
        return { success: false, error: 'Insufficient credits' };
      }

      // Atomic compare-and-set on interviews.credit_deducted (false -> true) before ledger debit
      const { data: claimedRow, error: claimErr } = await client
        .from('interviews')
        .update({
          credit_deducted: true,
          status: 'in-progress',
          vapi_call_id: vapiCallId,
        })
        .eq('interview_id', interviewId)
        .eq('credit_deducted', false)
        .not('status', 'in', '("completed","failed","incomplete")')
        .select('interview_id')
        .maybeSingle();

      if (claimErr) {
        if (isOfflineTestTransportError(claimErr)) {
          return fallback.deductInterviewCreditAtomic(interviewId, vapiCallId);
        }
        return { success: false, error: claimErr.message || 'Failed to lock interview credit state' };
      }

      if (!claimedRow) {
        const latest = await this.getInterviewById(interviewId);
        if (latest?.credit_deducted) {
          return { success: true, alreadyDeducted: true };
        }
        return { success: false, error: 'Interview cannot be charged in its current state.' };
      }

      const tx = await this.transactCreditAtomic({
        userId: recruiter.id,
        userEmail: recruiter.email,
        amount: -1,
        reason: 'interview_started',
        idempotencyKey: `interview_started_${interviewId}`,
        interviewId,
      });

      if (!tx.success) {
        await client
          .from('interviews')
          .update({ credit_deducted: false, status: 'failed', vapi_call_id: vapiCallId })
          .eq('interview_id', interviewId);
        return { success: false, error: tx.error || 'Failed to deduct interview credit' };
      }

      fallback.deductInterviewCreditAtomic(interviewId, vapiCallId);
      return {
        success: true,
        deducted: true,
        remainingCredits: tx.new_balance,
      };
    } catch (err: any) {
      console.error('Exception in deductInterviewCreditAtomic:', err);
      if (isOfflineTestTransportError(err)) {
        return fallback.deductInterviewCreditAtomic(interviewId, vapiCallId);
      }
      assertDatabaseConfigured('deductInterviewCreditAtomic');
      return { success: false, error: err?.message || 'Failed to deduct interview credit' };
    } finally {
      inFlightCreditOps.delete(lockKey);
    }
  },

  async refundInterviewCreditAtomic(
    interviewId: string,
    reason: CreditTransactionReason = 'refund_failed_call',
    customKey?: string
  ): Promise<{ success: boolean; refunded?: boolean; alreadyRefunded?: boolean; error?: string; remainingCredits?: number }> {
    if (interviewId === PRACTICE_INTERVIEW_ID) {
      return { success: true, alreadyRefunded: true };
    }
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('refundInterviewCreditAtomic');
      return fallback.refundInterviewCreditAtomic(interviewId, reason, customKey);
    }
    const lockKey = `refund:${interviewId}`;
    if (inFlightCreditOps.has(lockKey)) {
      return { success: true, alreadyRefunded: true };
    }
    inFlightCreditOps.add(lockKey);
    try {
      const client = getPrivilegedClient('refundInterviewCreditAtomic');
      const interview = await this.getInterviewById(interviewId);
      if (!interview) {
        return { success: false, error: 'Interview not found' };
      }
      if (interview.userEmail?.toLowerCase() === PRACTICE_OWNER_EMAIL) {
        return { success: true, alreadyRefunded: true };
      }
      if (interview.status === 'completed') {
        return { success: false, error: 'Completed interviews cannot be refunded.' };
      }
      if (!interview.credit_deducted) {
        return { success: true, alreadyRefunded: true };
      }

      const recruiter = await this.findExistingUserReadOnly({ email: interview.userEmail });
      if (!recruiter) {
        return { success: false, error: 'Recruiter not found for interview' };
      }

      // Atomic compare-and-set on interviews.credit_deducted (true -> false) before ledger credit
      const { data: claimedRow, error: claimErr } = await client
        .from('interviews')
        .update({ credit_deducted: false })
        .eq('interview_id', interviewId)
        .eq('credit_deducted', true)
        .neq('status', 'completed')
        .select('interview_id')
        .maybeSingle();

      if (claimErr) {
        if (isOfflineTestTransportError(claimErr)) {
          return fallback.refundInterviewCreditAtomic(interviewId, reason, customKey);
        }
        return { success: false, error: claimErr.message || 'Failed to lock interview refund state' };
      }

      if (!claimedRow) {
        return { success: true, alreadyRefunded: true };
      }

      const idempotencyKey = customKey || `refund_failed_call_${interviewId}`;
      const tx = await this.transactCreditAtomic({
        userId: recruiter.id,
        userEmail: recruiter.email,
        amount: 1,
        reason,
        idempotencyKey,
        interviewId,
      });

      if (tx.success) {
        fallback.refundInterviewCreditAtomic(interviewId, reason, customKey);
        return {
          success: true,
          refunded: true,
          remainingCredits: tx.new_balance,
        };
      }

      // Roll back credit_deducted flag if ledger refund failed
      await client
        .from('interviews')
        .update({ credit_deducted: true })
        .eq('interview_id', interviewId);
      return { success: false, error: tx.error };
    } catch (err: any) {
      console.error('Exception in refundInterviewCreditAtomic:', err);
      if (isOfflineTestTransportError(err)) {
        return fallback.refundInterviewCreditAtomic(interviewId, reason, customKey);
      }
      assertDatabaseConfigured('refundInterviewCreditAtomic');
      return { success: false, error: err?.message || 'Failed to refund interview credit' };
    } finally {
      inFlightCreditOps.delete(lockKey);
    }
  },

  async getCreditTransactions(identifier: string): Promise<CreditTransaction[]> {
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('getCreditTransactions');
      return fallback.getCreditTransactions(identifier);
    }
    try {
      const clean = identifier.trim();
      const isEmail = clean.includes('@');
      const user = await this.findExistingUserReadOnly({
        id: !isEmail ? clean : undefined,
        email: isEmail ? clean : undefined,
      });
      if (!user?.id) {
        return fallback.getCreditTransactions(identifier);
      }
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('credit_transactions')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: true });

      if (error || !data) {
        assertDatabaseConfigured('getCreditTransactions');
        return fallback.getCreditTransactions(identifier);
      }

      let running = 0;
      const transactions = data.map((t: any) => {
        running += Number(t.amount || 0);
        return {
          id: t.id,
          user_id: t.user_id,
          interview_id: t.interview_id,
          amount: Number(t.amount || 0),
          reason: t.reason,
          idempotency_key: t.idempotency_key,
          created_at: t.created_at,
          balance_after: running,
        } as CreditTransaction;
      });

      return transactions.reverse();
    } catch (err: any) {
      console.error('Exception in getCreditTransactions:', err);
      assertDatabaseConfigured('getCreditTransactions');
      return fallback.getCreditTransactions(identifier);
    }
  },

  async updateRecruiterDecision(
    resultId: string,
    recruiterEmail: string,
    decision: CandidateDecision,
    notes?: string
  ): Promise<{ success: boolean; error?: string }> {
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('updateRecruiterDecision');
      return fallback.updateRecruiterDecision(resultId, recruiterEmail, decision, notes);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const now = new Date().toISOString();
      const cleanRecruiter = recruiterEmail.toLowerCase();
      const payload: Record<string, any> = {
        decision,
        recruiter_notes: notes ?? null,
        decided_by: cleanRecruiter,
        decided_at: now,
      };

      let { error } = await client
        .from('interview_results')
        .update(payload)
        .eq('id', resultId);

      if (error && isMissingColumnError(error)) {
        const { data: existingRow } = await client
          .from('interview_results')
          .select('scores')
          .eq('id', resultId)
          .maybeSingle();

        const currentScores =
          existingRow?.scores && typeof existingRow.scores === 'object'
            ? { ...existingRow.scores }
            : {};
        currentScores._recruiter_notes = notes ?? null;
        currentScores._decided_by = cleanRecruiter;
        currentScores._decided_at = now;

        const retry = await client
          .from('interview_results')
          .update({ decision, scores: currentScores })
          .eq('id', resultId);
        error = retry.error;
      }

      if (error) {
        if (isOfflineTestTransportError(error)) {
          return fallback.updateRecruiterDecision(resultId, recruiterEmail, decision, notes);
        }
        console.error('Supabase updateRecruiterDecision error:', error.message);
        return { success: false, error: error.message || 'Failed to update hiring decision' };
      }

      fallback.updateRecruiterDecision(resultId, recruiterEmail, decision, notes);
      return { success: true };
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.updateRecruiterDecision(resultId, recruiterEmail, decision, notes);
      }
      console.error('Exception in updateRecruiterDecision:', err);
      return { success: false, error: err?.message || 'Failed to update hiring decision' };
    }
  },

  async updateInterviewStatus(
    interviewId: string,
    status: InterviewStatus,
    vapiCallId?: string
  ): Promise<boolean> {
    if (!isSupabaseConfigured()) {
      assertDatabaseConfigured('updateInterviewStatus');
      return fallback.updateInterviewStatus(interviewId, status, vapiCallId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const payload: Record<string, any> = { status };
      if (vapiCallId) payload.vapi_call_id = vapiCallId;

      const { error } = await client
        .from('interviews')
        .update(payload)
        .eq('interview_id', interviewId);

      if (error) {
        console.warn('Notice updating interview status in Supabase:', error.message);
        assertDatabaseConfigured('updateInterviewStatus');
        return fallback.updateInterviewStatus(interviewId, status, vapiCallId);
      }
      return true;
    } catch (err) {
      console.error('Exception updating interview status:', err);
      assertDatabaseConfigured('updateInterviewStatus');
      return fallback.updateInterviewStatus(interviewId, status, vapiCallId);
    }
  },

  async reconcileCallEndOfReport(params: {
    interviewId: string;
    vapiCallId: string;
    endedReason?: string;
    durationSeconds?: number;
    recordingUrl?: string;
    summary?: string;
    transcript?: string;
    cost?: number;
    metadata?: Record<string, any>;
  }): Promise<{ reconciled: boolean; alreadySubmitted: boolean }> {
    const {
      interviewId,
      vapiCallId,
      endedReason,
      durationSeconds,
      recordingUrl,
      summary,
      transcript = '',
      cost,
      metadata,
    } = params;

    // 1. Record call log (always update lifecycle)
    await this.recordVapiCallEvent({
      interview_id: interviewId,
      vapi_call_id: vapiCallId,
      status: 'ended',
      ended_reason: endedReason,
      duration_seconds: durationSeconds,
      recording_url: recordingUrl,
      summary,
      transcript,
      cost,
      metadata,
    });

    // 2. Mark interview completed (or failed if aborted without substance)
    const finalStatus: InterviewStatus = (transcript && transcript.length > 50) ? 'completed' : 'incomplete';
    await this.updateInterviewStatus(interviewId, finalStatus, vapiCallId);

    // 3. Check if manual submission already exists
    const existingResults = await this.getResultsByInterviewId(interviewId);
    if (existingResults && existingResults.length > 0) {
      // Rule 7: Do NOT overwrite manual submission and do NOT trigger evaluation twice
      return { reconciled: true, alreadySubmitted: true };
    }

    // 4. If no manual submission was made (e.g. candidate dropped/closed window),
    // save the reconciled transcript so it is not lost.
    if (transcript && transcript.trim().length > 0) {
      const interview = await this.getInterviewById(interviewId);
      const fallbackEmail = interview?.userEmail || 'candidate@unknown.local';

      await this.submitInterviewResult({
        interview_id: interviewId,
        fullname: 'Candidate (Disconnected Session)',
        email: fallbackEmail,
        conversation_transcript: transcript.trim(),
        scores: {
          overall: 0,
          technical: 0,
          communication: 0,
          problem_solving: 0,
          experience: 0,
        },
        recommendations: summary
          ? `[VAPI Call Summary]\n${summary}\n\nNotice: Candidate disconnected prior to manual submission. Transcript captured automatically via VAPI webhook.`
          : 'Candidate disconnected prior to manual submission. Transcript captured automatically via VAPI webhook.',
        decision: 're-evaluate',
      });
    }

    return { reconciled: true, alreadySubmitted: false };
  },

  async validateInterviewForCall(interviewId: string): Promise<{
    valid: boolean;
    error?: string;
    statusCode?: number;
    interview?: Interview;
  }> {
    if (!interviewId) {
      return { valid: false, error: 'Interview ID is required.', statusCode: 400 };
    }

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(interviewId.trim())) {
      return { valid: false, error: 'Invalid interview ID format.', statusCode: 400 };
    }

    const interview = await this.getInterviewById(interviewId.trim());
    if (!interview) {
      return { valid: false, error: 'Interview not found or expired.', statusCode: 404 };
    }

    if (interview.interview_id === PRACTICE_INTERVIEW_ID || interview.userEmail?.toLowerCase() === PRACTICE_OWNER_EMAIL) {
      return { valid: true, interview };
    }

    // Check expiry
    if (interview.link_expiry && new Date(interview.link_expiry).getTime() < Date.now()) {
      return { valid: false, error: 'This interview link has expired.', statusCode: 410 };
    }

    // Check recruiter credit balance read-only when credit has not yet been deducted upfront
    if (!interview.credit_deducted) {
      const recruiter = await this.findExistingUserReadOnly({ email: interview.userEmail });
      if (!recruiter || recruiter.credits < 1) {
        return {
          valid: false,
          error: 'Recruiter has insufficient credits to conduct this voice interview.',
          statusCode: 402,
        };
      }
    }

    return { valid: true, interview };
  },

  async updateInterviewStage(interviewId: string, stage: UnifiedInterviewStage): Promise<boolean> {
    fallback.updateInterviewStage(interviewId, stage);
    if (!isSupabaseConfigured()) return true;
    try {
      const client = getPrivilegedClient('dbService');
      const { error } = await client
        .from('interviews')
        .update({ interview_stage: stage })
        .eq('interview_id', interviewId);
      if (error) {
        console.error('[CodingDB] Failed to update interviews.interview_stage:', {
          interviewId,
          stage,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) return true;
        return false;
      }
      return true;
    } catch (err: any) {
      console.error('[CodingDB] Exception updating interviews.interview_stage:', err?.message || err);
      if (isOfflineTestTransportError(err)) return true;
      return false;
    }
  },

  async createOrUpdateCodingRound(round: Partial<CodingRound> & { interview_id: string }): Promise<CodingRound> {
    const nowIso = new Date().toISOString();
    const normalized: CodingRound = {
      id: round.id || uuidv4(),
      interview_id: round.interview_id,
      candidate_id: round.candidate_id || null,
      candidate_email: round.candidate_email ? round.candidate_email.toLowerCase() : null,
      status: round.status || 'pending',
      difficulty: round.difficulty || 'Medium',
      languages: round.languages && round.languages.length > 0 ? round.languages : ['python', 'java', 'cpp'],
      topics: round.topics && round.topics.length > 0 ? round.topics : ['Arrays', 'Strings'],
      duration: Number(round.duration) > 0 ? Number(round.duration) : 30,
      trigger_mode: round.trigger_mode || 'after_technical',
      trigger_after_questions: Number(round.trigger_after_questions) > 0 ? Number(round.trigger_after_questions) : 3,
      evaluation_criteria: round.evaluation_criteria || {
        correctnessWeight: 50,
        efficiencyWeight: 20,
        codeQualityWeight: 15,
        edgeCaseWeight: 15,
        showFeedbackToCandidate: true,
      },
      final_weights: round.final_weights,
      started_at: round.started_at || null,
      expires_at: round.expires_at || null,
      completed_at: round.completed_at || null,
      created_at: round.created_at || nowIso,
      updated_at: nowIso,
    };

    const fb = fallback.createOrUpdateCodingRound(normalized);
    if (!isSupabaseConfigured()) return fb;

    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_rounds')
        .upsert(
          {
            id: fb.id,
            interview_id: fb.interview_id,
            candidate_id: fb.candidate_id,
            candidate_email: fb.candidate_email,
            status: fb.status,
            difficulty: fb.difficulty,
            languages: fb.languages,
            topics: fb.topics,
            duration: fb.duration,
            trigger_mode: fb.trigger_mode,
            trigger_after_questions: fb.trigger_after_questions,
            evaluation_criteria: fb.evaluation_criteria,
            final_weights: fb.final_weights,
            started_at: fb.started_at,
            expires_at: fb.expires_at,
            completed_at: fb.completed_at,
          },
          { onConflict: 'interview_id' }
        )
        .select()
        .maybeSingle();

      if (error || !data) {
        console.error('[CodingDB] coding_rounds upsert error:', {
          interviewId: fb.interview_id,
          code: error?.code,
          message: error?.message || 'No row returned from coding_rounds upsert',
        });
        if (isOfflineTestTransportError(error)) return fb;
        throw new Error(`Failed to persist coding_rounds record: ${error?.message || 'Unknown error'}`);
      }
      fallback.createOrUpdateCodingRound(data as CodingRound);
      return data as CodingRound;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) return fb;
      throw err;
    }
  },

  async getCodingRoundByInterviewId(interviewId: string): Promise<CodingRound | null> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingRoundByInterviewId(interviewId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_rounds')
        .select('*')
        .eq('interview_id', interviewId)
        .maybeSingle();

      if (error) {
        console.warn('[CodingDB] getCodingRoundByInterviewId query error:', {
          interviewId,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) {
          return fallback.getCodingRoundByInterviewId(interviewId);
        }
        return null;
      }
      if (!data) {
        return process.env.VITEST ? fallback.getCodingRoundByInterviewId(interviewId) : null;
      }
      return data as CodingRound;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingRoundByInterviewId(interviewId);
      }
      return null;
    }
  },

  async updateCodingRoundStatus(
    roundId: string,
    status: CodingRoundStatus,
    patch?: Partial<CodingRound>
  ): Promise<CodingRound | null> {
    const safePatch: Partial<CodingRound> = { ...(patch || {}) };
    if (safePatch.candidate_id) {
      const existingCandidate = await this.findExistingUserReadOnly({ id: safePatch.candidate_id });
      if (!existingCandidate) {
        safePatch.candidate_id = null;
      }
    }
    const updatedFb = fallback.updateCodingRound(roundId, { status, ...safePatch });
    if (!isSupabaseConfigured()) return updatedFb;
    try {
      const client = getPrivilegedClient('updateCodingRoundStatus');
      const payload: Record<string, any> = { status, ...safePatch };
      const { data, error } = await client
        .from('coding_rounds')
        .update(payload)
        .eq('id', roundId)
        .select()
        .maybeSingle();
      if (error) {
        console.error('[CodingDB] updateCodingRoundStatus error:', {
          roundId,
          status,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) return updatedFb;
        throw new Error(`Failed to update coding_rounds status: ${error.message}`);
      }
      if (!data) return updatedFb;
      fallback.updateCodingRound(roundId, data as CodingRound);
      return data as CodingRound;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) return updatedFb;
      throw err;
    }
  },

  async saveCodingQuestions(questions: CodingQuestion[]): Promise<CodingQuestion[]> {
    const fbSaved = fallback.saveCodingQuestions(questions);
    if (!isSupabaseConfigured() || fbSaved.length === 0) return fbSaved;

    try {
      const client = getPrivilegedClient('saveCodingQuestions');
      const roundId = fbSaved[0]?.coding_round_id;

      // Protect any question that already has candidate submissions / evaluations
      const existingSubs = roundId ? await this.getCodingSubmissionsByRoundId(roundId) : [];
      const submittedQuestionIds = new Set(existingSubs.map((s) => s.question_id));

      const replaceableQuestions = fbSaved.filter((q) => !submittedQuestionIds.has(q.id));
      const incomingIds = new Set(fbSaved.map((q) => q.id));

      if (roundId) {
        const existingDbQuestions = await this.getCodingQuestionsByRoundId(roundId);
        const staleUnsubmittedIds = existingDbQuestions
          .filter((q) => !submittedQuestionIds.has(q.id) && !incomingIds.has(q.id))
          .map((q) => q.id);

        if (staleUnsubmittedIds.length > 0) {
          await client
            .from('coding_questions')
            .delete()
            .in('id', staleUnsubmittedIds);
        }
      }

      if (replaceableQuestions.length === 0) {
        return roundId ? await this.getCodingQuestionsByRoundId(roundId) : fbSaved;
      }

      const rows = replaceableQuestions.map((q) => ({
        id: q.id,
        coding_round_id: q.coding_round_id,
        interview_id: q.interview_id,
        order_index: q.order_index,
        title: q.title,
        description: q.description,
        difficulty: q.difficulty,
        topic: q.topic,
        input_format: q.input_format,
        output_format: q.output_format,
        constraints: q.constraints,
        sample_cases: q.sample_cases,
        hidden_test_cases: q.hidden_test_cases,
        starter_code: q.starter_code,
        expected_behavior: q.expected_behavior,
        time_limit_seconds: q.time_limit_seconds,
        memory_limit_mb: q.memory_limit_mb,
      }));

      const { data, error } = await client
        .from('coding_questions')
        .upsert(rows, { onConflict: 'id' })
        .select();

      if (error || !data) {
        console.error('[CodingDB] coding_questions upsert error:', {
          code: error?.code,
          message: error?.message || 'No rows returned from coding_questions upsert',
        });
        if (isOfflineTestTransportError(error)) return fbSaved;
        throw new Error(`Failed to persist coding_questions: ${error?.message || 'Unknown error'}`);
      }
      return roundId ? await this.getCodingQuestionsByRoundId(roundId) : (data as CodingQuestion[]);
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) return fbSaved;
      throw err;
    }
  },

  async getCodingQuestionsByRoundId(roundId: string): Promise<CodingQuestion[]> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingQuestionsByRoundId(roundId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_questions')
        .select('*')
        .eq('coding_round_id', roundId)
        .order('order_index', { ascending: true });

      if (error) {
        console.warn('[CodingDB] getCodingQuestionsByRoundId error:', {
          roundId,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) {
          return fallback.getCodingQuestionsByRoundId(roundId);
        }
        return [];
      }
      if (!data || data.length === 0) {
        return process.env.VITEST ? fallback.getCodingQuestionsByRoundId(roundId) : [];
      }
      return data as CodingQuestion[];
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingQuestionsByRoundId(roundId);
      }
      return [];
    }
  },

  async getCodingQuestionsByInterviewId(interviewId: string): Promise<CodingQuestion[]> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingQuestionsByInterviewId(interviewId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_questions')
        .select('*')
        .eq('interview_id', interviewId)
        .order('order_index', { ascending: true });

      if (error) {
        console.warn('[CodingDB] getCodingQuestionsByInterviewId error:', {
          interviewId,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) {
          return fallback.getCodingQuestionsByInterviewId(interviewId);
        }
        return [];
      }
      if (!data || data.length === 0) {
        return process.env.VITEST ? fallback.getCodingQuestionsByInterviewId(interviewId) : [];
      }
      return data as CodingQuestion[];
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingQuestionsByInterviewId(interviewId);
      }
      return [];
    }
  },

  async getCodingQuestionById(questionId: string): Promise<CodingQuestion | null> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingQuestionById(questionId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_questions')
        .select('*')
        .eq('id', questionId)
        .maybeSingle();

      if (error || !data) {
        if (error && !isOfflineTestTransportError(error)) {
          console.warn('[CodingDB] getCodingQuestionById error:', { questionId, message: error.message });
          return null;
        }
        return fallback.getCodingQuestionById(questionId);
      }
      return data as CodingQuestion;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingQuestionById(questionId);
      }
      return null;
    }
  },

  claimCodingSubmissionSlot(roundId: string, questionId: string): boolean {
    const slotKey = `${roundId}:${questionId}`;
    if (inFlightSubmissionSlots.has(slotKey)) {
      return false;
    }
    inFlightSubmissionSlots.add(slotKey);
    return true;
  },

  releaseCodingSubmissionSlot(roundId: string, questionId: string): void {
    inFlightSubmissionSlots.delete(`${roundId}:${questionId}`);
  },

  async saveCodingSubmission(submission: CodingSubmission): Promise<CodingSubmission> {
    let safeCandidateId: string | null = submission.candidate_id || null;
    if (safeCandidateId) {
      const existingCandidate = await dbService.findExistingUserReadOnly({ id: safeCandidateId });
      if (!existingCandidate) {
        safeCandidateId = null;
      }
    }

    const fbSaved = fallback.saveCodingSubmission({
      ...submission,
      candidate_id: safeCandidateId || undefined,
    });
    if (!isSupabaseConfigured()) return fbSaved;

    try {
      const client = getPrivilegedClient('saveCodingSubmission');
      const { data, error } = await client
        .from('coding_submissions')
        .insert({
          id: fbSaved.id,
          coding_round_id: fbSaved.coding_round_id,
          question_id: fbSaved.question_id,
          interview_id: fbSaved.interview_id,
          candidate_id: safeCandidateId,
          candidate_email: fbSaved.candidate_email ? fbSaved.candidate_email.toLowerCase() : null,
          language: fbSaved.language,
          source_code: fbSaved.source_code,
          execution_status: fbSaved.execution_status,
          passed_test_cases: fbSaved.passed_test_cases,
          total_test_cases: fbSaved.total_test_cases,
          test_case_results: fbSaved.test_case_results || [],
          execution_time: fbSaved.execution_time,
          memory_used: fbSaved.memory_used,
          compile_output: fbSaved.compile_output || null,
          stderr: fbSaved.stderr || null,
          submitted_at: fbSaved.submitted_at,
        })
        .select()
        .single();

      if (error || !data) {
        console.error('[CodingDB] coding_submissions insert error:', {
          code: error?.code,
          message: error?.message || 'No row returned from coding_submissions insert',
        });
        if (isOfflineTestTransportError(error)) return fbSaved;
        throw new Error(`Failed to persist coding_submissions: ${error?.message || 'Unknown error'}`);
      }
      return data as CodingSubmission;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) return fbSaved;
      throw err;
    }
  },

  async getCodingSubmissionsByRoundId(roundId: string): Promise<CodingSubmission[]> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingSubmissionsByRoundId(roundId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_submissions')
        .select('*')
        .eq('coding_round_id', roundId)
        .order('submitted_at', { ascending: false });

      if (error || !data || data.length === 0) {
        if (error && !isOfflineTestTransportError(error)) {
          console.warn('[CodingDB] getCodingSubmissionsByRoundId error:', { roundId, message: error.message });
          return [];
        }
        return process.env.VITEST ? fallback.getCodingSubmissionsByRoundId(roundId) : [];
      }
      return data as CodingSubmission[];
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingSubmissionsByRoundId(roundId);
      }
      return [];
    }
  },

  async getCodingSubmissionsByInterviewId(interviewId: string): Promise<CodingSubmission[]> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingSubmissionsByInterviewId(interviewId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_submissions')
        .select('*')
        .eq('interview_id', interviewId)
        .order('submitted_at', { ascending: false });

      if (error || !data || data.length === 0) {
        if (error && !isOfflineTestTransportError(error)) {
          console.warn('[CodingDB] getCodingSubmissionsByInterviewId error:', { interviewId, message: error.message });
          return [];
        }
        return process.env.VITEST ? fallback.getCodingSubmissionsByInterviewId(interviewId) : [];
      }
      return data as CodingSubmission[];
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingSubmissionsByInterviewId(interviewId);
      }
      return [];
    }
  },

  async saveCodingEvaluation(evaluation: CodingEvaluation): Promise<CodingEvaluation> {
    const fbSaved = fallback.saveCodingEvaluation(evaluation);
    if (!isSupabaseConfigured()) return fbSaved;

    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_evaluations')
        .upsert(
          {
            id: fbSaved.id,
            submission_id: fbSaved.submission_id,
            coding_round_id: fbSaved.coding_round_id,
            question_id: fbSaved.question_id || null,
            score: fbSaved.score,
            measured_correctness_score: fbSaved.measured_correctness_score,
            ai_quality_score: fbSaved.ai_quality_score,
            correctness_feedback: fbSaved.correctness_feedback,
            algorithm_identified: fbSaved.algorithm_identified,
            time_complexity: fbSaved.time_complexity,
            space_complexity: fbSaved.space_complexity,
            complexity_analysis: fbSaved.complexity_analysis,
            code_quality_feedback: fbSaved.code_quality_feedback,
            strengths: fbSaved.strengths,
            weaknesses: fbSaved.weaknesses,
            improvement_suggestions: fbSaved.improvement_suggestions,
            follow_up_questions: fbSaved.follow_up_questions,
            code_explanation: fbSaved.code_explanation,
          },
          { onConflict: 'submission_id' }
        )
        .select()
        .single();

      if (error || !data) {
        console.error('[CodingDB] coding_evaluations upsert error:', {
          code: error?.code,
          message: error?.message || 'No row returned from coding_evaluations upsert',
        });
        if (isOfflineTestTransportError(error)) return fbSaved;
        throw new Error(`Failed to persist coding_evaluations: ${error?.message || 'Unknown error'}`);
      }
      return data as CodingEvaluation;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) return fbSaved;
      throw err;
    }
  },

  async getCodingEvaluationsByRoundId(roundId: string): Promise<CodingEvaluation[]> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingEvaluationsByRoundId(roundId);
    }
    try {
      const client = getPrivilegedClient('dbService');
      const { data, error } = await client
        .from('coding_evaluations')
        .select('*')
        .eq('coding_round_id', roundId)
        .order('created_at', { ascending: false });

      if (error || !data || data.length === 0) {
        if (error && !isOfflineTestTransportError(error)) {
          console.warn('[CodingDB] getCodingEvaluationsByRoundId error:', { roundId, message: error.message });
          return [];
        }
        return process.env.VITEST ? fallback.getCodingEvaluationsByRoundId(roundId) : [];
      }
      return data as CodingEvaluation[];
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingEvaluationsByRoundId(roundId);
      }
      return [];
    }
  },

  async createOrGetCodingSession(params: {
    interview_id: string;
    coding_round_id: string;
    candidate_email: string;
    candidate_name?: string | null;
    session_token_hash?: string | null;
    token_expires_at?: string | null;
  }): Promise<CodingSession> {
    const cleanEmail = params.candidate_email.trim().toLowerCase();
    const existingFb = fallback.getCodingSessionByInterview(params.interview_id, cleanEmail);
    const id = existingFb?.id || uuidv4();
    const coding_url = `/candidate/coding/${id}`;

    const fbSession = fallback.createOrGetCodingSession({
      id,
      interview_id: params.interview_id,
      coding_round_id: params.coding_round_id,
      candidate_email: cleanEmail,
      candidate_name: params.candidate_name,
      coding_url,
      session_token_hash: params.session_token_hash ?? existingFb?.session_token_hash ?? null,
      token_expires_at: params.token_expires_at ?? existingFb?.token_expires_at ?? null,
    });

    if (!isSupabaseConfigured()) return fbSession;

    try {
      const client = getPrivilegedClient('createOrGetCodingSession');
      const { data: existingDb, error: lookupErr } = await client
        .from('coding_sessions')
        .select('*')
        .eq('interview_id', params.interview_id)
        .eq('candidate_email', cleanEmail)
        .maybeSingle();

      if (lookupErr) {
        console.error('[CodingDB] coding_sessions lookup error:', {
          interviewId: params.interview_id,
          code: lookupErr.code,
          message: lookupErr.message,
        });
        if (isOfflineTestTransportError(lookupErr)) return fbSession;
        throw new Error(`Failed to query coding_sessions: ${lookupErr.message}`);
      }

      if (existingDb) {
        fallback.updateCodingSession(existingDb.id, existingDb as CodingSession);
        return existingDb as CodingSession;
      }

      const { data, error } = await client
        .from('coding_sessions')
        .insert({
          id: fbSession.id,
          interview_id: fbSession.interview_id,
          coding_round_id: fbSession.coding_round_id,
          candidate_email: fbSession.candidate_email,
          candidate_name: fbSession.candidate_name,
          status: fbSession.status,
          coding_url: `/candidate/coding/${fbSession.id}`,
          session_token_hash: params.session_token_hash ?? null,
          token_expires_at: params.token_expires_at ?? null,
        })
        .select()
        .single();

      if (error) {
        if (error.code === '23505') {
          const { data: raceRow } = await client
            .from('coding_sessions')
            .select('*')
            .eq('interview_id', params.interview_id)
            .eq('candidate_email', cleanEmail)
            .maybeSingle();
          if (raceRow) {
            fallback.updateCodingSession(raceRow.id, raceRow as CodingSession);
            return raceRow as CodingSession;
          }
        }
        console.error('[CodingDB] coding_sessions insert error:', {
          interviewId: params.interview_id,
          codingRoundId: params.coding_round_id,
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
        if (isOfflineTestTransportError(error)) return fbSession;
        throw new Error(`Failed to insert coding_sessions record: ${error.message}`);
      }

      if (!data) {
        throw new Error('Failed to insert coding_sessions record: no row returned.');
      }

      fallback.updateCodingSession(data.id, data as CodingSession);
      return data as CodingSession;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) return fbSession;
      throw err;
    }
  },

  async issueCodingSessionWithToken(params: {
    interview_id: string;
    coding_round_id: string;
    candidate_email: string;
    candidate_name?: string | null;
    token_expires_at?: string | null;
  }): Promise<{ session: CodingSession; rawToken: string }> {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
    const tokenExpiresAt =
      params.token_expires_at || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const session = await this.createOrGetCodingSession({
      interview_id: params.interview_id,
      coding_round_id: params.coding_round_id,
      candidate_email: params.candidate_email,
      candidate_name: params.candidate_name,
      session_token_hash: tokenHash,
      token_expires_at: tokenExpiresAt,
    });

    if (session.status === 'submitted' || session.status === 'expired') {
      throw new Error(`Coding session ${session.id} is already ${session.status} and cannot issue a new token.`);
    }

    // Rotate and persist the SHA-256 hash even if the coding_sessions row already existed
    const cleanCodingUrl = `/candidate/coding/${session.id}`;
    const updated =
      (await this.updateCodingSession(session.id, {
        coding_round_id: params.coding_round_id,
        coding_url: cleanCodingUrl,
        session_token_hash: tokenHash,
        token_expires_at: tokenExpiresAt,
      })) || {
        ...session,
        coding_url: cleanCodingUrl,
        session_token_hash: tokenHash,
        token_expires_at: tokenExpiresAt,
      };

    return { session: updated, rawToken };
  },

  async revokeCodingSessionToken(sessionId: string): Promise<void> {
    await this.updateCodingSession(sessionId, {
      session_token_hash: null,
      token_expires_at: new Date().toISOString(),
    });
  },

  async getCodingSessionByTokenHash(tokenHash: string): Promise<CodingSession | null> {
    const cleanHash = tokenHash.trim().toLowerCase();
    if (!cleanHash) return null;
    if (!isSupabaseConfigured()) {
      return fallback.getCodingSessionByTokenHash(cleanHash);
    }
    try {
      const client = getPrivilegedClient('getCodingSessionByTokenHash');
      const { data, error } = await client
        .from('coding_sessions')
        .select('*')
        .eq('session_token_hash', cleanHash)
        .maybeSingle();

      if (error) {
        if (isOfflineTestTransportError(error)) {
          return fallback.getCodingSessionByTokenHash(cleanHash);
        }
        return null;
      }
      if (!data) {
        return process.env.VITEST ? fallback.getCodingSessionByTokenHash(cleanHash) : null;
      }
      return data as CodingSession;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingSessionByTokenHash(cleanHash);
      }
      return null;
    }
  },

  async getCodingSessionById(sessionId: string): Promise<CodingSession | null> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingSessionById(sessionId);
    }
    try {
      const client = getPrivilegedClient('getCodingSessionById');
      const { data, error } = await client
        .from('coding_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();

      if (error) {
        console.warn('[CodingDB] getCodingSessionById error:', {
          sessionId,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) {
          return fallback.getCodingSessionById(sessionId);
        }
        return null;
      }
      if (!data) {
        return process.env.VITEST ? fallback.getCodingSessionById(sessionId) : null;
      }
      return data as CodingSession;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingSessionById(sessionId);
      }
      return null;
    }
  },

  async getCodingSessionByInterview(interviewId: string, candidateEmail?: string): Promise<CodingSession | null> {
    if (!isSupabaseConfigured()) {
      return fallback.getCodingSessionByInterview(interviewId, candidateEmail);
    }
    try {
      const client = getPrivilegedClient('getCodingSessionByInterview');
      let query = client.from('coding_sessions').select('*').eq('interview_id', interviewId);
      if (candidateEmail) {
        query = query.eq('candidate_email', candidateEmail.trim().toLowerCase());
      }
      const { data, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (error) {
        console.warn('[CodingDB] getCodingSessionByInterview error:', {
          interviewId,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) {
          return fallback.getCodingSessionByInterview(interviewId, candidateEmail);
        }
        return null;
      }
      if (!data) {
        return process.env.VITEST
          ? fallback.getCodingSessionByInterview(interviewId, candidateEmail)
          : null;
      }
      return data as CodingSession;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) {
        return fallback.getCodingSessionByInterview(interviewId, candidateEmail);
      }
      return null;
    }
  },

  async updateCodingSession(sessionId: string, patch: Partial<CodingSession>): Promise<CodingSession | null> {
    const sanitizedPatch: Partial<CodingSession> = { ...patch };
    if (typeof sanitizedPatch.coding_url === 'string' && sanitizedPatch.coding_url.includes('?')) {
      sanitizedPatch.coding_url = sanitizedPatch.coding_url.split('?')[0];
    }

    const fbUpdated = fallback.updateCodingSession(sessionId, sanitizedPatch);
    if (!isSupabaseConfigured()) return fbUpdated;
    try {
      const client = getPrivilegedClient('updateCodingSession');
      const { data, error } = await client
        .from('coding_sessions')
        .update(sanitizedPatch)
        .eq('id', sessionId)
        .select()
        .maybeSingle();
      if (error) {
        console.error('[CodingDB] updateCodingSession error:', {
          sessionId,
          code: error.code,
          message: error.message,
        });
        if (isOfflineTestTransportError(error)) return fbUpdated;
        throw new Error(`Failed to update coding_sessions: ${error.message}`);
      }
      if (!data) return fbUpdated;
      fallback.updateCodingSession(sessionId, data as CodingSession);
      return data as CodingSession;
    } catch (err: any) {
      if (isOfflineTestTransportError(err)) return fbUpdated;
      throw err;
    }
  },
};
