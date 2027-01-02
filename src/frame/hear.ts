/* Hearing, inside the frame.

   The composer is a frame concern: the circle is the frame's one control, so the
   microphone behind it belongs here rather than borrowed from the app's chat, and the
   architecture map keeps src/frame out of src/web. This is the whole protocol the
   server already speaks to the app's push-to-talk, written once for the frame:

     GET  /api/transcription/status          may this build hear, and can it
     GET  /api/speech                        is the recogniser on disk, and how far along
     POST /api/speech/prepare                fetch it now, before the first hold
     POST /api/transcription/sessions        open one
     POST /api/transcription/sessions/:id/chunks   one window of audio, as base64
     POST /api/transcription/sessions/:id/stop     close it

   One window at a time, because a timeslice blob after the first lacks the file header
   a decoder needs; each window is its own recorder and its own request. The pure parts
   are exported so they can be tested without a microphone. */

/** What the status read says. A read that did not arrive is not a build that cannot hear. */
export type HearStatus = 'yes' | 'no' | 'off' | 'setup' | 'unreachable';

/**
 * The status body, read in one place so the bar and its tests agree.
 *
 * `off` and `setup` are the owner's answer, not a failure: voice input stays
 * off until he turns it on in voice settings, and setup never listens. An
 * older server that only sends `enabled` still reads the way it did.
 */
export function hearStatusFrom(body: { enabled?: unknown; voice?: unknown } | null): HearStatus {
  if (body?.voice === 'off' || body?.voice === 'setup') return body.voice;
  /*
   * The build can hear and its recogniser is not on this machine yet. That is not "no": the control
   * is what asks for the download, and `readStatus` asks the moment the status says yes - so a bar
   * that drew "cannot hear" here would remove the one thing that fetches the model.
   */
  if (body?.voice === 'needs-model') return 'yes';
  /*
   * The state could not be read, which is neither a yes nor a no. The bar says it could not tell and
   * asks again when the window comes back, rather than calling a disk it could not read deaf.
   */
  if (body?.voice === 'unknown') return 'unreachable';
  if (typeof body?.enabled !== 'boolean') return 'unreachable';
  return body.enabled ? 'yes' : 'no';
}

/** Whether the recogniser is on this machine, and how far a first-use download has come. */
export type HearInput = {
  state: 'ready' | 'not_downloaded' | 'downloading' | 'failed' | 'unknown';
  progress?: number;
};

/**
 * Whether the frame should ask the engine for the model.
 *
 * Only a read that says the recogniser is here stops the ask. A read that did not come back is not
 * that answer, and it used to be reported as one: `input()` answered `ready` on a failed fetch, the
 * bar returned before posting, and nothing anywhere said why nothing downloaded. On 2027-01-01 three
 * first-run walks in a row had the gate open and the bar reporting `not_downloaded` for as long as
 * anyone watched, and no download ever started.
 */
export function shouldAskForModel(input: HearInput): boolean {
  return input.state !== 'ready';
}

/**
 * What one poll does to the clock that decides "this download has stopped moving".
 *
 * Two things restart it: the thing being measured changed, and a read that did not come back. The
 * second is not a detail - a blind window is time the bar could not see, and leaving the clock
 * where it was made a download that never stopped report a stall as long as the outage, which is
 * the same "plausible value from a line that cannot support it" the rest of this file is about.
 */
export function stallClock(
  previous: { since: number; progress?: number; state: HearInput['state'] },
  next: HearInput,
  now: number,
): { since: number; progress?: number; state: HearInput['state'] } {
  if (next.state === 'unknown')
    return { since: now, progress: previous.progress, state: previous.state };
  if (next.progress !== previous.progress || next.state !== previous.state)
    return { since: now, progress: next.progress, state: next.state };
  return previous;
}

export type HearPrepare =
  | { state: 'started' }
  | { state: 'idle' }
  | {
      state: 'failed';
      status?: number;
      /** The reason, for a log or a test. */
      message: string;
      /** What the engine said, when it said something a person can act on. */
      said?: string;
    };

