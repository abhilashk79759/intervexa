import type { UserRole } from '../types/database';

const PUBLIC_EXACT_ROUTES = new Set([
  '/',
  '/login',
  '/signup',
  '/reset-password',
  '/forgot-password',
  '/auth/reset-password',
  '/auth/callback',
]);

const PUBLIC_PREFIX_ROUTES = [
  '/login/',
  '/signup/',
  '/reset-password/',
  '/forgot-password/',
  '/auth/reset-password/',
  '/auth/callback/',
  '/interview/',
  '/candidate/coding/',
];

export function normalizePathname(pathname: string): string {
  const raw = (pathname || '/').split('?')[0].split('#')[0].trim();
  if (!raw || raw === '/') return '/';
  return raw.endsWith('/') ? raw.slice(0, -1) : raw;
}

/**
 * Public routes exclude all protected dashboards, recruiter/candidate/admin/profile pages,
 * and account-specific views. Candidate interview links (/interview/* and /candidate/coding/*)
 * remain accessible via their signed interview-session-token / coding-session-token mechanisms.
 */
export function isPublicRoute(pathname: string): boolean {
  const normalized = normalizePathname(pathname);
  if (PUBLIC_EXACT_ROUTES.has(normalized)) {
    return true;
  }
  return PUBLIC_PREFIX_ROUTES.some((prefix) => normalized.startsWith(prefix));
}

export function getRequiredRolesForRoute(pathname: string): UserRole[] | null {
  const normalized = normalizePathname(pathname);

  if (isPublicRoute(normalized)) {
    return null;
  }

  if (normalized === '/admin' || normalized.startsWith('/admin/')) {
    return ['admin'];
  }

  if (
    normalized === '/recruiter' ||
    normalized.startsWith('/recruiter/') ||
    normalized === '/billing' ||
    normalized.startsWith('/billing/')
  ) {
    return ['recruiter', 'admin'];
  }

  if (
    normalized === '/candidate' ||
    normalized === '/candidate/dashboard' ||
    normalized.startsWith('/candidate/dashboard/')
  ) {
    return ['candidate', 'admin'];
  }

  return ['recruiter', 'candidate', 'admin'];
}

export function getSafePostLoginRedirect(rawPath?: string | null): string | null {
  if (!rawPath) return null;
  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('://') ||
    trimmed.includes('\\')
  ) {
    return null;
  }
  const normalized = normalizePathname(trimmed);
  if (isPublicRoute(normalized) || normalized === '/') {
    return null;
  }
  return trimmed;
}

export type RouteAccessDecision =
  | { action: 'allow' }
  | { action: 'redirect'; destination: string };

export function evaluateRouteAccess(params: {
  pathname: string;
  isAuthenticated: boolean;
  role?: UserRole | null;
}): RouteAccessDecision {
  const normalized = normalizePathname(params.pathname);

  if (isPublicRoute(normalized)) {
    return { action: 'allow' };
  }

  if (!params.isAuthenticated || !params.role) {
    const safeRedirect = getSafePostLoginRedirect(normalized);
    return {
      action: 'redirect',
      destination: safeRedirect
        ? `/login?redirect=${encodeURIComponent(safeRedirect)}`
        : '/login',
    };
  }

  const requiredRoles = getRequiredRolesForRoute(normalized);
  if (requiredRoles && !requiredRoles.includes(params.role)) {
    if (params.role === 'candidate') {
      return { action: 'redirect', destination: '/candidate' };
    }
    if (params.role === 'recruiter') {
      return { action: 'redirect', destination: '/recruiter' };
    }
    return { action: 'redirect', destination: '/login' };
  }

  return { action: 'allow' };
}
