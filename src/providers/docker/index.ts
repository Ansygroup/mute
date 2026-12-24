import { posix, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  ConnectedCli,
  Workspace,
  WorkspaceFileEntry,
  WorkspaceFileList,
} from '../../ports/computer.ts';
import { threadIdentity } from '../../ports/thread-identity.ts';
import {
  runWorkspaceCommand,
  WorkspaceCommandError,
  type WorkspaceCommandLauncher,
} from './command.ts';
import { endTask, type TaskContainers } from './task-containers.ts';
import { taskContainerPlan } from '../../shared/container-per-task.ts';

export function workspaceFile(id: string, path: string): string {
  const base = `/workspace/${threadIdentity(id)}`;
  if (!path || path.includes('\0') || path.includes('\\'))
    throw new Error('A workspace file path is required.');
  const full = posix.resolve(base, path);
  if (full !== base && !full.startsWith(base + '/'))
    throw new Error('Files must stay within the task workspace.');
  return full;
}

const artifactChunk = 8 * 1024 * 1024;

export const artifactReadProgram = `import os,sys,json,stat
r=json.load(sys.stdin)
fds=[]
try:
 limit=int(r['maxBytes'])
 offset=int(r['offset'])
 if limit<1 or offset<0: raise ValueError()
 parts=r['path'].split('/')
 if not parts or any(p in ['', '.', '..'] for p in parts): raise ValueError()
 fd=os.open(r['base'],os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 fds.append(fd)
 for part in parts[:-1]:
  fd=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
  fds.append(fd)
 fd=os.open(parts[-1],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=fd)
 fds.append(fd)
 info=os.fstat(fd)
 if not stat.S_ISREG(info.st_mode) or info.st_size>limit or offset>info.st_size: raise ValueError()
 identity='%d:%d:%d:%d:%d'%(info.st_dev,info.st_ino,info.st_size,info.st_mtime_ns,info.st_ctime_ns)
 if r.get('identity') not in (None,identity): raise ValueError()
 want=min(${artifactChunk},info.st_size-offset)
 data=bytearray()
 while len(data)<want:
  chunk=os.pread(fd,want-len(data),offset+len(data))
  if not chunk: raise ValueError()
  data.extend(chunk)
 sys.stdout.buffer.write(identity.encode()+b'\\n'+data)
except Exception:
 sys.exit(1)
finally:
 for fd in reversed(fds): os.close(fd)
`;

export const artifactWriteProgram = `import os,sys,json,stat,base64
r=json.load(sys.stdin)
fds=[]
try:
 parts=r['path'].split('/')
 if not parts or any(p in ['', '.', '..'] for p in parts): raise ValueError()
 temporary=r['temporary']
 if not temporary.startswith('.nod-upload-') or '/' in temporary: raise ValueError()
 fd=os.open(r['base'],os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 fds.append(fd)
 for part in parts[:-1]:
  try: os.mkdir(part,mode=0o700,dir_fd=fd)
  except FileExistsError: pass
  fd=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
  fds.append(fd)
 if r.get('remove'):
  try: os.unlink(temporary,dir_fd=fd)
  except FileNotFoundError: pass
 else:
  offset=int(r['offset'])
  data=base64.b64decode(r['data'],validate=True)
  if offset<0 or len(data)>524288: raise ValueError()
  flags=os.O_WRONLY|os.O_NOFOLLOW|os.O_NONBLOCK
  flags=flags|(os.O_CREAT|os.O_EXCL if offset==0 else os.O_APPEND)
  file=os.open(temporary,flags,mode=0o600,dir_fd=fd)
  fds.append(file)
  info=os.fstat(file)
  if not stat.S_ISREG(info.st_mode) or info.st_size!=offset: raise ValueError()
  while data:
   written=os.write(file,data)
   if written<1: raise ValueError()
   data=data[written:]
  if r['done']:
   os.fsync(file)
   os.replace(temporary,parts[-1],src_dir_fd=fd,dst_dir_fd=fd)
   os.fsync(fd)
except Exception:
 sys.exit(1)
finally:
 for fd in reversed(fds): os.close(fd)
`;

export const workspaceListLimits = { maxFiles: 20_000, maxBytes: 512 * 1024 };
export const workspaceListSkipped = ['node_modules', 'dist', 'build', 'coverage', 'vendor'];

