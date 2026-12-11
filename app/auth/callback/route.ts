import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { dbService } from '../../../services/dbService';
import { isSupabaseConfigured } from '../../../services/supabaseClient';
import { NO_STORE_HEADERS, toSessionCookieOptions } from '../../../services/sessionCookies';
import { UserRole } from '../../../types/database';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get('code');
  const rawRole = requestUrl.searchParams.get('role');
  const roleParam: 'recruiter' | 'candidate' = rawRole === 'candidate' ? 'candidate' : 'recruiter';
  const typeParam = requestUrl.searchParams.get('type');
  const errorParam = requestUrl.searchParams.get('error');
  const errorDescription = requestUrl.searchParams.get('error_description');

  // 1. Handle OAuth / recovery provider errors or user cancellation
  if (errorParam) {
    console.warn('[OAuth Callback] Received error from provider:', errorParam, errorDescription);
    const loginUrl = new URL('/login', request.url);
    if (errorParam === 'access_denied') {
      loginUrl.searchParams.set('error', 'Google sign-in was cancelled.');
    } else if (typeParam === 'recovery') {
      loginUrl.searchParams.set(
        'error',
        errorDescription || 'Password reset link is invalid or has expired. Please request a new one.'
      );
    } else {
      loginUrl.searchParams.set('error', errorDescription || errorParam);
    }
    return NextResponse.redirect(loginUrl);
  }

  // 2. If no authorization code is received, redirect to login with user-friendly error
  if (!code) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set(
      'error',
      typeParam === 'recovery'
        ? 'Invalid or expired password reset link.'
        : 'No authorization code received from Google.'
    );
    return NextResponse.redirect(loginUrl);
  }

  // 3. Fallback if Supabase is not configured
  if (!isSupabaseConfigured()) {
    if (typeParam === 'recovery') {
      return NextResponse.redirect(new URL('/reset-password', request.url));
    }
    const destination = roleParam === 'candidate' ? '/candidate' : '/recruiter';
    return NextResponse.redirect(new URL(destination, request.url));
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    '';

  // Collection to store cookies that Supabase Auth sets during session exchange
  const cookiesToSetOnResponse: Array<{ name: string; value: string; options: any }> = [];

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          cookiesToSetOnResponse.push({ name, value, options });
        });
      },
    },
  });

  try {
    // 4. Safely exchange the authorization code for a session using PKCE
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      console.error('[OAuth Callback] Code exchange failed:', error);
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set(
        'error',
        typeParam === 'recovery'
          ? 'Your password reset link has expired or is invalid. Please request a new reset link.'
          : 'Failed to authenticate with Google. Please try signing in again.'
      );
      return NextResponse.redirect(loginUrl);
    }

    const isHttps = requestUrl.protocol === 'https:';

    // 4b. Handle password recovery flow by sending user to the dedicated password update page
    if (typeParam === 'recovery') {
      const resetResponse = NextResponse.redirect(new URL('/reset-password', request.url));
      cookiesToSetOnResponse.forEach(({ name, value, options }) => {
        resetResponse.cookies.set(
          name,
          value,
          toSessionCookieOptions(options, isHttps ? true : undefined)
        );
      });
      Object.entries(NO_STORE_HEADERS).forEach(([key, val]) => {
        resetResponse.headers.set(key, val);
      });
      return resetResponse;
    }

    const authUser = data.session?.user || data.user;
    if (!authUser || !authUser.email) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('error', 'Could not retrieve user email from Google.');
      return NextResponse.redirect(loginUrl);
    }

    const email = authUser.email.toLowerCase().trim();

    // 5. User Profile & Role Resolution
    // Use the read-only lookup so a database error cannot be mistaken for a
    // missing profile and trigger an accidental second provisioning attempt.
    const existingProfile = await dbService.findExistingUserReadOnly({
      id: authUser.id,
      email,
    });
    let resolvedRole: UserRole = roleParam;

    if (existingProfile) {
      // PRESERVE EXISTING ROLE: Existing recruiter stays recruiter, existing candidate stays candidate
      resolvedRole = existingProfile.role;

      // Ensure Supabase user ID is synchronized with public.users record
      if (existingProfile.id !== authUser.id) {
        await dbService.createUser({
          id: authUser.id,
          email,
          role: resolvedRole,
          credits: existingProfile.credits,
        });
      }
    } else {
      // NEW USER: Create profile according to chosen role (never allow admin assignment)
      resolvedRole = roleParam === 'candidate' ? 'candidate' : 'recruiter';
      await dbService.createUser({
        id: authUser.id,
        email,
        role: resolvedRole,
        credits: resolvedRole === 'candidate' ? 0 : 5,
      });
    }

    // A successful OAuth exchange is not enough: ensure the account profile
    // exists durably before setting the browser session and redirecting.
    const verifiedProfile = await dbService.findExistingUserReadOnly({
      id: authUser.id,
      email,
    });
    if (!verifiedProfile || verifiedProfile.email.trim().toLowerCase() !== email) {
      throw new Error('OAuth profile could not be verified after authentication.');
    }
    resolvedRole = verifiedProfile.role;

    // 6. Role-specific destination
    const destinationPath = resolvedRole === 'candidate' ? '/candidate' : '/recruiter';
    const redirectResponse = NextResponse.redirect(new URL(destinationPath, request.url));

    // 7. Attach session-only cookies and no-store cache headers to the response
    cookiesToSetOnResponse.forEach(({ name, value, options }) => {
      redirectResponse.cookies.set(
        name,
        value,
        toSessionCookieOptions(options, isHttps ? true : undefined)
      );
    });
    Object.entries(NO_STORE_HEADERS).forEach(([key, val]) => {
      redirectResponse.headers.set(key, val);
    });

    return redirectResponse;
  } catch (err: any) {
    console.error('[OAuth Callback] Unexpected error:', err);
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set(
      'error',
      'Google sign-in could not be completed. Please try again.'
    );
    return NextResponse.redirect(loginUrl);
  }
}
