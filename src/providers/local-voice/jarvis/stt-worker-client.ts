// The main thread's handle on the decoder worker.
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

export interface Transcriber {
  transcribe(samples: Float32Array): Promise<{ text: string; ms: number }>;
}

export interface WorkerSttOptions {
  encoder: string;
  decoder: string;
  tokens: string;
  language?: string;
  numThreads?: number;
}

export class WorkerStt implements Transcriber {
  private worker: Worker;
  private nextId = 1;
  private waiting = new Map<number, (value: { text: string; ms: number }) => void>();
  loadMs = 0;

  constructor(options: WorkerSttOptions) {
    this.worker = new Worker(fileURLToPath(new URL('./stt-worker.mjs', import.meta.url)), {
      workerData: options,
    });
    this.worker.on(
      'message',
      (message: { id?: number; text?: string; ms?: number; ready?: boolean; loadMs?: number }) => {
        if (message.ready) {
          this.loadMs = message.loadMs ?? 0;
          return;
        }
        const settle = message.id === undefined ? undefined : this.waiting.get(message.id);
        if (!settle) return;
        this.waiting.delete(message.id!);
        settle({ text: message.text ?? '', ms: message.ms ?? 0 });
      },
    );
  }

  transcribe(samples: Float32Array): Promise<{ text: string; ms: number }> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.worker.postMessage({ id, samples });
    });
  }

  async close(): Promise<void> {
    await this.worker.terminate();
  }
}