export const workspaceListProgram = `import os,sys,json,stat,hashlib
r=json.load(sys.stdin)
fds=[]
skip=set(${JSON.stringify(workspaceListSkipped)})
def walk(fd,prefix,depth):
 global left,more
 with os.scandir(fd) as entries:
  found=sorted((e.name,e.is_dir(follow_symlinks=False)) for e in entries if not e.is_symlink() and (e.is_dir(follow_symlinks=False) or e.is_file(follow_symlinks=False)))
 for name,folder in found:
  if more: return
  if name.startswith('.') or name in skip: continue
  try: path=prefix+name;path.encode('utf-8')
  except UnicodeEncodeError: continue
  if len(json.dumps(path))>1026 or (folder and depth>=64): continue
  if not folder and left<1:
   more=True
   continue
  try: child=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|(os.O_DIRECTORY if folder else 0),dir_fd=fd)
  except OSError: continue
  try:
   info=os.fstat(child)
   if folder and stat.S_ISDIR(info.st_mode): walk(child,path+'/',depth+1)
   elif not folder and stat.S_ISREG(info.st_mode):
    entry={'path':path,'size':info.st_size}
    if info.st_size>limit: entry['tooLarge']=True
    else:
     digest=hashlib.sha256()
     offset=0
     while offset<=limit:
      chunk=os.pread(child,65536,offset)
      if not chunk: break
      digest.update(chunk)
      offset+=len(chunk)
     if offset!=info.st_size: continue
     entry['sha256']=digest.hexdigest()
    left-=1
    sys.stdout.write(json.dumps(entry)+'\\n')
  finally: os.close(child)
try:
 limit=int(r['maxBytes'])
 left=int(r['maxFiles'])
 more=False
 if limit<1 or left<1: raise ValueError()
 parts=[p for p in r['path'].split('/') if p]
 if any(p in ['.', '..'] for p in parts): raise ValueError()
 fd=os.open(r['base'],os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
 fds.append(fd)
 for part in parts:
  fd=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=fd)
  fds.append(fd)
 walk(fd,'',0)
 if more: sys.stdout.write(json.dumps({'truncated':True})+'\\n')
except Exception:
 sys.exit(1)
finally:
 for fd in reversed(fds): os.close(fd)
`;

export function parseWorkspaceList(
  output: string,
  maxFiles: number,
  maxBytes: number,
): WorkspaceFileList {
  const failed = () => new Error('The workspace file listing failed.');
  const files: WorkspaceFileEntry[] = [];
  let truncated = false;
  for (const line of output.split('\n')) {
    if (!line) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      throw failed();
    }
    if (truncated || !entry || typeof entry !== 'object' || Array.isArray(entry)) throw failed();
    const fields = entry as Record<string, unknown>;
    if (fields.truncated === true && Object.keys(fields).length === 1) {
      if (files.length !== maxFiles) throw failed();
      truncated = true;
      continue;
    }
    const { path, size, sha256, tooLarge } = fields;
    if (
      files.length >= maxFiles ||
      typeof path !== 'string' ||
      path.length > 1024 ||
      path.includes('\0') ||
      path.includes('\\') ||
      path
        .split('/')
        .some((part) => !part || part.startsWith('.') || workspaceListSkipped.includes(part)) ||
      typeof size !== 'number' ||
      !Number.isSafeInteger(size) ||
      size < 0
    )
      throw failed();
    if (tooLarge === true && sha256 === undefined && size > maxBytes)
      files.push({ path, size, tooLarge: true });
    else if (
      tooLarge === undefined &&
      typeof sha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(sha256) &&
      size <= maxBytes
    )
      files.push({ path, size, sha256 });
    else throw failed();
  }
  return { files, truncated };
}

/** What a task is told the workspace has installed, so the same text is true in either driver. */
export const workspaceInstructions =
  'Installed: Node, Python (pypdf, pdfplumber, pillow_heif, openpyxl, python-docx, python-pptx), LibreOffice (soffice), ffmpeg, yt-dlp, poppler-utils, qpdf, Ghostscript, Tesseract OCR, git, curl, ripgrep, jq and pipx. Install trusted Python libraries with pip install <package>, trusted CLIs with npm install -g <package> or pipx install <package>; /home/node persists across tasks and restarts. Run mute-ready to check tools, disk space and internet before a long job. You have no sudo or display, so use a CLI or a web app in the browser, and IPv4 for internet access. Keep outputs in this workspace and never install on the owner\u2019s device.';

