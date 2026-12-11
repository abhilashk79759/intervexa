import { createClient } from '@supabase/supabase-js';
import { createBrowserClient } from '@supabase/ssr';
import {
  parseBrowserCookies,
  serializeBrowserCookie,
  toSessionCookieOptions,
} from './sessionCookies';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  '';

const noStoreServerFetch: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    cache: 'no-store',
  });

export const isSupabaseConfigured = (): boolean => {
  return (
    Boolean(supabaseUrl) &&
    Boolean(supabaseAnonKey) &&
    !supabaseUrl.includes('your-project') &&
    !supabaseAnonKey.includes('your-supabase-anon-key')
  );
};

export const supabase = isSupabaseConfigured()
  ? (typeof window !== 'undefined'
      ? createBrowserClient(supabaseUrl, supabaseAnonKey, {
          cookies: {
            getAll() {
              return parseBrowserCookies(document.cookie);
            },
            setAll(cookiesToSet) {
              const isHttps = window.location.protocol === 'https:';
              cookiesToSet.forEach(({ name, value, options }) => {
                const sessionOpts = toSessionCookieOptions(options, isHttps ? true : undefined);
                document.cookie = serializeBrowserCookie(name, value, sessionOpts);
              });
            },
          },
        })
      : createClient(supabaseUrl, supabaseAnonKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
          global: {
            fetch: noStoreServerFetch,
          },
        }))
  : null;

// Server-side privileged admin client. Never exposes or falls back to anon credentials.
export const getServiceSupabase = () => {
  if (typeof window !== 'undefined') {
    return null;
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (!serviceKey || serviceKey.includes('your-service-role')) {
    console.error('[SupabaseClient SECURITY] SUPABASE_SERVICE_ROLE_KEY is not configured on the server.');
    return null;
  }
  return createClient(supabaseUrl, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      fetch: noStoreServerFetch,
    },
  });
};

export const requireServiceSupabase = (action: string) => {
  const client = getServiceSupabase();
  if (!client) {
    throw new Error(
      `Privileged database access unavailable for '${action}': SUPABASE_SERVICE_ROLE_KEY is missing or unconfigured.`
    );
  }
  return client;
};
