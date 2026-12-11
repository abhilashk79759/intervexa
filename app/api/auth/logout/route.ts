import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { isSupabaseConfigured } from '../../../../services/supabaseClient';
import {
  isSupabaseAuthCookieName,
  NO_STORE_HEADERS,
  toSessionCookieOptions,
} from '../../../../services/sessionCookies';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const cookiesToSet: Array<{ name: string; value: string; options: any }> = [];
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    '';

  if (isSupabaseConfigured() && supabaseUrl && supabaseAnonKey) {
    try {
      const ssrClient = createServerClient(supabaseUrl, supabaseAnonKey, {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(incoming) {
            incoming.forEach(({ name, value, options }) => {
              cookiesToSet.push({ name, value, options });
            });
          },
        },
      });
      await ssrClient.auth.signOut().catch(() => null);
    } catch {
      // Proceed to clear auth cookies regardless
    }
  }

  const response = NextResponse.json(
    { success: true },
    {
      status: 200,
      headers: NO_STORE_HEADERS,
    }
  );

  // Apply any signOut deletions from @supabase/ssr
  cookiesToSet.forEach(({ name, value, options }) => {
    response.cookies.set(name, value, toSessionCookieOptions({ ...options, maxAge: 0 }));
  });

  // Proactively expire every Supabase Auth cookie present on the request
  request.cookies.getAll().forEach(({ name }) => {
    if (isSupabaseAuthCookieName(name)) {
      response.cookies.set(name, '', {
        path: '/',
        sameSite: 'lax',
        maxAge: 0,
      });
    }
  });

  return response;
}
