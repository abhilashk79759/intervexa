'use client';

import { supabase, isSupabaseConfigured } from './supabaseClient';
import { CandidateDecision } from '../types/database';

export function buildDecisionRequestPayload(params: {
  resultId: string;
  decision: CandidateDecision;
  notes: string;
  authenticatedEmail?: string | null;
}): {
  resultId: string;
  decision: CandidateDecision;
  notes: string;
  recruiterEmail?: string;
} {
  const cleanEmail = (params.authenticatedEmail || '').trim().toLowerCase();
  const payload: {
    resultId: string;
    decision: CandidateDecision;
    notes: string;
    recruiterEmail?: string;
  } = {
    resultId: params.resultId,
    decision: params.decision,
    notes: params.notes,
  };
  if (cleanEmail) {
    payload.recruiterEmail = cleanEmail;
  }
  return payload;
}

/**
 * Retrieves an Authorization Bearer header from the active Supabase browser session.
 * Never throws; returns an empty header object when unauthenticated or offline.
 */
export async function getClientAuthHeaders(extraHeaders?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) };
  if (!isSupabaseConfigured() || !supabase) {
    return headers;
  }
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Session lookup failure falls back cleanly to cookie-based auth if present
  }
  return headers;
}
