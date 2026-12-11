import AuthLanding from '@/components/auth/AuthLanding';

export default function SignupPage({ searchParams }: { searchParams: { role?: string } }) {
  return <AuthLanding initialMode="signup" role={searchParams.role === 'recruiter' ? 'recruiter' : 'candidate'} />;
}
