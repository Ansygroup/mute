import { useCallback, useEffect, useRef, useState } from 'react';
import {
  TranscriptEventReader,
  transcriptClock,
  type TranscriptLine,
} from '../../shared/live-transcription';
import { apiResponse, apiStream, errorMessage, post } from '../lib/api';
import { Button, Notice } from './ui';
import './live-transcription.css';

interface Session {
  id: string;
  title: string;
  startedAt: string;
  windowMs: number;
  overlapMs: number;
  maxSessionMs: number;
}

function recorderType() {
  return MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm';
}

async function base64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step)
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  return btoa(binary);
}

export function LiveTranscription() {
  const [session, setSession] = useState<Session | null>(null);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [phase, setPhase] = useState<'idle' | 'starting' | 'listening' | 'stopping'>('idle');
  const [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const microphone = useRef<MediaStream | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);
  const uploads = useRef<Promise<void>>(Promise.resolve());
  const began = useRef(0);
  const supported =
    typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  const release = useCallback(() => {
    unsubscribe.current?.();
    unsubscribe.current = null;
    recorder.current = null;
    for (const track of microphone.current?.getTracks() ?? []) track.stop();
    microphone.current = null;
  }, []);

  useEffect(() => release, [release]);

  const stop = useCallback(async () => {
    if (!session) return;
    setPhase('stopping');
    if (recorder.current?.state === 'recording') recorder.current.stop();
    release();
    try {
      await uploads.current;
      await post(`/api/transcription/sessions/${session.id}/stop`);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPhase('idle');
    }
  }, [release, session]);

  const begin = useCallback(async () => {
    setError('');
    setPhase('starting');
    try {
      const created = await post<Session>('/api/transcription/sessions');
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      microphone.current = media;
      began.current = Date.now();
      setSession(created);
      setLines([]);
      const capture = new MediaRecorder(media, { mimeType: recorderType() });
      recorder.current = capture;
      let cursor = 0;
      capture.ondataavailable = (event) => {
        if (!event.data.size) return;
        const startMs = cursor;
        const endMs = Math.max(startMs + created.windowMs, Date.now() - began.current);
        cursor = Math.max(startMs, endMs - created.overlapMs);
        uploads.current = uploads.current
          .then(async () => {
            await post(`/api/transcription/sessions/${created.id}/chunks`, {
              audio: await base64(event.data),
              mimeType: event.data.type || 'audio/webm',
              startMs,
              endMs,
            });
          })
          .catch((failure) => setError(errorMessage(failure)));
      };
      capture.start(created.windowMs);
      const controller = new AbortController();
      unsubscribe.current = () => controller.abort();
      void apiStream(
        `/api/transcription/sessions/${created.id}/events`,
        { signal: controller.signal },
        async (body, signal) => {
          const reader = body.getReader();
          const events = new TranscriptEventReader();
          const decoder = new TextDecoder();
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) return;
              for (const event of events.push(decoder.decode(value, { stream: true }))) {
                if (event.type === 'line')
                  setLines((current) =>
                    current.some((line) => line.index === event.line.index)
                      ? current
                      : [...current, event.line],
                  );
                if (event.type === 'status' && event.state === 'stopped') return;
                if (event.type === 'error') setError(event.message);
              }
            }
          } catch (failure) {
            if (!signal?.aborted) setError(errorMessage(failure));
          }
        },
      ).catch((failure) => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
      setPhase('listening');
    } catch (failure) {
      setError(errorMessage(failure));
      release();
      setPhase('idle');
    }
  }, [release]);

  const download = useCallback(async () => {
    if (!session) return;
    try {
      const response = await apiResponse(`/api/transcription/sessions/${session.id}/notes.md`);
      const markdown = await response.text();
      const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${session.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}.md`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }, [session]);

  return (
    <section className="live-transcription" aria-label="Live transcription">
      <header className="live-transcription-header">
        <div>
          <h2>Live transcription</h2>
          <p className="field-hint">
            Speech is transcribed while you talk and saved as a Markdown note. Nothing is recorded
            after you stop.
          </p>
        </div>
        <div className="live-transcription-actions">
          {phase === 'idle' ? (
            <Button onClick={begin} disabled={!supported}>
              Start listening
            </Button>
          ) : (
            <Button onClick={stop} disabled={phase !== 'listening'}>
              {phase === 'listening' ? 'Stop and save' : 'Working...'}
            </Button>
          )}
          <Button variant="ghost" onClick={download} disabled={!lines.length}>
            Download note
          </Button>
        </div>
      </header>
      {!supported && (
        <Notice kind="info">This browser cannot record audio, so live transcription is off.</Notice>
      )}
      {error && <Notice>{error}</Notice>}
      {lines.length ? (
        <ol className="live-transcription-lines">
          {lines.map((line) => (
            <li key={line.index}>
              <time>{transcriptClock(line.startMs)}</time>
              <p>{line.text}</p>
            </li>
          ))}
        </ol>
      ) : (
        <p className="live-transcription-empty">
          {phase === 'listening'
            ? 'Listening. Words appear here as they are recognized.'
            : 'Start listening to see the transcript build up.'}
        </p>
      )}
    </section>
  );
}
