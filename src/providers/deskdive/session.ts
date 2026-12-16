import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

/*
 * DeskDive speaks MCP over stdio: one child, started for a turn and stopped at the end of it.
 * A long-lived daemon is the wrong shape here, because a wedged child would outlive the turn
 * that started it and hold the display.
 *
 * DeskDive's own destructive-action confirmation needs a physical click, which an MCP caller
 * cannot grant. So Mute's approval gate is what stands in front of a destructive call; the
 * overlay is not relied on and must not be treated as a second gate.
 */

export type McpTool = { name: string; description?: string; inputSchema?: unknown };

const initializeId = 1;
const listId = 2;

export class DeskDiveSession {
  private child?: ChildProcessWithoutNullStreams;
  private nextId = 3;
  private buffer = '';
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  private tools: McpTool[] = [];

  constructor(
    private readonly options: { binary: string; callTimeoutMs?: number; startTimeoutMs?: number },
  ) {}

  get running(): boolean {
    return this.child !== undefined;
  }

  pid(): number | undefined {
    return this.child?.pid;
  }

  available(): McpTool[] {
    return this.tools;
  }

  async start(): Promise<McpTool[]> {
    if (this.child) return this.tools;
    const child = spawn(this.options.binary, ['mcp'], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.read(chunk));
    child.on('exit', () => this.fail(new Error('DeskDive stopped.')));
    child.on('error', (error) => this.fail(error));

    const started = await this.request(
      'initialize',
      {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'mute', version: '0' },
      },
      this.options.startTimeoutMs ?? 15_000,
      initializeId,
    );
    if (!started) throw new Error('DeskDive did not answer initialize.');
    this.send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    const listed = (await this.request(
      'tools/list',
      {},
      this.options.startTimeoutMs ?? 15_000,
      listId,
    )) as { tools?: McpTool[] } | undefined;
    this.tools = listed?.tools ?? [];
    return this.tools;
  }

  /*
   * One tool call. A call that does not answer within the timeout ends the child, so a hung
   * click fails the tool call instead of stalling the turn.
   */
  async call(
    name: string,
    args: unknown,
    timeoutMs = this.options.callTimeoutMs ?? 30_000,
  ): Promise<unknown> {
    if (!this.child) throw new Error('DeskDive is not running.');
    const answer = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    if (answer === undefined) {
      await this.stop();
      throw new Error(`DeskDive did not answer ${name} within ${timeoutMs} ms.`);
    }
    return answer;
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.child = undefined;
    this.fail(new Error('DeskDive stopped.'));
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      child.once('exit', done);
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        resolve();
      }, 2_000).unref();
    });
  }

  private send(message: unknown) {
    this.child?.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private request(
    method: string,
    params: unknown,
    timeoutMs: number,
    forcedId?: number,
  ): Promise<unknown> {
    const id = forcedId ?? this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(undefined);
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  private read(chunk: string) {
    this.buffer += chunk;
    let index = this.buffer.indexOf('\n');
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) this.handle(line);
      index = this.buffer.indexOf('\n');
    }
  }

  private handle(line: string) {
    let message: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id === undefined) return;
    const waiter = this.pending.get(message.id);
    if (!waiter) return;
    this.pending.delete(message.id);
    if (message.error)
      waiter.reject(new Error(message.error.message ?? 'DeskDive refused the call.'));
    else waiter.resolve(message.result);
  }

  private fail(error: Error) {
    for (const [, waiter] of this.pending) waiter.reject(error);
    this.pending.clear();
  }
}
