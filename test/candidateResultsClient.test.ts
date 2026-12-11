import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchCandidateResults } from '../services/candidateResultsClient';

vi.mock('../services/authClient', () => ({ getClientAuthHeaders: async () => ({}) }));

afterEach(() => vi.unstubAllGlobals());

describe('candidate results requests', () => {
  it('shares overlapping requests for the same authenticated candidate and fetches fresh results afterward', async () => {
    const fetchResults = vi.fn(async () => Response.json({ results: [] }));
    vi.stubGlobal('fetch', fetchResults);
    const headers = { Authorization: 'Bearer first-session' };

    const responses = await Promise.all([
      fetchCandidateResults('Candidate@example.com', headers),
      fetchCandidateResults('candidate@example.com', headers),
    ]);
    expect(responses).toEqual([{ ok: true, data: { results: [] } }, { ok: true, data: { results: [] } }]);
    expect(fetchResults).toHaveBeenCalledTimes(1);

    await fetchCandidateResults('candidate@example.com', headers);
    expect(fetchResults).toHaveBeenCalledTimes(2);
  });

  it('does not share a request across auth sessions or requested identities', async () => {
    const fetchResults = vi.fn(async () => Response.json({ results: [] }));
    vi.stubGlobal('fetch', fetchResults);

    await Promise.all([
      fetchCandidateResults('candidate@example.com', { Authorization: 'Bearer first-session' }),
      fetchCandidateResults('candidate@example.com', { Authorization: 'Bearer second-session' }),
      fetchCandidateResults('other@example.com', { Authorization: 'Bearer first-session' }),
    ]);
    expect(fetchResults).toHaveBeenCalledTimes(3);
  });
});
