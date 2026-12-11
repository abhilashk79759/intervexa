import { NextRequest, NextResponse } from 'next/server';
import { getServiceSupabase } from '../../../../services/supabaseClient';
import { dbService } from '../../../../services/dbService';
import { checkExecutionRateLimit } from '../../../../services/codeExecutionService';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const SignupFallbackSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters.'),
  role: z.string().optional(),
  name: z.string().max(120).optional().default(''),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    const validation = SignupFallbackSchema.safeParse(rawBody);
    if (!validation.success) {
      const firstError = validation.error.issues?.[0]?.message || 'Validation error';
      return NextResponse.json({ error: firstError }, { status: 400 });
    }

    const { email, password, role, name } = validation.data;
    const normalizedEmail = email.trim().toLowerCase();
    const trimmedName = name.trim();

    // 1. Block client-controlled admin or recruiter role assignment
    if (role !== undefined && role.trim().toLowerCase() !== 'candidate') {
      return NextResponse.json(
        { error: 'Forbidden: Public signup fallback cannot assign admin or recruiter roles.' },
        { status: 403 }
      );
    }

    // 2. Rate-limit fallback account creation attempts
    const forwardedIp = request.headers.get('x-forwarded-for') || 'local';
    const rate = checkExecutionRateLimit(`signup_fallback:${forwardedIp}:${normalizedEmail}`, 5, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: `Too many signup attempts. Please wait ${rate.retryAfterSeconds}s.` },
        { status: 429 }
      );
    }

    // 3. Verify service client availability
    const serviceClient = getServiceSupabase();
    if (!serviceClient) {
      return NextResponse.json(
        { error: 'Administrative authentication service is not configured.' },
        { status: 503 }
      );
    }

    // 4. Read-only check if user already exists (never auto-create on lookup)
    const existing = await dbService.findExistingUserReadOnly({ email: normalizedEmail });
    if (existing) {
      return NextResponse.json(
        { error: 'An account with this email already exists. Please sign in instead.' },
        { status: 400 }
      );
    }

    // 5. Create unconfirmed candidate user in Supabase Auth (never bypass email confirmation)
    const { data, error } = await serviceClient.auth.admin.createUser({
      email: normalizedEmail,
      password,
      email_confirm: false,
      user_metadata: {
        role: 'candidate',
        full_name: trimmedName,
        name: trimmedName,
      },
    });

    if (error) {
      const isDuplicate =
        error.message?.toLowerCase().includes('already registered') ||
        error.message?.toLowerCase().includes('already exists') ||
        (error as any).code === 'user_already_exists';

      if (isDuplicate) {
        return NextResponse.json(
          { error: 'An account with this email already exists. Please sign in instead.' },
          { status: 400 }
        );
      }

      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    if (!data.user) {
      return NextResponse.json({ error: 'Failed to create user account' }, { status: 500 });
    }

    // Best-effort verification email trigger
    try {
      await serviceClient.auth.resend({
        type: 'signup',
        email: normalizedEmail,
      });
    } catch {
      // Non-fatal if mailer rate limits are active
    }

    // 6. Create public profile strictly as candidate with 0 credits
    const profile = await dbService.createUser({
      id: data.user.id,
      email: normalizedEmail,
      role: 'candidate',
      credits: 0,
    });

    return NextResponse.json({
      success: true,
      requiresEmailConfirmation: true,
      user: {
        id: data.user.id,
        email: data.user.email,
      },
      profile: {
        id: profile.id,
        email: profile.email,
        role: profile.role,
        credits: profile.credits,
        created_at: profile.created_at,
      },
    });
  } catch (error: any) {
    console.error('Error in signup-fallback:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
