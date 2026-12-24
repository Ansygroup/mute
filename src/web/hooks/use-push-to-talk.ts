import { useCallback, useEffect, useRef, useState } from 'react';
import { pushToTalkError, pushToTalkFailed, pushToTalkWindow } from '../lib/push-to-talk';

export type PushToTalkState = 'idle' | 'requesting' | 'recording' | 'stopping' | 'failed';

interface Session {
  id: string;
  windowMs: number;
  startedAt: number;
  recorder: MediaRecorder;
  stream: MediaStream;
  sent: number;
  sending: Promise<void>;
  windowEnded: Promise<void>;
  stopped: boolean;
}

function encode(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let index = 0; index < view.length; index += 0x8000)
    binary += String.fromCharCode(...view.subarray(index, index + 0x8000));
  return btoa(binary);
}

/**
 * Push to talk: hold the button, speak, and the words land in the draft as they are heard.
 * One session at a time; the button reports the session it already has instead of opening another.
 */
export type PushToTalkAvailability = 'checking' | 'available' | 'unavailable';

export function usePushToTalk({ onText }: { onText(text: string): void }) {
  // `checking` is not `unavailable`: the button is disabled in both, but only one of them means
  // this machine cannot dictate, and a person who meets a disabled control is owed that difference.
  const [availability, setAvailability] = useState<PushToTalkAvailability>('checking');
  const available = availability === 'available';
  const [state, setState] = useState<PushToTalkState>('idle');
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const session = useRef<Session | null>(null);
  const heard = useRef(onText);
  heard.current = onText;

  useEffect(() => {
    let live = true;
    void fetch('/api/transcription/status')
      .then(async (response) =>
        response.ok ? ((await response.json()) as { enabled?: boolean }) : {},
      )
      .then((body) => {
        if (live) setAvailability(body.enabled ? 'available' : 'unavailable');
      })
      .catch(() => {
        if (live) setAvailability('unavailable');
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (state !== 'recording') return;
    const timer = window.setInterval(() => {
      const current = session.current;
      if (current) setSeconds(Math.floor((Date.now() - current.startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [state]);

  const finish = useCallback(async () => {
    const current = session.current;
    if (!current || current.stopped) return;
    current.stopped = true;
    setState('stopping');
    if (current.recorder.state !== 'inactive') current.recorder.stop();
    await current.windowEnded;
    for (const track of current.stream.getTracks()) track.stop();
    await current.sending.catch(() => {});
    await fetch(`/api/transcription/sessions/${current.id}/stop`, { method: 'POST' }).catch(
      () => {},
    );
    session.current = null;
    setSeconds(0);
    setState('idle');
  }, []);

  const send = useCallback(async (current: Session, blob: Blob) => {
    if (!blob.size) return;
    const at = Date.now() - current.startedAt;
    const window = pushToTalkWindow(at, current.windowMs, current.sent);
    if (window.endMs <= window.startMs) return;
    current.sent += 1;
    const body = {
      audio: encode(await blob.arrayBuffer()),
      mimeType: blob.type || 'audio/webm',
      startMs: window.startMs,
      endMs: window.endMs,
    };
    try {
      const response = await fetch(`/api/transcription/sessions/${current.id}/chunks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = (await response.json()) as { line?: { text?: string } | null; error?: string };
      if (!response.ok) {
        const detail = typeof result.error === 'string' ? result.error : '';
        setError(detail || pushToTalkFailed);
        return;
      }
      const text = result.line?.text?.trim();
      if (text) heard.current(text);
    } catch {
      setError(pushToTalkFailed);
    }
  }, []);

  const start = useCallback(async () => {
    if (session.current || state === 'requesting' || state === 'stopping') return;
    if (!available) return;
    setError('');
    setState('requesting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (failure) {
      setError(pushToTalkError(failure));
      setState('failed');
      return;
    }
    let created: { id: string; windowMs: number };
    try {
      const response = await fetch('/api/transcription/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!response.ok) throw new Error('session');
      created = (await response.json()) as { id: string; windowMs: number };
    } catch {
      for (const track of stream.getTracks()) track.stop();
      setError(pushToTalkFailed);
      setState('failed');
      return;
    }
    const current: Session = {
      id: created.id,
      windowMs: Math.max(500, created.windowMs),
      startedAt: Date.now(),
      recorder: new MediaRecorder(stream),
      stream,
      sent: 0,
      sending: Promise.resolve(),
      windowEnded: Promise.resolve(),
      stopped: false,
    };
    // One recorder per window. A timeslice blob after the first lacks the file header.
    const window_ = () => {
      const recorder = new MediaRecorder(stream);
      current.recorder = recorder;
      recorder.ondataavailable = (event) => {
        current.sending = current.sending.then(() => send(current, event.data));
      };
      // MediaRecorder dispatches its last data event before stop, not when stop() returns.
      current.windowEnded = new Promise<void>((resolve) => {
        recorder.onstop = () => {
          resolve();
          if (!current.stopped) window_();
        };
      });
      recorder.start();
      window.setTimeout(() => {
        if (recorder.state === 'recording') recorder.stop();
      }, current.windowMs);
    };
    session.current = current;
    window_();
    setSeconds(0);
    setState('recording');
  }, [available, send, state]);

  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') void finish();
    };
    const leaving = () => void finish();
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', leaving);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', leaving);
      void finish();
    };
  }, [finish]);

  return {
    available,
    availability,
    state,
    error,
    seconds,
    start,
    stop: finish,
    recording: state === 'recording',
  };
}
