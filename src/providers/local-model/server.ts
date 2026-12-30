// The model server process: started, waited for, and stopped.
//
// Mute owns this process, so every state it can be in has an answer here: it starts and answers, it
// Starts and never answers, it exits because the machine cannot load the model, or another program
// Is already listening on the port. The first is the only one that is silent; the others are
// Sentences about this computer rather than a spinner.

import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { localModelContextTokens, localModelId, localModelPort } from '../../ports/local-model.ts';
import { serverThreads } from './hardware.ts';

export class LocalServerError extends Error {
  readonly statusCode = 500;
  readonly code: 'memory' | 'processor' | 'port' | 'exit' | 'timeout' | 'port-in-use';

  constructor(message: string, code: LocalServerError['code']) {
    super(message);
    this.code = code;
  }
}

/**
 * What the probe's one token turned out to be. An answer is words; `reasoning-only` is a model that
 * produced reasoning and no answer, which is a state of its own: it is not ready to carry a turn and
 * it is not broken, so it is reported as neither.
 */
export type LocalProbeVerdict = 'answered' | 'reasoning-only';

/**
 * The three shapes a completion can have, read from the body rather than the status code. `empty` is
 * a server that said nothing at all, which is the failure the probe already knew how to report.
 */
export function probeAnswer(body: unknown): LocalProbeVerdict | 'empty' {
  const choice = (body as { choices?: unknown[] } | undefined)?.choices?.[0] as
    { message?: Record<string, unknown>; text?: unknown; finish_reason?: unknown } | undefined;
  const message = (choice?.message ?? {}) as Record<string, unknown>;
  const content = message.content ?? choice?.text;
  if (typeof content === 'string' && content.trim()) return 'answered';
  // A content array is how some servers send parts; a text part is an answer like any other.
  if (
    Array.isArray(content) &&
    content.some((part) => {
      const text = (part as { text?: unknown }).text;
      return typeof text === 'string' && text.trim();
    })
  )
    return 'answered';
  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) return 'answered';
  const reasoning = message.reasoning_content ?? message.reasoning;
  if (typeof reasoning === 'string' && reasoning.trim()) return 'reasoning-only';
  // The one token ran out while it was still thinking: nothing in the body, and the cap is what
  // stopped it, which is the same state as reasoning with no answer.
  if (choice?.finish_reason === 'length') return 'reasoning-only';
  return 'empty';
}

export interface LocalServer {
  baseUrl: string;
  pid: number | undefined;
  stop(): Promise<void>;
  /**
   * Ask the server to answer one token, the way the gateway will ask. `/v1/models` proves the
   * process is up; this is the only thing that proves it can run the model on this machine, and it
   * is what `ready` is allowed to mean.
   *
   * It resolves with what came back, not just that something did: `answered` is a content token,
   * and `reasoning-only` is a model that thought and said nothing, which is neither ready nor
   * broken. A server that answered with nothing at all still throws.
   */
  probe(timeoutMs?: number): Promise<LocalProbeVerdict>;
  /** Called when the process ends on its own. `stop` is ours and does not call it. */
  onExit(listener: () => void): void;
}

export interface ServerStart {
  binary: string;
  modelPath: string;
  logPath: string;
  port?: number;
  contextTokens?: number;
  threads?: number;
  /** How long the server may take to answer its first model list. */
  readyTimeoutMs?: number;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** The alias the server reports; also how a foreign server on the port is recognised. */
  modelId?: string;
  /**
   * The command to run instead of the installed binary with llama.cpp's own arguments. The tests
   * use it to run a script that answers like the server, so readiness, refusal and shutdown are
   * checked without a 2.3 GB model on the machine running them.
   */
  command?: { binary: string; args: string[] };
}

/** The command line, exported so a test can assert it without starting a process. */
export function serverArguments(start: {
  modelPath: string;
  port: number;
  contextTokens: number;
  threads: number;
  modelId: string;
}): string[] {
  return [
    '-m',
    start.modelPath,
    '--host',
    '127.0.0.1',
    '--port',
    String(start.port),
    // The context is set here rather than left to the model's own 262,144: the default allocates a
    // Cache for the trained length, which is gigabytes a laptop does not have.
    '-c',
    String(start.contextTokens),
    // A quantized cache halves what the context costs, which is the difference between 2.4 GB and
    // 4.8 GB at 32,768 tokens.
    '--cache-type-k',
    'q8_0',
    '--cache-type-v',
    'q8_0',
    // Tool calls come from the model's own chat template.
    '--jinja',
    '--no-webui',
    '-t',
    String(start.threads),
    '--alias',
    start.modelId,
  ];
}

function classify(tail: string): LocalServerError {
  if (
    /illegal instruction|not supported by|cannot open shared object|glibc|error while loading/i.test(
      tail,
    )
  )
    return new LocalServerError(
      "Mute's own model server cannot run on this computer's processor or system, so Mute is not using it. Add a key in Models, or connect a server you run yourself.",
      'processor',
    );
  if (/failed to allocate|out of memory|bad_alloc|std::bad_alloc/i.test(tail))
    return new LocalServerError(
      "Mute's own model could not be loaded into this computer's memory, so Mute is not using it. Close other apps and try again, add a key in Models, or connect a server you run yourself.",
      'memory',
    );
  return new LocalServerError(
    `Mute's own model server stopped before it could answer${tail ? `: ${tail}` : '.'} Add a key in Models, or connect a server you run yourself.`,
    'exit',
  );
}

