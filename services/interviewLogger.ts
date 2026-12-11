/**
 * End-to-End Structured Interview & DSA Orchestration Logger
 * Attaches shared interviewId and correlationId to every lifecycle event
 * while stripping API keys, tokens, and candidate secrets.
 */

const SENSITIVE_KEY_PATTERN =
  /api[_-]?key|token|secret|password|authorization|bearer|service[_-]?role|private[_-]?key/i;

function sanitizeValue(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val;
  if (depth > 3) return '[truncated]';
  if (typeof val === 'string') {
    if (val.startsWith('Bearer ') || val.startsWith('sk-') || val.startsWith('AIza')) {
      return '[REDACTED]';
    }
    return val;
  }
  if (Array.isArray(val)) {
    return val.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return val;
}

export function createCorrelationId(prefix = 'dsa'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function logOrchestrationEvent(params: {
  tag: string;
  interviewId?: string | null;
  correlationId?: string | null;
  details?: Record<string, unknown>;
  level?: 'info' | 'warn' | 'error';
}) {
  const { tag, interviewId, correlationId, details, level = 'info' } = params;
  const ivPart = `[interviewId:${interviewId || 'unknown'}]`;
  const corrPart = `[correlationId:${correlationId || 'none'}]`;
  const line = `${tag} ${ivPart} ${corrPart}`;
  const safeDetails = details ? sanitizeValue(details) : undefined;

  if (level === 'error') {
    if (safeDetails) console.error(line, safeDetails);
    else console.error(line);
  } else if (level === 'warn') {
    if (safeDetails) console.warn(line, safeDetails);
    else console.warn(line);
  } else {
    if (safeDetails) console.log(line, safeDetails);
    else console.log(line);
  }
}
