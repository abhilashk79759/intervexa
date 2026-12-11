/**
 * Startup Environment Configuration Validator
 * Validates presence of critical production environment variables.
 * Logs missing variable names without printing values to ensure zero secret leakage.
 */

const REQUIRED_PRODUCTION_VARS = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_APP_URL',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'NEXT_PUBLIC_VAPI_ASSISTANT_ID',
  'VAPI_WEBHOOK_SECRET',
];

let hasLoggedEnvWarning = false;

export function checkProductionEnvironment(): { ok: boolean; missingVars: string[] } {
  if (process.env.NODE_ENV !== 'production') {
    if (!hasLoggedEnvWarning) {
      hasLoggedEnvWarning = true;
      const missingInDev = REQUIRED_PRODUCTION_VARS.filter((key) => !process.env[key]);
      if (missingInDev.length > 0) {
        console.info(`[IntelliInterview Dev Notice] Development environment active. Variables not set: ${missingInDev.join(', ')}`);
      }
    }
    return { ok: true, missingVars: [] };
  }

  const missing = REQUIRED_PRODUCTION_VARS.filter((key) => !process.env[key]);

  if (missing.length > 0 && !hasLoggedEnvWarning) {
    hasLoggedEnvWarning = true;
    console.error(
      `[IntelliInterview CRITICAL CONFIG] Missing ${missing.length} required environment variable(s) in production environment:\n` +
      missing.map((key) => `  - MISSING: ${key}`).join('\n') +
      `\nRefer to .env.example and docs/deployment.md for configuration instructions.`
    );
    return { ok: false, missingVars: missing };
  }

  return { ok: true, missingVars: [] };
}

// Execute check on server module initialization
if (typeof window === 'undefined') {
  checkProductionEnvironment();
}
