export const MICROPHONE_TEST_ERRORS = {
  denied: 'Microphone permission denied. Allow microphone access in your browser settings.',
  missing: 'No microphone device found. Connect a microphone and try again.',
  unsupported: 'Your browser does not support microphone testing.',
  unavailable: 'Microphone is currently unavailable. Check whether another application is using it.',
  deviceUnavailable: 'The selected microphone is unavailable. Choose an available input and test again.',
};

export function microphoneTestError(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return MICROPHONE_TEST_ERRORS.denied;
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return MICROPHONE_TEST_ERRORS.missing;
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') return MICROPHONE_TEST_ERRORS.deviceUnavailable;
  return MICROPHONE_TEST_ERRORS.unavailable;
}

export function microphoneInputConstraints(deviceId: string): MediaStreamConstraints {
  return { audio: deviceId ? { deviceId: { exact: deviceId } } : true };
}

export type MicrophoneReading = {
  rms: number;
  peak: number;
  maxRms: number;
  maxPeak: number;
  threshold: number;
  audioContext: string;
  trackState: MediaStreamTrackState;
  enabled: boolean;
  muted: boolean;
  voiceDetected: boolean;
};

export type MicrophoneTestProgress = { audioMs: number; inputDetected: boolean };

/** Setup-only analyser. Create it from the test button's user gesture. */
export function createMicrophoneTestMeter(
  onLevel: (level: number, voiceDetected: boolean, progress: MicrophoneTestProgress) => void,
  onError: (message: string) => void,
  onReading?: (reading: MicrophoneReading) => void,
) {
  const AudioContextClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return null;

  const context = new AudioContextClass();
  let source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined;
  let silentOutput: GainNode | undefined;
  let track: MediaStreamTrack | undefined;
  let frame = 0;
  let stopped = false;
  let resumePending = false;
  let resumeTimer: number | undefined;
  let audioMs = 0;
  let inputDetected = false;
  let speechMs = 0;
  let lastFrame = 0;
  let lastSpeech = 0;
  let lowSpeechLevel = Infinity;
  let highSpeechLevel = 0;
  let noiseFloor = 0.00015;
  let lastReadingAt = -Infinity;
  let maxRms = 0;
  let maxPeak = 0;
  let displayedLevel = 0;
  let detected = false;
  const samples = new Float32Array(1024);
  const spectrum = new Float32Array(512);

  const reportReading = (rms: number, peak: number, threshold: number) => {
    if (!onReading || !track) return;
    onReading({ rms, peak, maxRms, maxPeak, threshold, audioContext: context.state, trackState: track.readyState, enabled: track.enabled, muted: track.muted, voiceDetected: detected });
  };

  const sample = (now: number) => {
    frame = 0;
    if (stopped || document.hidden || !analyser || !track) return;
    if (context.state !== 'running') return;
    if (track.readyState !== 'live' || !track.enabled) {
      onError('The microphone track is unavailable. Click Retry Mic.');
      return;
    }
    const elapsed = lastFrame ? Math.min(now - lastFrame, 33) : 0;
    lastFrame = now;
    audioMs += elapsed;
    let voiceBandFraction = 0;
    const threshold = Math.max(0.00032, noiseFloor * 2.3);
    // Browser mute metadata can lag during a device transition. Classify the samples, not the flag.
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    let sumSquares = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const value of samples) {
      sum += value;
      sumSquares += value * value;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    const mean = sum / samples.length;
    const rms = Math.sqrt(Math.max(0, sumSquares / samples.length - mean ** 2));
    const peak = Math.max(max - mean, mean - min);
    inputDetected ||= rms >= threshold;
    if (!detected && rms >= threshold) {
      analyser.getFloatFrequencyData(spectrum);
      let totalEnergy = 0;
      let voiceEnergy = 0;
      for (let index = 1; index < spectrum.length; index++) {
        const frequency = index * context.sampleRate / analyser.fftSize;
        const energy = 10 ** (spectrum[index] / 10);
        totalEnergy += energy;
        if (frequency >= 85 && frequency <= 5500) voiceEnergy += energy;
      }
      voiceBandFraction = totalEnergy ? voiceEnergy / totalEnergy : 0;
    }

    if (!detected) {
      if (now - lastSpeech > 220) {
        speechMs = 0;
        lowSpeechLevel = Infinity;
        highSpeechLevel = 0;
      }
      if (voiceBandFraction >= 0.35) {
        lastSpeech = now;
        speechMs += elapsed;
        lowSpeechLevel = Math.min(lowSpeechLevel, rms);
        highSpeechLevel = Math.max(highSpeechLevel, rms);
        detected = speechMs >= 140 && highSpeechLevel >= lowSpeechLevel * 1.25;
      } else if (!speechMs) {
        noiseFloor += (Math.min(rms, threshold) - noiseFloor) * (rms < noiseFloor ? 0.06 : 0.01);
      }
    }

    const level = Math.max(0, Math.min(100, (20 * Math.log10(Math.max(rms, 0.0001)) + 78) * 1.65));
    maxRms = Math.max(maxRms, rms);
    maxPeak = Math.max(maxPeak, peak);
    displayedLevel = level >= displayedLevel ? level : displayedLevel * 0.78 + level * 0.22;
    onLevel(Math.round(displayedLevel), detected, { audioMs, inputDetected });
    if (now - lastReadingAt >= 250) {
      lastReadingAt = now;
      reportReading(rms, peak, threshold);
    }
    frame = window.requestAnimationFrame(sample);
  };

  function syncMeter() {
    if (stopped) return;
    if (context.state === 'closed') {
      onError('The browser closed audio processing. Click Retry Mic.');
      return;
    }
    if (document.hidden) {
      window.clearTimeout(resumeTimer);
      resumeTimer = undefined;
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
      lastSpeech = 0;
      displayedLevel = 0;
      onLevel(0, detected, { audioMs, inputDetected });
      reportReading(0, 0, Math.max(0.00032, noiseFloor * 2.3));
      return;
    }
    if (context.state === 'running') {
      window.clearTimeout(resumeTimer);
      resumeTimer = undefined;
      if (analyser && !frame) frame = window.requestAnimationFrame(sample);
      return;
    }
    lastFrame = 0;
    if (track && resumeTimer === undefined) {
      resumeTimer = window.setTimeout(() => {
        resumeTimer = undefined;
        if (!stopped && !document.hidden && context.state !== 'running') {
          onError('Audio processing did not start. Click Retry Mic to resume it.');
        }
      }, 3000);
    }
    if (!resumePending) {
      resumePending = true;
      void context.resume().then(() => {
        resumePending = false;
        if (context.state === 'running') syncMeter();
      }).catch(() => {
        resumePending = false;
        if (!stopped && !document.hidden) onError('The browser could not resume audio processing. Click Retry Mic.');
      });
    }
  }

  context.addEventListener('statechange', syncMeter);
  document.addEventListener('visibilitychange', syncMeter);
  window.addEventListener('focus', syncMeter);
  syncMeter();

  return {
    attach(stream: MediaStream, input: MediaStreamTrack) {
      track = input;
      source = context.createMediaStreamSource(stream);
      analyser = context.createAnalyser();
      analyser.fftSize = samples.length;
      analyser.smoothingTimeConstant = 0.25;
      silentOutput = context.createGain();
      silentOutput.gain.value = 0;
      source.connect(analyser);
      analyser.connect(silentOutput);
      silentOutput.connect(context.destination);
      reportReading(0, 0, Math.max(0.00032, noiseFloor * 2.3));
      syncMeter();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(resumeTimer);
      context.removeEventListener('statechange', syncMeter);
      document.removeEventListener('visibilitychange', syncMeter);
      window.removeEventListener('focus', syncMeter);
      source?.disconnect();
      analyser?.disconnect();
      silentOutput?.disconnect();
      void context.close().catch(() => {});
    },
  };
}
