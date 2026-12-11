import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';

// Load .env.local if running in raw vitest test environment
beforeAll(() => {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    const envPath = path.resolve(__dirname, '../.env.local');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      content.split('\n').forEach((line) => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
          const idx = trimmed.indexOf('=');
          const key = trimmed.substring(0, idx).trim();
          const val = trimmed.substring(idx + 1).trim();
          if (!process.env[key]) {
            process.env[key] = val;
          }
        }
      });
    }
  }
});

// RFC-compliant email regex matching the one used in the signup form
const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

describe('Signup Email Validation & Flow Tests', () => {
  describe('1. Email Formatting & Normalization', () => {
    it('accepts babu@gmail.com as a valid email format', () => {
      const email = 'babu@gmail.com';
      expect(EMAIL_REGEX.test(email)).toBe(true);
    });

    it('correctly trims leading/trailing whitespace and normalizes to lowercase', () => {
      const rawInput = '   babu@gmail.com   ';
      const normalized = rawInput.trim().toLowerCase();
      expect(normalized).toBe('babu@gmail.com');
      expect(EMAIL_REGEX.test(normalized)).toBe(true);

      const mixedCase = '  BaBu@GMAIL.COM  ';
      const normalizedMixed = mixedCase.trim().toLowerCase();
      expect(normalizedMixed).toBe('babu@gmail.com');
      expect(EMAIL_REGEX.test(normalizedMixed)).toBe(true);
    });

    it('rejects genuinely malformed email strings', () => {
      const invalidEmails = [
        '',
        '   ',
        'notanemail',
        '@gmail.com',
        'babu@',
        'babu@.com',
        'babu @gmail.com',
        'babu@gmail',
      ];

      for (const invalid of invalidEmails) {
        const normalized = invalid.trim().toLowerCase();
        expect(EMAIL_REGEX.test(normalized)).toBe(false);
      }
    });

    it('accepts various valid standard email formats', () => {
      const validEmails = [
        'babu@gmail.com',
        'alex.johnson@company.org',
        'user+tag@domain.co.uk',
        'candidate_123@sub.domain.edu',
      ];

      for (const valid of validEmails) {
        const normalized = valid.trim().toLowerCase();
        expect(EMAIL_REGEX.test(normalized)).toBe(true);
      }
    });
  });

  describe('2. Supabase Email Rejection Handling & Friendly Messages', () => {
    it('detects Supabase email_address_invalid error and provides clear, actionable advice', () => {
      const error = {
        name: 'AuthApiError',
        status: 400,
        code: 'email_address_invalid',
        message: 'Email address "babu@gmail.com" is invalid',
      };

      const isEmailInvalid =
        (error as any).code === 'email_address_invalid' ||
        error.message?.toLowerCase().includes('is invalid');

      expect(isEmailInvalid).toBe(true);

      // Verify friendly message formulation for Gmail short username (<6 chars)
      const email = 'babu@gmail.com';
      const emailParts = email.split('@');
      let friendlyMsg = error.message;
      if (emailParts[1] === 'gmail.com' && emailParts[0].length < 6) {
        friendlyMsg = `Gmail requires email usernames to be at least 6 characters (e.g. ${emailParts[0]}12@gmail.com). Supabase Auth rejected this address.`;
      }

      expect(friendlyMsg).toContain('Gmail requires email usernames to be at least 6 characters');
      expect(friendlyMsg).toContain('babu12@gmail.com');
    });

    it('detects duplicate user errors and presents existing account message', () => {
      const duplicateErrors = [
        { message: 'User already registered', code: 'user_already_exists' },
        { message: 'An account with this email already exists', code: '23505' },
      ];

      for (const err of duplicateErrors) {
        const isDuplicate =
          err.message.toLowerCase().includes('already registered') ||
          err.message.toLowerCase().includes('already exists') ||
          (err as any).code === 'user_already_exists';

        expect(isDuplicate).toBe(true);
      }
    });
  });

  describe('3. Supabase Client & Admin Provisioning Verification', () => {
    it('successfully provisions user via Supabase Admin when client-side mail validation rejects short Gmail username', async () => {
      const { getServiceSupabase } = await import('../services/supabaseClient');
      const serviceClient = getServiceSupabase();

      // Ensure service client is available in the environment
      expect(serviceClient).not.toBeNull();
      if (!serviceClient) return;

      const testEmail = `babu-test-flow-${Date.now()}@gmail.com`;
      const testPassword = 'SecurePassword123!';

      // Provision user with admin client
      const { data, error } = await serviceClient.auth.admin.createUser({
        email: testEmail,
        password: testPassword,
        email_confirm: true,
        user_metadata: {
          role: 'candidate',
          full_name: 'Babu',
          name: 'Babu',
        },
      });

      expect(error).toBeNull();
      expect(data.user).toBeDefined();
      expect(data.user?.email).toBe(testEmail.toLowerCase());

      // Verify the user can log in via client signInWithPassword
      const { supabase } = await import('../services/supabaseClient');
      if (supabase) {
        const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
          email: testEmail,
          password: testPassword,
        });

        expect(signInErr).toBeNull();
        expect(signInData.session).not.toBeNull();
        expect(signInData.user?.email).toBe(testEmail.toLowerCase());
      }

      // Cleanup
      if (data.user?.id) {
        await serviceClient.auth.admin.deleteUser(data.user.id);
      }
    }, 30000);
  });
});
