import AuthLanding from '@/components/auth/AuthLanding';
import { getRequiredRolesForRoute, getSafePostLoginRedirect } from '@/services/routePolicy';

export default function LoginPage({ searchParams }: { searchParams: { role?: string; redirect?: string } }) {
  const destination = typeof searchParams.redirect === 'string'
    ? getSafePostLoginRedirect(searchParams.redirect)
    : null;
  const requiredRoles = destination ? getRequiredRolesForRoute(destination) : null;
  const staff = searchParams.role === 'recruiter' || Boolean(requiredRoles && !requiredRoles.includes('candidate'));
  return <AuthLanding initialMode="login" role={staff ? 'recruiter' : 'candidate'} />;
}
