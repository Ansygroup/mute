import {
  TelephonyProviderError,
  type CallSession,
  type CallState,
  type PhoneNumber,
  type TelephonyProvider,
} from '../../ports/telephony.ts';

const line: PhoneNumber = { e164: '+15555550100', label: 'Loopback test line', test: true };
const echo = '+15555550199';

function echoSession(id: string, to: string, from: string): CallSession {
  let state: CallState = 'answered';
  const queue: Uint8Array[] = [];
  let wake: (() => void) | undefined;
  const notify = () => {
    wake?.();
    wake = undefined;
  };
  return {
    id,
    to,
    from,
    audioFormat: { encoding: 'pcm_s16le', sampleRate: 16000 },
    state: () => state,
    send(frame) {
      if (state === 'ended') throw new TelephonyProviderError('The call has ended.');
      queue.push(frame.slice());
      notify();
    },
    async *frames() {
      while (true) {
        const frame = queue.shift();
        if (frame) {
          yield frame;
          continue;
        }
        if (state === 'ended') return;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
    async hangup() {
      state = 'ended';
      notify();
    },
    async costUsd() {
      return 0;
    },
  };
}

export function createLoopbackTelephony(): TelephonyProvider {
  let calls = 0;
  return {
    id: 'loopback',
    configured: true,
    testNumbers: [line.e164, echo],
    async numbers(signal) {
      signal?.throwIfAborted();
      return [line];
    },
    async dial({ to, from }, signal) {
      signal?.throwIfAborted();
      if (from !== line.e164)
        throw new TelephonyProviderError(`The loopback provider only calls from ${line.e164}.`);
      if (to !== echo)
        throw new TelephonyProviderError(
          `The loopback provider only reaches its echo line ${echo}, not ${to}.`,
        );
      calls += 1;
      return echoSession(`loopback-${calls}`, to, from);
    },
  };
}
