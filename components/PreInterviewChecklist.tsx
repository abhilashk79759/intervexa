'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, Wifi, PanelTop, Check, ArrowRight, AlertCircle, AudioLines, Clock, Headphones, Laptop, MessageSquare, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { useBrowserOnline, useVoiceProfileName } from '@/components/voice/VoiceInterviewView';
import CandidateNameField from '@/components/voice/CandidateNameField';
import { useQualifiedCandidateName } from '@/components/coding/CandidateCodingGate';
import { useAuth } from '@/context/AuthContext';
import { unlockPersistentInterviewAudio } from '@/services/vapiService';
import { getLiveAudioTrack, releaseMicrophoneStream } from '@/services/microphoneCapture';
import { createMicrophoneTestMeter, MICROPHONE_TEST_ERRORS, microphoneInputConstraints, microphoneTestError, type MicrophoneReading } from '@/services/microphoneTest';

import { SAMPLE_CANDIDATE_PROFILE } from '@/config/candidateProfile';
export { SAMPLE_CANDIDATE_PROFILE };

interface PreInterviewChecklistProps {
  onReady: (candidateInfo: {
    fullname: string;
    email?: string;
    sampleIntroduction?: string;
    inputMode?: 'voice' | 'text';
  }, stream: MediaStream) => Promise<boolean | void> | boolean | void;
  jobPosition: string;
  duration: string;
}