/**
 * Start the server and wait until it lists its models.
 *
 * The wait is a poll of the address Mute will use, not of the process's log: a server that prints
 * "listening" and then refuses the request has not started, and the gateway's own readiness check
 * is the same request.
 */
export async function startLocalServer(start: ServerStart): Promise<LocalServer> {
  const port = start.port ?? localModelPort;
  const modelId = start.modelId ?? localModelId;
  const contextTokens = start.contextTokens ?? localModelContextTokens;
  const request = start.fetch ?? fetch;
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  await mkdir(dirname(start.logPath), { recursive: true });
  const log = createWriteStream(start.logPath, { flags: 'a', mode: 0o600 });

  const command = start.command ?? {
    binary: start.binary,
    args: serverArguments({
      modelPath: start.modelPath,
      port,
      contextTokens,
      threads: start.threads ?? serverThreads(),
      modelId,
    }),
  };
  const child: ChildProcess = spawn(command.binary, command.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tail: string[] = [];
  const collect = (chunk: Buffer) => {
    log.write(chunk);
    for (const line of chunk.toString('utf8').split('\n')) {
      const text = line.trim();
      if (!text) continue;
      tail.push(text);
      if (tail.length > 20) tail.shift();
    }
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);

  let exited: { code: number | null; signal: string | null } | undefined;
  child.once('exit', (code, signal) => {
    exited = { code, signal };
  });
  let spawnError: Error | undefined;
  child.once('error', (error) => {
    spawnError = error;
  });

  let stopping = false;
  const stop = async () => {
    stopping = true;
    if (exited) {
      log.end();
      return;
    }
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 5_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    log.end();
  };

  /*
   * One token, asked of the server the way the gateway will ask it. A server that lists a model and
   * then cannot run it is the state that hid the way in on 0.10.30: the model list answered, the
   * app said ready, and the first completion was the failure. The deadline belongs to the caller
   * (`install.ts`, where the judgement is written down), not to the server.
   */
  const probe = async (timeoutMs = 90_000): Promise<LocalProbeVerdict> => {
    if (exited) throw classify(tail.join('\n'));
    let response: Response;
    try {
      response = await request(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: 'Ready?' }],
          max_tokens: 1,
          stream: false,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      if (exited) throw classify(tail.join('\n'));
      throw new LocalServerError(
        'Mute started its own model and it did not answer. Add a key in Models, or connect a server you run yourself.',
        'timeout',
      );
    }
    if (!response.ok) {
      if (exited) throw classify(tail.join('\n'));
      throw new LocalServerError(
        'Mute started its own model and it did not answer. Add a key in Models, or connect a server you run yourself.',
        'timeout',
      );
    }
    // Drained, so the connection is released and the next turn is not queued behind this one. What
    // it carried is the answer: a 200 is the server saying it took the request, and only the body
    // says whether anything came back. A reasoning model spends this one token thinking and returns
    // content: "", which was read as ready: the app said the model was up and the first real turn
    // was where the person found out.
    const said = probeAnswer(await response.json().catch(() => undefined));
    if (said !== 'empty') return said;
    throw new LocalServerError(
      'Mute started its own model and it did not answer. Add a key in Models, or connect a server you run yourself.',
      'timeout',
    );
  };

  const onExit = (listener: () => void) => {
    child.once('exit', () => {
      if (!stopping) listener();
    });
  };

  const deadline = Date.now() + (start.readyTimeoutMs ?? 120_000);
  while (Date.now() < deadline) {
    if (start.signal?.aborted) {
      await stop();
      throw new LocalServerError('Mute stopped starting its own model.', 'exit');
    }
    if (spawnError)
      throw new LocalServerError(
        `Mute could not start its own model server: ${spawnError.message}. Install Mute again, or add a key in Models.`,
        'exit',
      );
    if (exited) throw classify(tail.join('\n'));
    try {
      const response = await request(`${baseUrl}/models`, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) {
        const body = (await response.json().catch(() => undefined)) as
          { data?: Array<{ id?: string }> } | undefined;
        const ids = body?.data?.map((model) => model.id).filter(Boolean) ?? [];
        // Something is answering on the port, but it is not the server Mute started with the model
        // It installed. Using it would send the owner's turn to a stranger.
        if (ids.length && !ids.includes(modelId)) {
          await stop();
          throw new LocalServerError(
            'Another program is using the port Mute keeps for its own model, so Mute is not using it. Close that program, then restart Mute. Add a key in Models in the meantime.',
            'port-in-use',
          );
        }
        return { baseUrl, pid: child.pid, stop, probe, onExit };
      }
    } catch (error) {
      if (error instanceof LocalServerError) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await stop();
  throw new LocalServerError(
    'Mute started its own model server but it did not answer in time. Try again, add a key in Models, or connect a server you run yourself.',
    'timeout',
  );
}
