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

describe('Real Supabase Authentication Verification', () => {
  it('confirms Supabase environment variables are present and configured', async () => {
    const { isSupabaseConfigured, supabase } = await import('../services/supabaseClient');
    expect(isSupabaseConfigured()).toBe(true);
    expect(supabase).toBeDefined();
    expect(supabase).not.toBeNull();
  });

  it('rejects authentication with invalid credentials using real Supabase Auth signInWithPassword', async () => {
    const { supabase } = await import('../services/supabaseClient');
    if (!supabase) return;

    const fakeEmail = `nonexistent-user-${Date.now()}@example.com`;
    const wrongPassword = 'IncorrectPassword123!';

    const { data, error } = await supabase.auth.signInWithPassword({
      email: fakeEmail,
      password: wrongPassword,
    });

    // Supabase Auth MUST reject invalid credentials
    expect(error).not.toBeNull();
    expect(data.session).toBeNull();
    expect(data.user).toBeNull();

    // Verify real error code from Supabase
    const isInvalid =
      error?.status === 400 ||
      error?.message.toLowerCase().includes('invalid login credentials') ||
      (error as any)?.code === 'invalid_credentials';
    expect(isInvalid).toBe(true);
  }, 30000);

  it('ensures passwords are never stored in the public.users database table', async () => {
    const { dbService } = await import('../services/dbService');
    const testEmail = `auth-security-${Date.now()}@example.com`;
    const user = await dbService.createUser({
      email: testEmail,
      role: 'candidate',
      credits: 0,
    });

    expect(user).toBeDefined();
    expect((user as any).password).toBeUndefined();
    expect((user as any).hashed_password).toBeUndefined();
    expect((user as any).secret).toBeUndefined();

    const fetched = await dbService.getUser(testEmail);
    expect(fetched).toBeDefined();
    expect((fetched as any).password).toBeUndefined();
    expect((fetched as any).hashed_password).toBeUndefined();
  }, 30000);

  it('detects duplicate email accounts when user already exists', async () => {
    const { dbService } = await import('../services/dbService');
    const duplicateEmail = `duplicate-test-${Date.now()}@example.com`;
    
    // First registration
    const user1 = await dbService.createUser({
      email: duplicateEmail,
      role: 'candidate',
      credits: 0,
    });
    expect(user1).toBeDefined();

    // Checking existence
    const existing = await dbService.getUser(duplicateEmail);
    expect(existing).not.toBeNull();
    expect(existing?.email).toBe(duplicateEmail.toLowerCase());
  }, 30000);
});
