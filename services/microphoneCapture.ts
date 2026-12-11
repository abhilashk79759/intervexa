/** Browser-default microphone acquisition and real input-level monitoring. */

export function getLiveAudioTrack(stream: MediaStream): MediaStreamTrack {
  if (!stream || typeof stream.getAudioTracks !== 'function') {
    throw new Error('The browser did not return a usable microphone stream.');
  }

  const track = stream.getAudioTracks().find((candidate) => candidate.readyState === 'live');
  if (!track) {
    throw new Error('The default microphone has no live audio track. Check Windows microphone settings and retry.');
  }
  if (!track.enabled) {
    throw new Error('The microphone audio track is disabled. Enable microphone access in Windows settings and retry.');
  }
  // `muted` is a transient source state in browsers. Do not reject a live track
  // here; setup displays its real RMS level and Vapi receives this same track.
  return track;
}

export async function requestUsableMicrophoneStream(): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser does not support microphone capture. Use a current browser over HTTPS.');
  }

  let stream: MediaStream;
  try {
    // Let the browser and Windows choose the current default microphone.
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    console.info('[MIC DIAGNOSTICS] getUserMedia succeeded; browser permission is granted.', {
      audioTrackCount: stream.getAudioTracks().length,
      tracks: stream.getAudioTracks().map((track) => ({
        readyState: track.readyState,
        enabled: track.enabled,
        muted: track.muted,
      })),
    });
  } catch (error: any) {
    console.warn('[MIC DIAGNOSTICS] getUserMedia failed.', {
      permission: error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError' ? 'denied' : 'not-granted',
      errorName: error?.name || 'UnknownError',
    });
    if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
      throw new Error('Microphone permission was denied. Allow access in the browser and Windows Privacy & security > Microphone settings.');
    }
    if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
      throw new Error('No default microphone is available. Check Windows Settings > System > Sound > Input and connect or enable a microphone.');
    }
    if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') {
      throw new Error('Windows could not open the microphone. Check System > Sound > Input and close apps that may be using it.');
    }
    throw error;
  }

  try {
    getLiveAudioTrack(stream);
    return stream;
  } catch (error) {
    releaseMicrophoneStream(stream);
    throw error;
  }
}

export function releaseMicrophoneStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => {
    try {
      track.stop();
    } catch {}
  });
}

/** Continuously report normalized RMS from a real microphone stream. */
export function startMicrophoneLevelMonitor(
  stream: MediaStream,
  onLevel: (rms: number) => void,
  preferredContext?: AudioContext | null,
  onContextError?: (error: Error) => void
): () => void {
  const AudioContextConstructor =
    typeof window !== 'undefined' &&
    (window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!AudioContextConstructor) {
    onContextError?.(new Error('This browser does not support microphone audio metering.'));
    return () => onLevel(0);
  }

  const context = preferredContext || new AudioContextConstructor();
  const ownsContext = !preferredContext;
  let source: MediaStreamAudioSourceNode;
  let analyser: AnalyserNode;
  try {
    console.info('[MIC DIAGNOSTICS] Setup audio meter initialized.', {
      audioContextState: context.state,
      audioTrackCount: stream.getAudioTracks().length,
    });
    source = context.createMediaStreamSource(stream);
    analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
  } catch (error: any) {
    if (ownsContext && context.state !== 'closed') void context.close().catch(() => {});
    onContextError?.(new Error(error?.message || 'Unable to monitor microphone audio.'));
    return () => onLevel(0);
  }

  const samples = new Float32Array(analyser.fftSize);
  let stopped = false;
  let frame = 0;
  const sample = () => {
    if (stopped) return;
    if (context.state !== 'running') {
      frame = window.requestAnimationFrame(sample);
      return;
    }
    if (stream.getAudioTracks().every((track) => track.readyState !== 'live' || !track.enabled)) {
      onLevel(0);
      frame = window.requestAnimationFrame(sample);
      return;
    }

    analyser.getFloatTimeDomainData(samples);
    let sumSquares = 0;
    for (const value of samples) sumSquares += value * value;
    onLevel(Math.sqrt(sumSquares / samples.length));
    frame = window.requestAnimationFrame(sample);
  };

  if (context.state === 'suspended') {
    void context.resume().then(() => {
      console.info('[MIC DIAGNOSTICS] Setup AudioContext resumed.', { audioContextState: context.state });
      sample();
    }).catch((error: any) => {
      console.warn('[MIC DIAGNOSTICS] Setup AudioContext resume failed.', {
        audioContextState: context.state,
        errorName: error?.name || 'AudioContextResumeError',
      });
      onContextError?.(new Error(error?.message || 'AudioContext is suspended. Click Retry Microphone to resume the audio meter.'));
    });
  } else {
    sample();
  }

  return () => {
    stopped = true;
    if (frame) window.cancelAnimationFrame(frame);
    try {
      source.disconnect();
      analyser.disconnect();
    } catch {}
    onLevel(0);
    if (ownsContext && context.state !== 'closed') void context.close().catch(() => {});
  };
}
