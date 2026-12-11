import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { isSupabaseConfigured } from './services/supabaseClient';
import { evaluateRouteAccess, isPublicRoute } from './services/routePolicy';
import {
  isSupabaseAuthCookieName,
  NO_STORE_HEADERS,
  toSessionCookieOptions,
} from './services/sessionCookies';
import { UserRole } from './types/database';

function applyNoStoreHeaders(res: NextResponse): NextResponse {
  Object.entries(NO_STORE_HEADERS).forEach(([key, value]) => {
    res.headers.set(key, value);
  });
  return res;
}

function clearAuthCookiesOnResponse(request: NextRequest, res: NextResponse): void {
  request.cookies.getAll().forEach(({ name }) => {
    if (isSupabaseAuthCookieName(name)) {
      res.cookies.set(name, '', {
        path: '/',
        sameSite: 'lax',
        maxAge: 0,
      });
    }
  });
}

async function resolveVerifiedProfileRole(
  supabaseUrl: string,
  serviceRoleKey: string,
  userId: string,
  email: string
): Promise<UserRole | null> {
  if (!supabaseUrl || !serviceRoleKey || !email) {
    return null;
  }

  const cleanEmail = email.trim().toLowerCase();
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    Accept: 'application/json',
  };

  const queryProfile = async (filter: string): Promise<{ id?: string; email?: string; role?: string } | null> => {
    const res = await fetch(
      `${supabaseUrl.replace(/\/$/, '')}/rest/v1/users?select=id,email,role&${filter}&limit=1`,
      { headers, cache: 'no-store' }
    );
    if (!res.ok) return null;
    const rows = await res.json().catch(() => null);
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows[0];
  };

  try {
    let row: { id?: string; email?: string; role?: string } | null = null;
    if (userId) {
      row = await queryProfile(`id=eq.${encodeURIComponent(userId)}`);
    }
    if (!row) {
      row = await queryProfile(`email=eq.${encodeURIComponent(cleanEmail)}`);
    }
    if (!row || !row.email) return null;
    if (row.email.trim().toLowerCase() !== cleanEmail) return null;
    if (row.role === 'recruiter' || row.role === 'candidate' || row.role === 'admin') {
      return row.role;
    }
    return null;
  } catch {
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (
    !isSupabaseConfigured() ||
    !supabaseUrl ||
    !supabaseAnonKey ||
    !serviceRoleKey ||
    serviceRoleKey.includes('your-service-role')
  ) {
    const unauthDecision = evaluateRouteAccess({
      pathname,
      isAuthenticated: false,
      role: null,
    });
    if (unauthDecision.action === 'redirect') {
      const redirectRes = NextResponse.redirect(new URL(unauthDecision.destination, request.url));
      clearAuthCookiesOnResponse(request, redirectRes);
      return applyNoStoreHeaders(redirectRes);
    }
    return applyNoStoreHeaders(NextResponse.next());
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const isHttps = request.nextUrl.protocol === 'https:';

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(
            name,
            value,
            toSessionCookieOptions(options, isHttps ? true : undefined)
          );
        });
      },
    },
  });

  let authUser: { id: string; email?: string } | null = null;
  let authError: any = null;
  try {
    const res = await supabase.auth.getUser();
    authUser = res?.data?.user || null;
    authError = res?.error || null;
  } catch (err) {
    authError = err;
    authUser = null;
  }

  if (authError || !authUser || !authUser.email) {
    const decision = evaluateRouteAccess({
      pathname,
      isAuthenticated: false,
      role: null,
    });
    const destination = decision.action === 'redirect' ? decision.destination : '/login';
    const redirectRes = NextResponse.redirect(new URL(destination, request.url));
    clearAuthCookiesOnResponse(request, redirectRes);
    return applyNoStoreHeaders(redirectRes);
  }

  const verifiedRole = await resolveVerifiedProfileRole(
    supabaseUrl,
    serviceRoleKey,
    authUser.id,
    authUser.email
  );

  if (!verifiedRole) {
    const decision = evaluateRouteAccess({
      pathname,
      isAuthenticated: false,
      role: null,
    });
    const destination = decision.action === 'redirect' ? decision.destination : '/login';
    const redirectRes = NextResponse.redirect(new URL(destination, request.url));
    clearAuthCookiesOnResponse(request, redirectRes);
    return applyNoStoreHeaders(redirectRes);
  }

  const accessDecision = evaluateRouteAccess({
    pathname,
    isAuthenticated: true,
    role: verifiedRole,
  });

  if (accessDecision.action === 'redirect') {
    const redirectRes = NextResponse.redirect(new URL(accessDecision.destination, request.url));
    response.cookies.getAll().forEach((cookie) => {
      redirectRes.cookies.set(cookie.name, cookie.value, toSessionCookieOptions(cookie, isHttps ? true : undefined));
    });
    return applyNoStoreHeaders(redirectRes);
  }

  return applyNoStoreHeaders(response);
}

export const config = {
  matcher: [
    '/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff|woff2|ico|css|js|map)$).*)',
  ],
};
