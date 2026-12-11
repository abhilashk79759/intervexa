import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLiveAudioTrack, requestUsableMicrophoneStream } from '../services/microphoneCapture';

function createTrack(overrides: Record<string, any> = {}) {
  return {
    readyState: 'live',
    enabled: true,
    muted: false,
    stop: vi.fn(),
    ...overrides,
  };
}

function createStream(track?: ReturnType<typeof createTrack>) {
  const tracks = track ? [track] : [];
  return {
    getAudioTracks: () => tracks,
    getTracks: () => tracks,
  } as unknown as MediaStream;
}

afterEach(() => vi.unstubAllGlobals());

describe('shared microphone capture', () => {
  it('requests the browser default microphone and accepts a live track even while muted', async () => {
    const track = createTrack({ muted: true });
    const stream = createStream(track);
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });

    await expect(requestUsableMicrophoneStream()).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(getLiveAudioTrack(stream)).toBe(track);
  });

  it('releases a stream without an audio track', async () => {
    const track = createTrack();
    const stream = createStream();
    (stream.getTracks as any) = () => [track];
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });

    await expect(requestUsableMicrophoneStream()).rejects.toThrow('no live audio track');
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('releases a stream whose audio track has ended', async () => {
    const track = createTrack({ readyState: 'ended' });
    const stream = createStream(track);
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });

    await expect(requestUsableMicrophoneStream()).rejects.toThrow('no live audio track');
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('rejects and releases a disabled track', async () => {
    const track = createTrack({ enabled: false });
    const stream = createStream(track);
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });

    await expect(requestUsableMicrophoneStream()).rejects.toThrow('audio track is disabled');
    expect(track.stop).toHaveBeenCalledOnce();
  });
});
