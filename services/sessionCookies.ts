export interface MinimalCookieOptions {
  domain?: string;
  expires?: Date | string | number;
  httpOnly?: boolean;
  maxAge?: number;
  path?: string;
  sameSite?: 'lax' | 'strict' | 'none' | boolean;
  secure?: boolean;
  [key: string]: any;
}

export const NO_STORE_HEADERS: Record<string, string> = {
  'Cache-Control': 'private, no-cache, no-store, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
};

/**
 * Converts Supabase SSR cookie options into strict browser-session cookies by stripping
 * persistent Max-Age / Expires attributes unless the cookie is explicitly being deleted.
 */
export function toSessionCookieOptions<T extends MinimalCookieOptions>(
  options?: T,
  forceSecure?: boolean
): T {
  const opts = { ...(options || {}) } as Record<string, any>;
  const isDeletion =
    opts.maxAge === 0 ||
    (opts.expires !== undefined && new Date(opts.expires).getTime() <= Date.now());

  if (isDeletion) {
    return {
      path: opts.path || '/',
      sameSite: opts.sameSite ?? 'lax',
      ...(opts.domain ? { domain: opts.domain } : {}),
      ...(opts.httpOnly !== undefined ? { httpOnly: opts.httpOnly } : {}),
      ...(forceSecure !== undefined
        ? { secure: forceSecure }
        : opts.secure !== undefined
        ? { secure: opts.secure }
        : {}),
      maxAge: 0,
    } as T;
  }

  delete opts.maxAge;
  delete opts.expires;
  delete opts.name;

  return {
    ...opts,
    path: opts.path || '/',
    sameSite: opts.sameSite ?? 'lax',
    ...(forceSecure !== undefined ? { secure: forceSecure } : {}),
  } as T;
}

export function isSupabaseAuthCookieName(name: string): boolean {
  const clean = (name || '').trim();
  return /^sb-[a-z0-9_-]+-(auth-token|code-verifier)(\.\d+)?$/i.test(clean) || /^sb-[a-z0-9_-]+-flow-/i.test(clean);
}

export function parseBrowserCookies(cookieString: string): Array<{ name: string; value: string }> {
  if (!cookieString) return [];
  const result: Array<{ name: string; value: string }> = [];
  const pairs = cookieString.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const name = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    let value = rawVal;
    try {
      value = decodeURIComponent(rawVal);
    } catch {
      value = rawVal;
    }
    if (name) {
      result.push({ name, value });
    }
  }
  return result;
}

export function serializeBrowserCookie(
  name: string,
  value: string,
  options?: MinimalCookieOptions
): string {
  const sessionOpts = toSessionCookieOptions(options);
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${sessionOpts.path || '/'}`);

  if (sessionOpts.domain) {
    parts.push(`Domain=${sessionOpts.domain}`);
  }

  if (sessionOpts.maxAge === 0) {
    parts.push('Max-Age=0');
  }

  const sameSite = sessionOpts.sameSite;
  if (sameSite === true || sameSite === 'strict') {
    parts.push('SameSite=Strict');
  } else if (sameSite === 'none') {
    parts.push('SameSite=None');
  } else if (sameSite === 'lax' || sameSite === undefined) {
    parts.push('SameSite=Lax');
  }

  if (sessionOpts.secure) {
    parts.push('Secure');
  }

  return parts.join('; ');
}
