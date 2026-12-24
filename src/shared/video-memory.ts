const mebibyte = 1024 * 1024;

export type DecodeChoice = { beam: number } | { error: string };

export function chooseDecode(modelBytes: number, availableBytes: number): DecodeChoice {
  const greedy = modelBytes * 1.3 + 256 * mebibyte;
  const beam = modelBytes * 2 + 1536 * mebibyte;
  if (availableBytes >= beam) return { beam: 5 };
  if (availableBytes >= greedy) return { beam: 1 };
  return {
    error: `not enough memory for the whisper model: about ${Math.ceil(greedy / mebibyte)} MB needed, ${Math.floor(availableBytes / mebibyte)} MB available; raise the container memory, or remove the fetched medium model to fall back to the shipped small one`,
  };
}

export function availableMemory(read: (path: string) => string | undefined): number | undefined {
  const values: number[] = [];
  const meminfo = /MemAvailable:\s+(\d+)\s+kB/.exec(read('/proc/meminfo') ?? '')?.[1];
  if (meminfo) values.push(Number(meminfo) * 1024);
  const max = Number(read('/sys/fs/cgroup/memory.max'));
  const current = Number(read('/sys/fs/cgroup/memory.current'));
  if (Number.isFinite(max) && max > 0 && Number.isFinite(current)) values.push(max - current);
  const v1max = Number(read('/sys/fs/cgroup/memory/memory.limit_in_bytes'));
  const v1used = Number(read('/sys/fs/cgroup/memory/memory.usage_in_bytes'));
  if (Number.isFinite(v1max) && v1max > 0 && v1max < 2 ** 50 && Number.isFinite(v1used))
    values.push(v1max - v1used);
  return values.length ? Math.min(...values) : undefined;
}

export function cpuLimit(read: (path: string) => string | undefined, cores: number): number {
  const [quota, period] = (read('/sys/fs/cgroup/cpu.max') ?? '').trim().split(/\s+/);
  const limit = Number(quota) / Number(period);
  return Number.isFinite(limit) && limit > 0
    ? Math.max(1, Math.min(cores, Math.floor(limit)))
    : cores;
}
