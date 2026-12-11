export const INTERVIEW_DURATION_MINUTES = [30, 45, 60, 90, 120] as const;
export const DEFAULT_INTERVIEW_DURATION = '30 mins';

export function normalizeInterviewDuration(value: string | null | undefined): string | null {
  if (value == null) return DEFAULT_INTERVIEW_DURATION;
  const match = /^(\d+)(?:\s*(?:min|mins|minute|minutes))?$/i.exec(value.trim());
  const minutes = INTERVIEW_DURATION_MINUTES.find(option => option === Number(match?.[1]));
  return minutes === undefined ? null : `${minutes} mins`;
}
