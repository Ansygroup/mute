import { useEffect, useRef, useState } from 'react';
import { api, apiResponse, errorMessage } from '../lib/api';
import { Button, Notice } from './ui';
import './receptionist-demo.css';

interface DemoView {
  enabled: boolean;
  sample: true;
  business?: { name: string; address?: string };
  greeting?: string;
  listen: boolean;
  speak: boolean;
}

interface Turn {
  role: 'caller' | 'receptionist';
  text: string;
  handoff?: boolean;
}

interface Answer {
  question: string;
  text: string;
  handoff: boolean;
}

const suggestions = [
  'What are your hours on Saturday?',
  'How much is teeth whitening?',
  'Where are you located?',
  'Can I talk to someone?',
];

export function ReceptionistDemo({ onClose }: { onClose(): void }) {
  const [view, setView] = useState<DemoView | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'asking' | 'listening' | 'recording' | null>(null);
  const [error, setError] = useState('');
  const [voiceReplies, setVoiceReplies] = useState(true);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const audio = useRef<HTMLAudioElement | null>(null);
  const log = useRef<HTMLOListElement | null>(null);
  const microphone =
    typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

  useEffect(() => {
    let active = true;
    api<DemoView>('/api/receptionist-demo')
      .then((value) => {
        if (!active) return;
        setView(value);
        if (value.greeting) setTurns([{ role: 'receptionist', text: value.greeting }]);
      })
      .catch((reason) => active && setError(errorMessage(reason)));
    return () => {
      active = false;
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
      audio.current?.pause();
    };
  }, []);

  useEffect(() => {
    log.current?.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }, [turns]);

  async function speak(text: string) {
    if (!view?.speak || !voiceReplies) return;
    try {
      const response = await apiResponse('/api/receptionist-demo/speak', {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      const url = URL.createObjectURL(await response.blob());
      audio.current?.pause();
      audio.current = new Audio(url);
      audio.current.onended = () => URL.revokeObjectURL(url);
      await audio.current.play();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  function answered(answer: Answer) {
    setTurns((current) => [
      ...current,
      { role: 'caller', text: answer.question },
      { role: 'receptionist', text: answer.text, handoff: answer.handoff },
    ]);
    void speak(answer.text);
  }

  async function ask(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    setBusy('asking');
    setError('');
    try {
      answered(
        await api<Answer>('/api/receptionist-demo/ask', {
          method: 'POST',
          body: JSON.stringify({ text: question }),
        }),
      );
      setDraft('');
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(null);
    }
  }

  async function startRecording() {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const next = new MediaRecorder(stream);
      chunks.current = [];
      next.ondataavailable = (event) => event.data.size && chunks.current.push(event.data);
      next.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        void send(new Blob(chunks.current, { type: next.mimeType || 'audio/webm' }));
      };
      recorder.current = next;
      next.start();
      setBusy('recording');
    } catch {
      setError('Allow microphone access, or type your question instead.');
    }
  }

  async function send(recording: Blob) {
    setBusy('listening');
    try {
      const body = new FormData();
      body.append('file', recording, 'question.webm');
      answered(await api<Answer>('/api/receptionist-demo/listen', { method: 'POST', body }));
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(null);
    }
  }

  const name = view?.business?.name ?? 'Receptionist demo';
  return (
    <aside className="receptionist-demo" aria-label={`${name} voice receptionist demo`}>
      <header className="receptionist-demo-header">
        <div>
          <p className="receptionist-demo-tag">Demo · sample business</p>
          <h3>{name}</h3>
          {view?.business?.address && <p className="field-hint">{view.business.address}</p>}
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </header>
      {view && !view.enabled ? (
        <Notice kind="info">
          The receptionist demo is off. Start Mute with MUTE_RECEPTIONIST_DEMO=on to try it.
        </Notice>
      ) : (
        <>
          <ol ref={log} className="receptionist-demo-log" aria-live="polite">
            {turns.map((turn, index) => (
              <li key={index} className={`receptionist-demo-turn ${turn.role}`}>
                <span className="receptionist-demo-speaker">
                  {turn.role === 'caller' ? 'You' : 'Assistant'}
                </span>
                <p>{turn.text}</p>
                {turn.handoff && (
                  <span className="receptionist-demo-handoff">Passed to the team</span>
                )}
              </li>
            ))}
            {busy === 'asking' || busy === 'listening' ? (
              <li className="receptionist-demo-turn receptionist pending">
                <span className="receptionist-demo-speaker">Assistant</span>
                <p>{busy === 'listening' ? 'Listening back…' : 'Checking the business facts…'}</p>
              </li>
            ) : null}
          </ol>
          <div className="receptionist-demo-suggestions">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void ask(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
          <div className="receptionist-demo-input">
            <input
              aria-label="Type a question"
              placeholder="Type a question"
              value={draft}
              maxLength={1000}
              disabled={busy === 'recording'}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void ask(draft);
              }}
            />
            <Button
              type="button"
              disabled={!draft.trim() || Boolean(busy)}
              onClick={() => void ask(draft)}
            >
              Ask
            </Button>
            {view?.listen && microphone && (
              <Button
                type="button"
                variant={busy === 'recording' ? 'default' : 'outline'}
                aria-pressed={busy === 'recording'}
                disabled={Boolean(busy) && busy !== 'recording'}
                onClick={() =>
                  busy === 'recording' ? recorder.current?.stop() : void startRecording()
                }
              >
                {busy === 'recording' ? 'Stop and send' : 'Talk'}
              </Button>
            )}
          </div>
          <label className="receptionist-demo-voice">
            <input
              type="checkbox"
              checked={voiceReplies}
              disabled={!view?.speak}
              onChange={(event) => setVoiceReplies(event.target.checked)}
            />
            {view?.speak ? 'Speak replies aloud' : 'Spoken replies need a voice in Settings, Voice'}
          </label>
          {error && (
            <p className="field-hint" role="alert">
              {error}
            </p>
          )}
          <p className="receptionist-demo-note">
            Answers come only from this sample business’s facts. When the facts don’t cover a
            question, the assistant says so and passes it to the team.
          </p>
        </>
      )}
    </aside>
  );
}
