import CandidateCodingGate from '@/components/coding/CandidateCodingGate';

export default function InterviewEntryLayout({ children, params }: { children: React.ReactNode; params: { id: string } }) {
  return <CandidateCodingGate interviewId={params.id}>{children}</CandidateCodingGate>;
}