export function createDockerWorkspace(options: {
  container: string;
  workspaceRoot: string;
  containers?: TaskContainers;
  taskDefaults?: {
    image: string;
    toolsVolume: string;
    networkName: string;
    memory?: string;
    cpus?: string;
  };
  spawn?: WorkspaceCommandLauncher;
  ready?(signal?: AbortSignal): Promise<void>;
  available?(): boolean;
}): Workspace {
  const command = (threadId: string, args: string[], input: WorkspaceCommandInput) =>
    runWorkspaceCommand({
      container: input.container ?? options.container,
      threadId,
      args,
      ...input,
      spawn: options.spawn,
    });
  const ready = options.ready;
  const run = ready
    ? async (threadId: string, args: string[], input: WorkspaceCommandInput) => {
        await ready(input.signal);
        return command(threadId, args, input);
      }
    : command;
  const base = createCommandWorkspace({
    workspaceRoot: options.workspaceRoot,
    instructions: workspaceInstructions,
    runCommand: run,
    runConnectedCommand: run,
    available: options.available,
  });
  const containers = options.containers;
  const defaults = options.taskDefaults;
  return {
    ...base,
    open(input) {
      const task = input.task;
      if (!task || !containers || !defaults) return base.open(input);
      const planned = taskContainerPlan({
        threadId: input.threadId,
        taskId: task.id,
        limits: task.limits,
        workspaceRoot: options.workspaceRoot,
        image: defaults.image,
        toolsVolume: defaults.toolsVolume,
        networkName: defaults.networkName,
        ...(defaults.memory ? { memory: defaults.memory } : {}),
        ...(defaults.cpus ? { cpus: defaults.cpus } : {}),
        now: Date.now(),
      });
      const lifetime = new AbortController();
      const pending = new Set<Promise<unknown>>();
      let closed = false;
      const session = base.open(input, {
        container: planned.name,
        workdir: planned.workdir,
        user: planned.user,
      });
      const ensure = (recreate = false) =>
        containers.ensure(
          { threadId: input.threadId, taskId: task.id, limits: task.limits },
          recreate ? { recreate: true } : undefined,
        );
      const track = <T>(work: Promise<T>) => {
        pending.add(work);
        return work.finally(() => pending.delete(work));
      };
      return {
        ...session,
        path: planned.workdir,
        available: () => !closed && (session.available?.() ?? true),
        exec(script, settings = {}) {
          if (closed) return Promise.reject(new Error('This task has ended.'));
          const signal = settings.signal
            ? AbortSignal.any([settings.signal, lifetime.signal])
            : lifetime.signal;
          return track(
            (async () => {
              await ensure();
              try {
                return await session.exec(script, {
                  ...settings,
                  signal,
                  sandboxSeconds: task.limits.seconds,
                });
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (!/no such container/i.test(message)) throw error;
                await ensure(true);
                return session.exec(script, {
                  ...settings,
                  signal,
                  sandboxSeconds: task.limits.seconds,
                });
              }
            })(),
          );
        },
        async endTask() {
          if (closed) return 'closed';
          closed = true;
          return endTask({
            abort: () => lifetime.abort(),
            settled: Promise.allSettled([...pending]).then(() => undefined),
            remove: () => containers.remove(planned.name),
          });
        },
      };
    },
  };
}

export type WorkspaceCommandInput = {
  input?: string;
  environment?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxBytes?: number;
  onData?(chunk: Buffer): void;
  session?: boolean;
  container?: string;
  workdir?: string;
  sandboxSeconds?: number;
};
type CommandResult = { stdout: Buffer; stderr: Buffer; exitCode: number };

export type CommandWorkspace = Workspace & {
  open(
    input: Parameters<Workspace['open']>[0],
    target?: { container?: string; workdir?: string; user?: string },
  ): ReturnType<Workspace['open']>;
};