export default function PreInterviewChecklist({
  onReady,
  jobPosition,
  duration,
}: PreInterviewChecklistProps) {
  const { user } = useAuth();
  const qualifiedName = useQualifiedCandidateName();
  const profileName = useVoiceProfileName();
  const initialName = qualifiedName || profileName;
  const [fullname, setFullname] = useState(initialName);
  const nameEdited = useRef(false);
  useEffect(() => {
    if (!nameEdited.current) setFullname(initialName);
  }, [initialName]);
  const [isSampleSelected, setIsSampleSelected] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [micStatus, setMicStatus] = useState<'idle' | 'requesting' | 'listening' | 'quiet' | 'signal' | 'passed' | 'error'>('idle');
  const [micErrorMessage, setMicErrorMessage] = useState<string | null>(null);
  const [levelPercent, setLevelPercent] = useState(0);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [microphonePermission, setMicrophonePermission] = useState<PermissionState | 'unknown'>('unknown');
  const [diagnosticsEnabled, setDiagnosticsEnabled] = useState(false);
  const [microphoneReading, setMicrophoneReading] = useState<MicrophoneReading>();
  const testedDeviceId = useRef('');
  const testGeneration = useRef(0);
  const disposeTest = useRef<(() => void) | null>(null);
  const requestingMic = useRef(false);
  const startingInterview = useRef(false);

  const networkOk = useBrowserOnline();
  const [quietConfirmed, setQuietConfirmed] = useState(false);
  const [browserOk, setBrowserOk] = useState<boolean | null>(null);

  const refreshInputs = useCallback(async () => {
    try {
      const inputs = await navigator.mediaDevices?.enumerateDevices();
      if (inputs) setDevices(inputs.filter(device =>
        device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications'
      ));
    } catch (error) {
      if (process.env.NODE_ENV === 'development') console.debug('[Microphone test] Input enumeration failed', error);
    }
  }, []);

  useEffect(() => {
    setBrowserOk(window.isSecureContext && typeof window.RTCPeerConnection === 'function' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function' && ('AudioContext' in window || 'webkitAudioContext' in window));
    setDiagnosticsEnabled(new URLSearchParams(window.location.search).get('micDiagnostics') === '1');
    void refreshInputs();
    let active = true;
    let permission: PermissionStatus | undefined;
    const syncPermission = () => { if (active && permission) setMicrophonePermission(permission.state); };
    void navigator.permissions?.query({ name: 'microphone' as PermissionName }).then(result => {
      if (!active) return;
      permission = result;
      syncPermission();
      result.addEventListener('change', syncPermission);
      if (result.state === 'granted') void refreshInputs();
    }).catch(() => {});
    navigator.mediaDevices?.addEventListener('devicechange', refreshInputs);
    return () => {
      active = false;
      permission?.removeEventListener('change', syncPermission);
      navigator.mediaDevices?.removeEventListener('devicechange', refreshInputs);
    };
  }, [refreshInputs]);

  const handleLoadSampleProfile = () => {
    setFullname(SAMPLE_CANDIDATE_PROFILE.fullname);
    setIsSampleSelected(true);
    toast.success('Loaded sample candidate profile: Abhilash');
  };

  const handleClearSampleProfile = () => {
    setFullname('');
    setIsSampleSelected(false);
  };

  const resetMicrophoneTest = useCallback(() => {
    testGeneration.current += 1;
    disposeTest.current?.();
    disposeTest.current = null;
  }, []);

  useEffect(() => resetMicrophoneTest, [resetMicrophoneTest]);

  const testMicrophone = async (deviceId = selectedDeviceId) => {
    if (requestingMic.current || startingInterview.current) return;
    resetMicrophoneTest();
    const generation = testGeneration.current;
    const isCurrent = () => testGeneration.current === generation;
    setMicStatus('requesting');
    setMicErrorMessage(null);
    setLevelPercent(0);
    setMicrophoneReading(undefined);
    setDeviceName('');
    testedDeviceId.current = '';

    const fail = (message: string) => {
      if (!isCurrent()) return;
      resetMicrophoneTest();
      setLevelPercent(0);
      setMicStatus('error');
      setMicErrorMessage(message);
    };
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      fail(MICROPHONE_TEST_ERRORS.unsupported);
      return;
    }

    requestingMic.current = true;
    let stream: MediaStream | null = null;
    let track: MediaStreamTrack | undefined;
    let reportedStatus = 'listening';
    const onEnded = () => {
      if (diagnosticsEnabled) setMicrophoneReading(reading => reading && { ...reading, trackState: 'ended', rms: 0, peak: 0 });
      fail(deviceId ? MICROPHONE_TEST_ERRORS.deviceUnavailable : MICROPHONE_TEST_ERRORS.unavailable);
    };
    const logDiagnostics = diagnosticsEnabled || process.env.NODE_ENV === 'development';
    let lastLog = -Infinity;
    try {
      const meter = createMicrophoneTestMeter((level, detected, progress) => {
        if (!isCurrent()) return;
        setLevelPercent(level);
        const nextStatus = detected ? 'passed' : progress.audioMs < 8000 ? 'listening' : progress.inputDetected ? 'signal' : 'quiet';
        if (reportedStatus !== nextStatus) {
          reportedStatus = nextStatus;
          setMicStatus(nextStatus);
        }
      }, fail, logDiagnostics ? reading => {
        if (!isCurrent()) return;
        if (diagnosticsEnabled) setMicrophoneReading(reading);
        const now = performance.now();
        if (now - lastLog >= 1000) {
          lastLog = now;
          console.debug('[Microphone test] Audio samples', { input: track?.label, ...reading });
        }
      } : undefined);
      if (!meter) {
        fail(MICROPHONE_TEST_ERRORS.unsupported);
        return;
      }
      disposeTest.current = () => {
        track?.removeEventListener('ended', onEnded);
        meter.stop();
        releaseMicrophoneStream(stream);
      };

      stream = await navigator.mediaDevices.getUserMedia(microphoneInputConstraints(deviceId));
      if (!isCurrent()) {
        releaseMicrophoneStream(stream);
        return;
      }
      track = getLiveAudioTrack(stream);
      const actualDeviceId = track.getSettings().deviceId;
      if (deviceId && actualDeviceId && actualDeviceId !== deviceId) {
        fail(MICROPHONE_TEST_ERRORS.deviceUnavailable);
        return;
      }
      testedDeviceId.current = actualDeviceId === 'default' || actualDeviceId === 'communications' ? deviceId : actualDeviceId || deviceId;
      setMicrophonePermission('granted');
      setDeviceName(track.label);
      if (logDiagnostics) console.debug('[Microphone test] Browser granted capture', { input: track.label, readyState: track.readyState, enabled: track.enabled, muted: track.muted });
      void refreshInputs();
      track.addEventListener('ended', onEnded);
      meter.attach(stream, track);
      if (isCurrent()) setMicStatus('listening');
    } catch (error) {
      const message = microphoneTestError(error);
      if (isCurrent() && message === MICROPHONE_TEST_ERRORS.denied) setMicrophonePermission('denied');
      if (logDiagnostics) console.debug('[Microphone test] Capture failed', error);
      fail(message);
    } finally {
      requestingMic.current = false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (startingInterview.current || requestingMic.current) return;
    if (!fullname.trim()) {
      toast.error('Please enter your full name');
      return;
    }
    if (micStatus !== 'passed') {
      toast.error('Finish the microphone test by speaking aloud until the meter shows Audio detected.');
      return;
    }
    if (!quietConfirmed) {
      toast.error('Please confirm you are in a quiet environment');
      return;
    }

    unlockPersistentInterviewAudio();
    startingInterview.current = true;
    setIsSubmitting(true);
    resetMicrophoneTest();
    const generation = testGeneration.current;
    setLevelPercent(0);
    let interviewStream: MediaStream | null = null;
    try {
      // Pass one fresh interview stream after stopping the separate test stream.
      interviewStream = await navigator.mediaDevices.getUserMedia(microphoneInputConstraints(testedDeviceId.current));
      if (generation !== testGeneration.current) {
        releaseMicrophoneStream(interviewStream);
        return;
      }
      const track = getLiveAudioTrack(interviewStream);
      const actualDeviceId = track.getSettings().deviceId;
      if (testedDeviceId.current && actualDeviceId && actualDeviceId !== testedDeviceId.current) {
        releaseMicrophoneStream(interviewStream);
        setMicStatus('error');
        setMicErrorMessage(MICROPHONE_TEST_ERRORS.deviceUnavailable);
        return;
      }
      const result = await onReady({
        fullname: fullname.trim(),
        email: user?.email || undefined,
        sampleIntroduction: isSampleSelected ? SAMPLE_CANDIDATE_PROFILE.sampleIntroduction : undefined,
        inputMode: 'voice',
      }, interviewStream);
      if (result === false) {
        releaseMicrophoneStream(interviewStream);
        if (generation !== testGeneration.current) return;
        setMicStatus('error');
        setMicErrorMessage('The interview could not start with the current microphone. Test the microphone again.');
      }
    } catch (error) {
      releaseMicrophoneStream(interviewStream);
      if (generation === testGeneration.current) {
        setMicStatus('error');
        setMicErrorMessage(microphoneTestError(error));
      }
    } finally {
      startingInterview.current = false;
      if (generation === testGeneration.current) setIsSubmitting(false);
    }
  };

  const microphoneActionLabel = micStatus === 'requesting' ? 'Testing...'
    : micStatus === 'idle' ? 'Test Mic' : micStatus === 'passed' ? 'Test Again'
      : micStatus === 'listening' || micStatus === 'signal' ? 'Restart Test' : 'Retry Mic';
  const microphoneInstructions = {
    idle: 'Click to test your microphone.',
    requesting: 'Requesting microphone permission...',
    listening: 'Microphone connected. Speak to test.',
    quiet: 'No voice detected. Please speak clearly.',
    signal: 'Sound is reaching your microphone. Speak a short sentence to finish the test.',
    passed: 'Voice detected – Microphone working!',
    error: micErrorMessage,
  }[micStatus];

  return (
    <>
      <section className="voice-setup-hero">
        <div>
          <span className="voice-chip"><Mic size={17} />Voice Interview Setup</span>
          <h1>{jobPosition}</h1>
          <p>Set up your AI voice interview and get realistic interview experience.</p>
          <div className="voice-setup-tags">
            <span className="voice-chip"><Clock size={16} />Duration: {duration}</span>
            <span className="voice-chip"><AudioLines size={16} />Two-Way AI Voice Interview</span>
          </div>
        </div>
        <div className="voice-setup-art" aria-hidden="true">
          <span className="voice-art-audio"><Mic /><AudioLines /></span>
          <Laptop className="voice-art-laptop" strokeWidth={1.45} />
          <UserRound className="voice-art-user" />
          <span className="voice-art-message"><MessageSquare /></span>
        </div>
      </section>

      <form onSubmit={handleSubmit} className="voice-setup-form">
        <section className="voice-setup-card" aria-labelledby="candidate-details-title">
          <div className="voice-section-head">
            <h2 id="candidate-details-title"><UserRound />Candidate Details</h2>
            {!qualifiedName && <button type="button" className="voice-sample-button" onClick={() => {
              nameEdited.current = true;
              if (isSampleSelected) handleClearSampleProfile();
              else handleLoadSampleProfile();
            }}>{isSampleSelected ? 'Clear Sample Profile' : 'Use Sample Profile (Abhilash)'}</button>}
          </div>
          <CandidateNameField value={fullname} readOnly={Boolean(qualifiedName)} onChange={value => {
            nameEdited.current = true;
            setFullname(value);
            if (isSampleSelected && value !== SAMPLE_CANDIDATE_PROFILE.fullname) setIsSampleSelected(false);
          }} />
          {isSampleSelected && (
            <div className="voice-sample-details">
              <p><strong>Background</strong> {SAMPLE_CANDIDATE_PROFILE.education}</p>
              <p><strong>Projects</strong> {SAMPLE_CANDIDATE_PROFILE.projects}</p>
            </div>
          )}
        </section>

        <section className="voice-setup-card voice-check-card" aria-labelledby="audio-check-title">
          <h2 id="audio-check-title"><Headphones />Audio &amp; Environment Check</h2>
          <div className="voice-checks">
            <div className="voice-check-row">
              <span className="voice-check-icon"><Mic /></span>
              <div>
                <h3>Microphone Access</h3>
                <p role={micStatus === 'error' ? 'alert' : 'status'}>{microphoneInstructions}</p>
              </div>
              <button type="button" className="voice-mic" onClick={() => void testMicrophone()} disabled={micStatus === 'requesting' || isSubmitting}>
                <Mic size={17} />
                {microphoneActionLabel}
              </button>
            </div>
            {(devices.length > 1 || selectedDeviceId) && <div className="voice-meter-row">
              <label htmlFor="voice-microphone-input">Microphone input</label>
              <select id="voice-microphone-input" className="w-full rounded-md border border-slate-300 bg-white px-2 py-1"
                value={selectedDeviceId} disabled={micStatus === 'requesting' || isSubmitting}
                onChange={event => {
                  const id = event.target.value;
                  setSelectedDeviceId(id);
                  void testMicrophone(id);
                }}>
                <option value="">System default</option>
                {selectedDeviceId && !devices.some(device => device.deviceId === selectedDeviceId) &&
                  <option value={selectedDeviceId} disabled>Unavailable input</option>}
                {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}
              </select>
            </div>}
            <div className="voice-meter-row">
              <span>Live microphone level</span>
              <div className="voice-meter" role="meter" aria-label="Live microphone input level"
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={levelPercent}>
                <span style={{ width: levelPercent + '%' }} />
              </div>
              <small>{micStatus === 'passed' ? 'Audio detected' : micStatus === 'quiet' ? 'No sound detected'
                : micStatus === 'signal' ? 'Sound detected' : micStatus === 'listening' ? 'Speak to test' : 'Waiting for microphone'}</small>
            </div>
            {micStatus === 'passed' && <p className="voice-chip my-2"><Check size={16} />Microphone Test Successful</p>}
            {micStatus === 'quiet' && <p className="voice-check-error"><AlertCircle size={16} />Check that your microphone is unmuted and selected in Windows Sound &gt; Input. Then speak again or click Retry Mic.</p>}
            {diagnosticsEnabled && <details open className="voice-notice text-sm">
              <summary>Microphone diagnostics</summary>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
                <dt>Selected input</dt><dd>{deviceName || devices.find(device => device.deviceId === selectedDeviceId)?.label || 'System default'}</dd>
                <dt>Browser permission</dt><dd>{microphonePermission}</dd>
                <dt>Audio track</dt><dd>{microphoneReading ? `${microphoneReading.trackState} · ${microphoneReading.enabled ? 'enabled' : 'disabled'} · ${microphoneReading.muted ? 'muted' : 'unmuted'}` : '—'}</dd>
                <dt>AudioContext</dt><dd>{microphoneReading?.audioContext ?? '—'}</dd>
                <dt>RMS</dt><dd>{microphoneReading?.rms.toFixed(6) ?? '—'}</dd>
                <dt>Peak</dt><dd>{microphoneReading?.peak.toFixed(6) ?? '—'}</dd>
                <dt>Highest RMS / peak</dt><dd>{microphoneReading ? `${microphoneReading.maxRms.toFixed(6)} / ${microphoneReading.maxPeak.toFixed(6)}` : '—'}</dd>
                <dt>Speech threshold</dt><dd>{microphoneReading?.threshold.toFixed(6) ?? '—'}</dd>
                <dt>Voice detected</dt><dd>{microphoneReading?.voiceDetected ? 'YES' : 'NO'}</dd>
              </dl>
            </details>}
            <div className="voice-check-row">
              <span className="voice-check-icon"><Wifi /></span>
              <div><h3>Stable Network</h3><p>Check your internet connection for a smooth interview.</p></div>
              <span className="voice-chip" data-ready={networkOk === true}>{networkOk && <Check size={16} />}{networkOk === null ? 'Checking...' : networkOk ? 'Connected' : 'Disconnected'}</span>
            </div>
            <div className="voice-check-row">
              <span className="voice-check-icon"><PanelTop /></span>
              <div><h3>Audio Browser Compatibility</h3><p>{browserOk === true ? 'WebRTC, microphone capture, and Web Audio ready.' : browserOk === null ? 'Checking browser audio support.' : 'Requires a secure context with WebRTC, microphone capture, and Web Audio.'}</p></div>
              <span className="voice-chip" data-ready={browserOk === true}>{browserOk && <Check size={16} />}{browserOk === null ? 'Checking...' : browserOk ? 'Compatible' : 'Unsupported'}</span>
            </div>
          </div>
          <label className="voice-quiet">
            <input type="checkbox" checked={quietConfirmed} onChange={(e) => setQuietConfirmed(e.target.checked)} />
            <span><strong>I am in a quiet environment without background noise.</strong><small>Headphones are recommended for a natural two-way conversation.</small></span>
          </label>
        </section>

        <button type="submit" className="voice-begin" disabled={isSubmitting}>
          <Mic size={21} />{isSubmitting ? 'Starting Interview...' : 'Begin Voice Interview'}<ArrowRight size={21} />
        </button>
      </form>
    </>
  );
}
