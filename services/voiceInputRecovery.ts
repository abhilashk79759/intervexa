export type InputMismatch = { lastSignalAt: number; audibleMs: number; lastFrameAudible: boolean };

const MAX_PAUSE_MS = 180;
export const INPUT_RECOVERY_SIGNAL_MS = 600;

export function measureInputMismatch(previous: InputMismatch | null, now: number, localSignal: boolean): InputMismatch | null {
  const recent = previous && now - previous.lastSignalAt <= MAX_PAUSE_MS ? previous : null;
  if (!localSignal) return recent && { ...recent, lastFrameAudible: false };

  // Count audible frames across short pauses, without giving credit for time
  // between animation frames when the browser throttles a background tab.
  const elapsed = recent?.lastFrameAudible ? Math.min(now - recent.lastSignalAt, 50) : 0;
  return { lastSignalAt: now, audibleMs: (recent?.audibleMs ?? 0) + elapsed, lastFrameAudible: true };
}
