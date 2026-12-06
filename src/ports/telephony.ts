export class TelephonyProviderError extends Error {
  readonly statusCode = 400;
}

export interface PhoneNumber {
  e164: string;
  label: string;
  test: boolean;
}

export interface CallAudioFormat {
  encoding: 'pcm_s16le';
  sampleRate: 8000 | 16000;
}

export type CallState = 'ringing' | 'answered' | 'ended';

export interface CallSession {
  id: string;
  to: string;
  from: string;
  audioFormat: CallAudioFormat;
  state(): CallState;
  send(frame: Uint8Array): void;
  frames(): AsyncIterable<Uint8Array>;
  hangup(): Promise<void>;
  costUsd?(): Promise<number | undefined>;
}

export interface TelephonyProvider {
  id: string;
  configured: boolean;
  testNumbers: readonly string[];
  numbers(signal?: AbortSignal): Promise<readonly PhoneNumber[]>;
  dial(request: { to: string; from: string }, signal?: AbortSignal): Promise<CallSession>;
}
