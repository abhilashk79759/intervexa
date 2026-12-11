import { afterEach, expect, it, vi } from 'vitest';
import { createMicrophoneTestMeter, microphoneInputConstraints, type MicrophoneTestProgress } from '../services/microphoneTest';

afterEach(() => vi.unstubAllGlobals());

it('resumes from the test gesture, grades speech rather than steady noise, and cleans up across visibility changes', async () => {
  let amplitude = 0;
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const analyser = {
    fftSize: 1024,
    connect: vi.fn(),
    disconnect: vi.fn(),
    getFloatTimeDomainData: (samples: Float32Array) => {
      for (let i = 0; i < samples.length; i++) samples[i] = i % 2 ? amplitude : -amplitude;
    },
    getFloatFrequencyData: (bins: Float32Array) => {
      bins.fill(-Infinity);
      bins[10] = -20;
    },
  };
  const audio = Object.assign(new EventTarget(), {
    state: 'suspended',
    sampleRate: 48000,
    resume: vi.fn(async () => { audio.state = 'running'; }),
    close: vi.fn(async () => { audio.state = 'closed'; }),
    createMediaStreamSource: () => source,
    createAnalyser: () => analyser,
    createGain: () => gain,
    destination: {},
  });
  const documentStub = Object.assign(new EventTarget(), { hidden: false });
  let pendingFrame: FrameRequestCallback | undefined;
  const windowStub = Object.assign(new EventTarget(), {
    AudioContext: class { constructor() { return audio; } },
    requestAnimationFrame: (callback: FrameRequestCallback) => { pendingFrame = callback; return 1; },
    cancelAnimationFrame: () => { pendingFrame = undefined; },
    setTimeout,
    clearTimeout,
  });
  vi.stubGlobal('document', documentStub);
  vi.stubGlobal('window', windowStub);

  const levels = vi.fn<(level: number, voiceDetected: boolean, progress: MicrophoneTestProgress) => void>();
  const onError = vi.fn();
  const readings = vi.fn();
  const meter = createMicrophoneTestMeter(levels, onError, readings)!;
  await Promise.resolve();
  // The analyser has samples while the browser still reports a transient mute flag.
  meter.attach({} as MediaStream, { readyState: 'live', enabled: true, muted: true } as MediaStreamTrack);

  amplitude = 0.0006;
  for (let time = 20; time <= 300; time += 20) pendingFrame?.(time);
  expect(levels.mock.calls.some(([, detected]) => detected)).toBe(false);
  const soft = levels.mock.lastCall![0];

  documentStub.hidden = true;
  documentStub.dispatchEvent(new Event('visibilitychange'));
  expect(levels).toHaveBeenLastCalledWith(0, false, expect.objectContaining({ inputDetected: true }));
  expect(pendingFrame).toBeUndefined();
  documentStub.hidden = false;
  documentStub.dispatchEvent(new Event('visibilitychange'));
  for (let time = 600; time <= 900; time += 20) {
    amplitude = time % 40 ? 0.0006 : 0.001;
    pendingFrame?.(time);
  }
  expect(levels.mock.lastCall![0]).toBeGreaterThan(soft);
  expect(levels.mock.lastCall![1]).toBe(true);
  expect(readings.mock.lastCall![0]).toMatchObject({ audioContext: 'running', trackState: 'live', muted: true, enabled: true });
  expect(readings.mock.lastCall![0].peak).toBeGreaterThan(0);
  expect(gain.gain.value).toBe(0);

  audio.state = 'suspended';
  audio.dispatchEvent(new Event('statechange'));
  await Promise.resolve();
  expect(audio.resume).toHaveBeenCalledTimes(2);

  meter.stop();
  windowStub.dispatchEvent(new Event('focus'));
  expect(pendingFrame).toBeUndefined();
  expect(source.disconnect).toHaveBeenCalledOnce();
  expect(analyser.disconnect).toHaveBeenCalledOnce();
  expect(gain.disconnect).toHaveBeenCalledOnce();
  expect(audio.close).toHaveBeenCalledOnce();
  expect(onError).not.toHaveBeenCalled();
});

it('requests an explicitly selected device exactly and leaves the default to the browser otherwise', () => {
  expect(microphoneInputConstraints('external-mic')).toEqual({ audio: { deviceId: { exact: 'external-mic' } } });
  expect(microphoneInputConstraints('')).toEqual({ audio: true });
});
