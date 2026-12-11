import { NextRequest, NextResponse } from 'next/server';
import { isSupabaseConfigured, getServiceSupabase } from '../../../services/supabaseClient';
import { checkProductionEnvironment } from '../../../services/envCheck';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const envCheck = checkProductionEnvironment();
  const timestamp = new Date().toISOString();
  let dbReachable = false;
  let dbError: string | undefined = undefined;

  // 1. Probe database reachability strictly with server-side service-role client (never fall back to anon)
  if (isSupabaseConfigured()) {
    try {
      const client = getServiceSupabase();
      if (!client) {
        dbReachable = false;
        dbError = 'Privileged database client unavailable: SUPABASE_SERVICE_ROLE_KEY is missing or unconfigured.';
      } else {
        const { error } = await client
          .from('users')
          .select('id')
          .limit(1);

        if (!error) {
          dbReachable = true;
        } else {
          dbError = error.message;
        }
      }
    } catch (err: any) {
      dbError = err?.message || 'Database connection error';
    }
  } else {
    // In-memory fallback active in development
    dbReachable = process.env.NODE_ENV !== 'production';
    if (!dbReachable) {
      dbError = 'Database is not configured in production environment.';
    }
  }

  // 2. Probe ML microservice if configured
  const mlServiceUrl = process.env.ML_SERVICE_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:8000');
  let mlReachable = false;
  let mlDetails = undefined;

  if (mlServiceUrl) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const mlRes = await fetch(`${mlServiceUrl}/health`, {
        signal: controller.signal,
      }).catch(() => null);
      clearTimeout(timeoutId);

      if (mlRes && mlRes.ok) {
        const mlData = await mlRes.json().catch(() => null);
        mlReachable = true;
        mlDetails = {
          service: mlData?.service || 'ml-service',
          model_loaded: Boolean(mlData?.model_loaded),
        };
      }
    } catch {
      mlReachable = false;
    }
  }

  const overallStatus = dbReachable ? 'healthy' : 'degraded';

  return NextResponse.json(
    {
      status: overallStatus,
      timestamp,
      app: {
        name: 'IntelliInterview',
        environment: process.env.NODE_ENV || 'development',
      },
      database: {
        configured: isSupabaseConfigured(),
        reachable: dbReachable,
        ...(dbError ? { error: dbError } : {}),
      },
      mlService: {
        configured: Boolean(process.env.ML_SERVICE_URL),
        reachable: mlReachable,
        details: mlDetails,
      },
      services: {
        vapiConfigured: Boolean(process.env.NEXT_PUBLIC_VAPI_API_KEY || process.env.NEXT_PUBLIC_VAPI_PUBLIC_KEY),
        openRouterConfigured: Boolean(process.env.OPENROUTER_API_KEY && !process.env.OPENROUTER_API_KEY.includes('your-openrouter')),
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      },
    },
    {
      status: overallStatus === 'healthy' ? 200 : 503,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    }
  );
}
