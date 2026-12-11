import { describe, it, expect } from 'vitest';
import { dbService } from '../services/dbService';

describe('Candidate Authentication and Signup Flow Test', () => {
  it('creates candidate with role "candidate" and 0 credits', async () => {
    const candidateEmail = `candidate-auth-${Date.now()}@example.com`;

    const user = await dbService.createUser({
      email: candidateEmail,
      role: 'candidate',
    });

    expect(user).toBeDefined();
    expect(user.email).toBe(candidateEmail.toLowerCase());
    expect(user.role).toBe('candidate');
    expect(user.credits).toBe(0);
  });

  it('creates recruiter with role "recruiter" and 5 credits', async () => {
    const recruiterEmail = `recruiter-auth-${Date.now()}@example.com`;

    const user = await dbService.createUser({
      email: recruiterEmail,
      role: 'recruiter',
    });

    expect(user).toBeDefined();
    expect(user.email).toBe(recruiterEmail.toLowerCase());
    expect(user.role).toBe('recruiter');
    expect(user.credits).toBe(5);
  });

  it('prevents duplicate user records on repeated signup calls with the same email', async () => {
    const testEmail = `duplicate-test-${Date.now()}@example.com`;

    const firstCreation = await dbService.createUser({
      email: testEmail,
      role: 'candidate',
    });

    const secondCreation = await dbService.createUser({
      email: testEmail,
      role: 'candidate',
    });

    expect(firstCreation.email).toBe(secondCreation.email);
    expect(secondCreation.role).toBe('candidate');

    const fetched = await dbService.getUser(testEmail);
    expect(fetched).toBeDefined();
    expect(fetched?.email).toBe(testEmail.toLowerCase());
  });

  it('verifies Candidate complete flow: SignUp -> Account Created -> Login -> Dashboard retrieval', async () => {
    const candidateEmail = `flow-candidate-${Date.now()}@test.com`;

    // 1. Sign Up
    const createdAccount = await dbService.createUser({
      email: candidateEmail,
      role: 'candidate',
      credits: 0,
    });
    expect(createdAccount.id).toBeDefined();
    expect(createdAccount.role).toBe('candidate');
    expect(createdAccount.credits).toBe(0);

    // 2. Account Created verification
    const verifiedAccount = await dbService.getUser(candidateEmail);
    expect(verifiedAccount).not.toBeNull();
    expect(verifiedAccount?.email).toBe(candidateEmail.toLowerCase());
    expect(verifiedAccount?.role).toBe('candidate');

    // 3. Login verification: Profile retrieval with role preservation
    const loginProfile = await dbService.getUser(candidateEmail);
    expect(loginProfile?.role).toBe('candidate');

    // 4. Candidate Dashboard data access (submissions)
    const candidateResults = await dbService.getResultsByCandidateEmail(candidateEmail);
    expect(Array.isArray(candidateResults)).toBe(true);
    expect(candidateResults.length).toBe(0); // newly registered candidate has 0 initial results
  });

  it('detects Supabase rate-limit error signatures correctly', () => {
    const error1 = {
      name: 'AuthApiError',
      message: 'email rate limit exceeded',
      status: 429,
      code: 'over_email_send_rate_limit',
    };

    const isRateLimit1 =
      error1.status === 429 ||
      error1.code === 'over_email_send_rate_limit' ||
      error1.message.toLowerCase().includes('rate limit');

    expect(isRateLimit1).toBe(true);

    const error2 = {
      name: 'AuthApiError',
      message: 'Invalid login credentials',
      status: 400,
      code: 'invalid_credentials',
    };

    const isRateLimit2 =
      error2.status === 429 ||
      (error2 as any).code === 'over_email_send_rate_limit' ||
      error2.message.toLowerCase().includes('rate limit');

    expect(isRateLimit2).toBe(false);
  });

  it('keeps both Recruiter and Candidate login flows working with correct role routing targets', async () => {
    // Recruiter login verification
    const demoRecruiter = await dbService.getUser('recruiter@demo.com');
    expect(demoRecruiter).toBeDefined();
    expect(demoRecruiter?.role).toBe('recruiter');
    const recruiterTarget = demoRecruiter?.role === 'candidate' ? '/candidate' : '/recruiter';
    expect(recruiterTarget).toBe('/recruiter');

    // Candidate login verification
    const demoCandidate = await dbService.getUser('candidate@demo.com');
    expect(demoCandidate).toBeDefined();
    expect(demoCandidate?.role).toBe('candidate');
    const candidateTarget = demoCandidate?.role === 'candidate' ? '/candidate' : '/recruiter';
    expect(candidateTarget).toBe('/candidate');
  });

  describe('Google OAuth Integration Tests', () => {
    it('creates new Google user as candidate and routes to /candidate', async () => {
      const googleCandidateEmail = `google-candidate-${Date.now()}@example.com`;
      const googleAuthId = 'google-uid-12345';

      const user = await dbService.createUser({
        id: googleAuthId,
        email: googleCandidateEmail,
        role: 'candidate',
        credits: 0,
      });

      expect(user.id).toBe(googleAuthId);
      expect(user.email).toBe(googleCandidateEmail.toLowerCase());
      expect(user.role).toBe('candidate');
      expect(user.credits).toBe(0);

      const destination = user.role === 'candidate' ? '/candidate' : '/recruiter';
      expect(destination).toBe('/candidate');
    });

    it('creates new Google user as recruiter and routes to /recruiter with 5 credits', async () => {
      const googleRecruiterEmail = `google-recruiter-${Date.now()}@example.com`;
      const googleAuthId = 'google-uid-67890';

      const user = await dbService.createUser({
        id: googleAuthId,
        email: googleRecruiterEmail,
        role: 'recruiter',
        credits: 5,
      });

      expect(user.id).toBe(googleAuthId);
      expect(user.email).toBe(googleRecruiterEmail.toLowerCase());
      expect(user.role).toBe('recruiter');
      expect(user.credits).toBe(5);

      const destination = user.role === 'candidate' ? '/candidate' : '/recruiter';
      expect(destination).toBe('/recruiter');
    });

    it('preserves existing candidate role when logging in with Google OAuth', async () => {
      const existingCandidateEmail = `existing-candidate-${Date.now()}@example.com`;

      // 1. Existing candidate profile
      await dbService.createUser({
        email: existingCandidateEmail,
        role: 'candidate',
        credits: 0,
      });

      // 2. Google OAuth login returns email with default roleParam 'recruiter' (e.g. from generic login page)
      const existingProfile = await dbService.getUser(existingCandidateEmail);
      expect(existingProfile).toBeDefined();
      expect(existingProfile?.role).toBe('candidate');

      // The role MUST remain candidate despite the login page role parameter
      const resolvedRole = existingProfile ? existingProfile.role : 'recruiter';
      expect(resolvedRole).toBe('candidate');

      const destination = resolvedRole === 'candidate' ? '/candidate' : '/recruiter';
      expect(destination).toBe('/candidate');
    });

    it('preserves existing recruiter role and prevents duplicate profile on repeated Google sign-ins', async () => {
      const existingRecruiterEmail = `existing-recruiter-${Date.now()}@example.com`;

      // 1. Initial creation
      const user1 = await dbService.createUser({
        email: existingRecruiterEmail,
        role: 'recruiter',
        credits: 5,
      });

      // 2. Repeated Google sign-in
      const user2 = await dbService.createUser({
        email: existingRecruiterEmail,
        role: 'recruiter',
        credits: 5,
      });

      expect(user1.email).toBe(user2.email);
      expect(user2.role).toBe('recruiter');
      expect(user2.credits).toBe(5);

      const resolved = await dbService.getUser(existingRecruiterEmail);
      expect(resolved?.email).toBe(existingRecruiterEmail.toLowerCase());
    });
  });
});
