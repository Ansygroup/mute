/* Hearing, inside the frame.

   The composer is a frame concern: the circle is the frame's one control, so the
   microphone behind it belongs here rather than borrowed from the app's chat, and the
   architecture map keeps src/frame out of src/web. This is the whole protocol the
   server already speaks to the app's push-to-talk, written once for the frame:

     GET  /api/transcription/status          can this build hear at all
     POST /api/transcription/sessions        open one
     POST /api/transcription/sessions/:id/chunks   one window of audio, as base64
     POST /api/transcription/sessions/:id/stop     close it

   One window at a time, because a timeslice blob after the first lacks the file header
   a decoder needs; each window is its own recorder and its own request. The pure parts
   are exported so they can be tested without a microphone. */

export type Hear = {
  /** Whether this build can hear: the status read, once. */
  status(): Promise<boolean>;
  /** Opens a session and records until stop(). Each heard line arrives as it lands. */
  start(onLine: (text: string) => void): Promise<void>;
  /** Stops recording, waits for the last window to land, and closes the session. */
  stop(): Promise<void>;
};

export const hearBlocked =
  'The microphone is blocked, so the circle cannot record. Allow the microphone for this site in your browser settings, then hold it again.';
export const hearUnavailable =
  'There is no microphone this browser can open. Check that one is connected, then hold the circle again.';
export const hearFailed = 'The recording could not be sent. Hold the circle to try again.';

/** Why a microphone attempt failed, as the owner should read it. */
export function hearError(cause: unknown): string {
  const name = (cause as { name?: string } | undefined)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return hearBlocked;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return hearUnavailable;
  return hearFailed;
}

export type HearWindow = { startMs: number; endMs: number };

/** The slice one chunk covers: the next window, never past the recording. */
export function hearWindow(recordingMs: number, windowMs: number, sent: number): HearWindow {
  const startMs = Math.max(0, sent) * windowMs;
  const endMs = Math.min(Math.max(recordingMs, 0), startMs + windowMs);
  return { startMs, endMs };
}

/** Base64 for the chunk body, in slices so a long window does not blow the argument stack. */
export function encodeAudio(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let index = 0; index < view.length; index += 0x8000)
    binary += String.fromCharCode(...view.subarray(index, index + 0x8000));
  return btoa(binary);
}

type Session = {
  id: string;
  windowMs: number;
  startedAt: number;
  recorder: MediaRecorder;
  stream: MediaStream;
  sent: number;
  sending: Promise<void>;
  windowEnded: Promise<void>;
  stopped: boolean;
};

export function createHear(fetcher: typeof fetch = fetch): Hear {
  let session: Session | null = null;
  let heard: (text: string) => void = () => {};
  /* A stop can arrive while the microphone is still opening. The recording that starts
     afterwards belongs to nobody, so it is closed instead of left running. */
  let generation = 0;

  const post = (url: string, body?: unknown) =>
    fetcher(url, {
      method: 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const send = async (current: Session, blob: Blob) => {
    if (!blob.size) return;
    const at = Date.now() - current.startedAt;
    const window = hearWindow(at, current.windowMs, current.sent);
    if (window.endMs <= window.startMs) return;
    current.sent += 1;
    try {
      const response = await post(`/api/transcription/sessions/${current.id}/chunks`, {
        audio: encodeAudio(await blob.arrayBuffer()),
        mimeType: blob.type || 'audio/webm',
        startMs: window.startMs,
        endMs: window.endMs,
      });
      if (!response.ok) return;
      const result = (await response.json()) as { line?: { text?: string } | null };
      const text = result.line?.text?.trim();
      if (text) heard(text);
    } catch {
      // A window that did not land is not the end of the recording: the next one may.
    }
  };

  const openWindow = (current: Session) => {
    const recorder = new MediaRecorder(current.stream);
    current.recorder = recorder;
    recorder.ondataavailable = (event) => {
      current.sending = current.sending.then(() => send(current, event.data));
    };
    // MediaRecorder dispatches its last data event before stop, not when stop() returns.
    current.windowEnded = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        resolve();
        if (!current.stopped) openWindow(current);
      };
    });
    recorder.start();
    window.setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, current.windowMs);
  };

  const close = async () => {
    const current = session;
    if (!current || current.stopped) return;
    current.stopped = true;
    if (current.recorder.state !== 'inactive') current.recorder.stop();
    await current.windowEnded;
    for (const track of current.stream.getTracks()) track.stop();
    await current.sending.catch(() => {});
    await post(`/api/transcription/sessions/${current.id}/stop`).catch(() => {});
    session = null;
  };

  return {
    async status() {
      const response = await fetcher('/api/transcription/status');
      if (!response.ok) return false;
      const body = (await response.json()) as { enabled?: boolean };
      return body.enabled === true;
    },

    async start(onLine) {
      if (session) return;
      const mine = ++generation;
      heard = onLine;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let created: { id: string; windowMs: number };
      try {
        const response = await post('/api/transcription/sessions', {});
        if (!response.ok) throw new Error(hearFailed);
        created = (await response.json()) as { id: string; windowMs: number };
      } catch (cause) {
        for (const track of stream.getTracks()) track.stop();
        throw cause;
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
      if (mine !== generation) {
        current.stopped = true;
        for (const track of current.stream.getTracks()) track.stop();
        await post(`/api/transcription/sessions/${current.id}/stop`).catch(() => {});
        return;
      }
      session = current;
      openWindow(current);
    },

    async stop() {
      generation += 1;
      await close();
    },
  };
}
