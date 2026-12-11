'use client';

import type { InterviewResult } from '../types/database';
import { getClientAuthHeaders } from './authClient';

type ResultsResponse = { ok: boolean; data: { results?: InterviewResult[]; error?: string } };
const pendingResults = new Map<string, Promise<ResultsResponse>>();

export async function fetchCandidateResults(email: string, authHeaders?: Record<string, string>): Promise<ResultsResponse> {
  const headers = authHeaders ?? await getClientAuthHeaders();
  const normalizedEmail = email.trim().toLowerCase();
  const token = headers.Authorization;
  const key = token ? `${normalizedEmail}\n${token}` : null;
  const pending = key && pendingResults.get(key);
  if (pending) return pending;

  const request = fetch(`/api/candidate/results?email=${encodeURIComponent(normalizedEmail)}`, {
    headers, cache: 'no-store',
  }).then(async (response) => ({
    ok: response.ok,
    data: response.ok ? await response.json() : await response.json().catch(() => ({})),
  })).finally(() => {
    if (key) pendingResults.delete(key);
  });
  if (key) pendingResults.set(key, request);
  return request;
}