export function createCommandWorkspace(options: {
  workspaceRoot: string;
  instructions: string;
  /**
   * The directory a task's files live in. A container deployment addresses them by the path inside
   * the workspace container; a single-image deployment uses the directory on its own filesystem.
   */
  basePath?(id: string): string;
  runCommand(id: string, args: string[], input: WorkspaceCommandInput): Promise<CommandResult>;
  runConnectedCommand?(
    id: string,
    args: string[],
    input: WorkspaceCommandInput & { environment: Record<string, string>; cli: ConnectedCli },
  ): Promise<CommandResult>;
  available?(): boolean;
}): CommandWorkspace {
  let unavailable: string | undefined;
  let disposed = false;
  let lifecycle = new AbortController();
  let recovery: Promise<string | undefined> | undefined;
  const pending = new Set<Promise<unknown>>();
  function recover(error: WorkspaceCommandError) {
    const current = (async (previous) => {
      lifecycle.abort();
      await Promise.allSettled([previous, ...pending]);
      try {
        if (!error.stop) throw new Error('Its processes cannot be checked.');
        await error.stop();
        lifecycle = new AbortController();
      } catch (cause) {
        unavailable ??= `${error.message} Mute could not confirm that its processes stopped: ${cause instanceof Error ? cause.message : String(cause)} Restart Mute before continuing.`;
        return unavailable;
      }
    })(recovery);
    recovery = current;
    void current.finally(() => {
      if (recovery === current) recovery = undefined;
    });
    return current;
  }
  async function supervise(
    run: (signal: AbortSignal) => Promise<CommandResult>,
    signal?: AbortSignal,
  ) {
    while (recovery) await recovery;
    if (disposed) throw new Error('The workspace is unavailable. Restart Mute before continuing.');
    if (unavailable) throw new Error(unavailable);
    const operation = run(signal ? AbortSignal.any([signal, lifecycle.signal]) : lifecycle.signal);
    pending.add(operation);
    try {
      return await operation;
    } catch (error) {
      if (!(error instanceof WorkspaceCommandError && error.uncertain)) throw error;
      throw new WorkspaceCommandError(
        true,
        (await recover(error)) ??
          `${error.message} Its processes are confirmed stopped and its result is unknown. The workspace is available.`,
      );
    } finally {
      pending.delete(operation);
    }
  }
  const command = (id: string, args: string[], input: WorkspaceCommandInput = {}) =>
    supervise((signal) => options.runCommand(id, args, { ...input, signal }), input.signal);
  async function helper(
    id: string,
    program: string,
    request: unknown,
    input: WorkspaceCommandInput,
  ) {
    const result = await command(id, ['/usr/bin/python3', '-I', '-c', program], {
      ...input,
      input: JSON.stringify(request),
    });
    if (result.exitCode) throw new Error('The workspace file operation failed.');
    return result;
  }
  const available = () => !disposed && !unavailable && options.available?.() !== false;
  return {
    connectedCliAvailable: Boolean(options.runConnectedCommand),
    available,
    dispose: async () => {
      disposed = true;
      lifecycle.abort();
      await Promise.allSettled([...pending]);
    },
    async writeArtifact(id, path, bytes, signal) {
      threadIdentity(id);
      if (!bytes.byteLength) throw new Error('A file needs at least one byte.');
      const base = options.basePath?.(id) ?? `/workspace/${id}`;
      const target = posix.relative(base, workspaceFile(id, path));
      const temporary = `.nod-upload-${randomUUID()}`;
      try {
        for (let offset = 0; offset < bytes.byteLength; offset += 512 * 1024) {
          const chunk = bytes.subarray(offset, offset + 512 * 1024);
          await helper(
            id,
            artifactWriteProgram,
            {
              base,
              path: target,
              temporary,
              offset,
              data: Buffer.from(chunk).toString('base64'),
              done: offset + chunk.byteLength === bytes.byteLength,
            },
            { maxBytes: 1024, signal },
          );
        }
      } catch (error) {
        await helper(
          id,
          artifactWriteProgram,
          { base, path: target, temporary, remove: true },
          { maxBytes: 1024 },
        ).catch(() => {});
        throw error;
      }
    },
    async readArtifact(id, path, maxBytes) {
      threadIdentity(id);
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
        throw new Error('The artifact size limit is invalid.');
      const base = options.basePath?.(id) ?? `/workspace/${id}`;
      const target = posix.relative(base, workspaceFile(id, path));
      const chunks: Buffer[] = [];
      let identity: string | undefined;
      let offset = 0;
      let size = 0;
      do {
        const { stdout } = await helper(
          id,
          artifactReadProgram,
          { base, path: target, maxBytes, offset, identity },
          { maxBytes: artifactChunk + 1024 },
        );
        const line = stdout.indexOf(10);
        const header = stdout.subarray(0, Math.max(line, 0)).toString();
        if (line < 0 || line > 1024 || (identity !== undefined && header !== identity))
          throw new Error('The workspace file changed while it was read.');
        identity = header;
        size = Number(header.split(':')[2]);
        const data = stdout.subarray(line + 1);
        if (
          !Number.isSafeInteger(size) ||
          size < 0 ||
          size > maxBytes ||
          data.byteLength > Math.min(artifactChunk, size - offset, maxBytes - offset) ||
          (!data.byteLength && offset < size)
        )
          throw new Error('The workspace file operation failed.');
        chunks.push(data);
        offset += data.byteLength;
      } while (offset < size);
      if (offset !== size) throw new Error('The workspace file operation failed.');
      return Buffer.concat(chunks, offset);
    },
    async listFiles(id, path, { maxFiles, maxBytes, signal }) {
      threadIdentity(id);
      if (
        !Number.isSafeInteger(maxFiles) ||
        maxFiles < 1 ||
        maxFiles > workspaceListLimits.maxFiles ||
        !Number.isSafeInteger(maxBytes) ||
        maxBytes < 1 ||
        maxBytes > workspaceListLimits.maxBytes
      )
        throw new Error('The file listing limits are invalid.');
      if (
        path.startsWith('/') ||
        path.includes('\0') ||
        path.includes('\\') ||
        path.split('/').includes('..')
      )
        throw new Error('A folder inside the task workspace is required.');
      const base = options.basePath?.(id) ?? `/workspace/${id}`;
      const target = path ? posix.relative(base, workspaceFile(id, path)) : '';
      const { stdout } = await helper(
        id,
        workspaceListProgram,
        { base, path: target, maxFiles, maxBytes },
        { maxBytes: maxFiles * 1200 + 1024, timeoutMs: 120_000, signal },
      );
      return parseWorkspaceList(stdout.toString('utf8'), maxFiles, maxBytes);
    },
    open(input, target?: { container?: string; workdir?: string; user?: string }) {
      const id = threadIdentity(input.threadId);
      if (resolve(input.workspacePath) !== resolve(options.workspaceRoot, id))
        throw new Error('The task workspace does not match its configured root.');
      const connected = options.runConnectedCommand;
      return {
        path: options.basePath?.(id) ?? `/workspace/${id}`,
        instructions: options.instructions,
        available,
        async exec(
          script,
          {
            input: stdin,
            environment,
            signal,
            timeoutMs = 600_000,
            onData,
            notices,
            sandboxSeconds,
          } = {},
        ) {
          const result = await command(
            id,
            [
              '/bin/bash',
              '--noprofile',
              '--norc',
              '-p',
              '-c',
              `nod_workspace_path=$PATH\nexport PATH='/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'\n${script}`,
            ],
            {
              input: stdin,
              environment,
              signal: signal ? AbortSignal.any([signal, input.signal]) : input.signal,
              timeoutMs: Math.max(1000, timeoutMs),
              onData: onData ?? (() => {}),
              session: notices,
              sandboxSeconds,
              ...target,
            },
          );
          return { exitCode: result.exitCode };
        },
        ...(connected
          ? {
              runConnectedCli: async (
                cli: ConnectedCli,
                args: string[],
                environment: Record<string, string>,
                timeoutSeconds = 3540,
              ) => {
                const result = await supervise(
                  (signal) =>
                    connected(id, args, {
                      cli,
                      environment,
                      signal,
                      timeoutMs: Math.max(1, timeoutSeconds) * 1000,
                    }),
                  input.signal,
                );
                return {
                  exitCode: result.exitCode,
                  output: Buffer.concat([result.stdout, result.stderr]).toString('utf8'),
                  stdout: result.stdout.toString('utf8'),
                  stderr: result.stderr.toString('utf8'),
                };
              },
            }
          : {}),
      };
    },
  };
}
