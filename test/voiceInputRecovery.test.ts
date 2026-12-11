import { describe, expect, it } from 'vitest';
import { INPUT_RECOVERY_SIGNAL_MS, measureInputMismatch, type InputMismatch } from '../services/voiceInputRecovery';

describe('voice input mismatch', () => {
  it('counts normal bursts of speech across brief gaps', () => {
    let signal: InputMismatch | null = null;
    for (let time = 0; time <= 960; time += 20) {
      signal = measureInputMismatch(signal, time, time % 300 < 240);
    }
    expect(signal?.audibleMs).toBeGreaterThanOrEqual(INPUT_RECOVERY_SIGNAL_MS);
  });

  it('resets across separate noises and does not count a throttled frame as speech', () => {
    const initial = measureInputMismatch(null, 0, true);
    expect(measureInputMismatch(initial, 200, false)).toBeNull();
    expect(measureInputMismatch(initial, 1000, true)?.audibleMs).toBe(0);
  });
});