export type Hear = {
  /** Whether this build can hear, once per read. */
  status(): Promise<HearStatus>;
  /** The recogniser's own state, so a download can start before the first hold. */
  input(): Promise<HearInput>;
  /**
   * Asks for that download. `started` when the engine began preparing the recogniser, `idle` when it
   * answered that nothing needs preparing (a wait the bar must not report), and `failed` when the
   * request did not reach the engine or the engine refused it.
   *
   * `failed` is not `idle`. This used to be a boolean that answered `true` for both a refusal and a
   * rejection, so a prepare that never reached the engine left the bar claiming a download nobody had
   * started, with nothing anywhere saying why.
   */
  prepare(): Promise<HearPrepare>;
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

/**
 * How many times the bar asks before it says it could not tell, and how long it waits
 * between asks. The first read can land while the engine is still binding, and the answer
 * to that is another ask, not a build that says it is deaf for the rest of the session.
 */
export const hearStatusAttempts = 3;

export function hearStatusDelayMs(attempt: number): number {
  return attempt === 0 ? 0 : 500 * 2 ** (attempt - 1);
}

/** How often the bar asks how far the first-use download has come. */
export const hearPrepareEveryMs = 1_000;

/**
 * The server gives a first-use download twenty minutes; past that the bar stops asking. This is a
 * ceiling beside the stall clock, not instead of it: the stall clock needs a number to read, and
 * this bounds how long the bar may claim work it cannot see whatever the state is doing.
 */
export const hearPrepareDeadlineMs = 20 * 60_000;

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
      if (!current.stopped) recorder.stop();
    }, current.windowMs);
  };

  const close = async () => {
    const current = session;
    if (!current) return;
    current.stopped = true;
    current.recorder.stop();
    await current.windowEnded;
    for (const track of current.stream.getTracks()) track.stop();
    await current.sending.catch(() => {});
    await post(`/api/transcription/sessions/${current.id}/stop`).catch(() => {});
    session = null;
  };

  return {
    async status() {
      // A read that failed says so: "unreachable" is not a build that cannot hear, and the
      // two must not share a word or the bar reports the wrong one as a fact.
      let response: Response;
      try {
        response = await fetcher('/api/transcription/status');
      } catch {
        return 'unreachable';
      }
      if (!response.ok) return 'unreachable';
      const body = (await response.json().catch(() => null)) as {
        enabled?: unknown;
        voice?: unknown;
      } | null;
      return hearStatusFrom(body);
    },

    async input() {
      /*
       * An unreadable answer says it could not be read.
       *
       * It used to answer `ready`, which is the one answer that stops the frame asking for the
       * model at all - so a single failed read at the moment the window opened meant the download
       * was never requested, and the bar then reported the engine's `not_downloaded` forever with
       * nothing to say why. An answer that *is* readable and names a state other than the three
       * below still means the recogniser is here, and that keeps answering `ready`.
       */
      try {
        const response = await fetcher('/api/speech');
        if (!response.ok) return { state: 'unknown' };
        const body = (await response.json()) as {
          localInput?: { state?: unknown; progress?: unknown };
        };
        const state = body.localInput?.state;
        const progress = body.localInput?.progress;
        /*
         * Only the engine's own `ready` means the recogniser is here.
         *
         * This used to answer `ready` for every state it did not recognise, which is the one answer
         * that stops the frame asking for the model at all (`shouldAskForModel`). A state the server
         * added later would land as "nothing to do" and the download would never be requested - the
         * same shape as a read that failed once, which this file already records costing a download.
         * An unrecognised state is `unknown`, and the frame asks on it.
         */
        if (state === 'ready') return { state: 'ready' };
        if (state !== 'not_downloaded' && state !== 'downloading' && state !== 'failed')
          return { state: 'unknown' };
        return typeof progress === 'number' ? { state, progress } : { state };
      } catch {
        return { state: 'unknown' };
      }
    },

    prepare() {
      // The request stays open for the whole download and is answered when the model is here,
      // or at once when the engine decides nothing needs preparing. The bar does not wait on it:
      // it reads the progress on its own clock, and reads this answer only to learn whether a
      // download was started at all. True means it was; false means there is no wait to report.
      return post('/api/speech/prepare', { inputOnly: true })
        .then(async (response): Promise<HearPrepare> => {
          if (!response.ok) {
            /*
             * The engine's own sentence, when it has one, is the one to show. A refusal because voice
             * input is off already says "Voice input is off. Turn it on in Settings, Voice and audio,
             * then try again." - which a person can act on - and replacing it with "the voice could
             * not be got ready" is the same disease as reporting the refusal as a started download,
             * one level down.
             */
            const refusal = (await response.json().catch(() => null)) as { error?: unknown } | null;
            const said = typeof refusal?.error === 'string' ? refusal.error.trim() : '';
            return {
              state: 'failed',
              status: response.status,
              message: said || `The voice prepare was refused with ${response.status}.`,
              ...(said ? { said } : {}),
            };
          }
          const body = (await response.json().catch(() => null)) as { localInput?: unknown } | null;
          return body && 'localInput' in body ? { state: 'started' } : { state: 'idle' };
        })
        .catch((error: unknown): HearPrepare => ({
          state: 'failed',
          message: `The voice prepare did not reach the engine: ${String(
            (error as { message?: string } | null)?.message ?? error,
          )}`,
        }));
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
