#!/usr/bin/env node
/**
 * Measure how each free-tier provider answers a small fixed set of verifiable tasks.
 *
 * This is not a benchmark of the models. It is a measurement of what this app gets back through
 * its own gateway, on the task set in `bench/model-bench/tasks.json`, on the day it runs: pass or
 * fail per task, how long it took, and why a request failed. The wording it supports is exactly
 * that - "in our setup, on this task set, on this date, this provider passed n of 24" - and never
 * "X is the strongest model".
 *
 * Free tiers only: a provider that asks for payment or a key is skipped with the reason recorded.
 * The task prompts are written for this set and contain no owner content, so `ownerContent` is
 * false; `--allow-opt-in` is what lets a provider whose free tier may train on what it receives
 * be measured at all, and it is never implied.
 *
 * Usage:
 *   tsx scripts/model-bench.ts --provider gemini --key-file <path> --allow-opt-in \
 *     --out bench/model-bench/results/gemini-<date>.json
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { registerFreeTierGateway } from '../src/server/free-tier/gateway.ts';
import { freeTierChain } from '../src/server/free-tier/providers.ts';

export type CheckType = 'equals' | 'regex' | 'words' | 'code';

export interface BenchTask {
  id: string;
  difficulty: 'light' | 'standard' | 'hard';
  kind: 'text' | 'code';
  prompt: string;
  check: { type: CheckType; value: string };
  /** Anything a reader of the set needs to know, such as a second correct answer. */
  note?: string;
}

export interface TaskResult {
  id: string;
  difficulty: BenchTask['difficulty'];
  pass: boolean;
  ms: number;
  reason?: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const tasksPath = join(here, '..', 'bench', 'model-bench', 'tasks.json');

/** Strip the wrappers a model puts around a one-word answer, and nothing else. */
function tidy(answer: string): string {
  let text = answer
    .trim()
    .replace(/^```[a-z]*\n?/i, '')
    .replace(/```$/, '');
  // A model may wrap an answer in quotes, backticks or asterisks, and may put a full stop
  // Outside or inside them, so peel both until neither changes.
  for (let round = 0; round < 4; round += 1) {
    const next = text
      .trim()
      .replace(/[.!]$/, '')
      .replace(/^["'`*_]+|["'`*_]+$/g, '')
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

/** Run one task's check against the answer, and say why it failed when it did. */
export async function checkAnswer(task: BenchTask, answer: string): Promise<string | undefined> {
  const clean = tidy(answer);
  const lower = clean.toLowerCase();
  switch (task.check.type) {
    case 'equals': {
      // Spacing around a comma is formatting, not an answer: "1, 2, 5, 9" and "1,2,5,9" are the
      // Same list, and a check that calls the first one wrong measures the model's spaces.
      const flat = (text: string) => text.replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ');
      return flat(lower) === flat(task.check.value.toLowerCase())
        ? undefined
        : `expected ${task.check.value}, got ${lower.slice(0, 120)}`;
    }
    case 'regex':
      return new RegExp(task.check.value, 'i').test(clean)
        ? undefined
        : `no match for ${task.check.value} in ${clean.slice(0, 120)}`;
    case 'words': {
      const count = clean.split(/\s+/).filter(Boolean).length;
      return count === Number(task.check.value)
        ? undefined
        : `expected ${task.check.value} words, got ${count}`;
    }
    case 'code': {
      const { runInNewContext } = await import('node:vm');
      try {
        // The newline matters: an answer that ends in a line comment would otherwise swallow
        // The assertion and fail as a syntax error that the model did not cause.
        const result = runInNewContext(`${clean}\n;\n${task.check.value}`, {}, { timeout: 1_000 });
        return result === true ? undefined : `the check returned ${String(result)}`;
      } catch (error) {
        return `the code did not run: ${(error as Error).message}`;
      }
    }
  }
}

export function summarise(results: TaskResult[]) {
  const by = (difficulty: BenchTask['difficulty']) => {
    const rows = results.filter((row) => row.difficulty === difficulty);
    return { passed: rows.filter((row) => row.pass).length, total: rows.length };
  };
  // A request that never produced an answer is counted apart from an answer that was wrong.
  // The first is a provider or network problem; the second is the model's answer.
  const errored = results.filter(
    (row) => row.reason?.startsWith('status ') || row.reason?.startsWith('request failed'),
  ).length;
  return {
    passed: results.filter((row) => row.pass).length,
    total: results.length,
    errors: errored,
    wrong: results.length - results.filter((row) => row.pass).length - errored,
    light: by('light'),
    standard: by('standard'),
    hard: by('hard'),
  };
}

/**
 * The gap between tasks that keeps a run under the provider's own published ceiling.
 * A run that trips a rate limit measured the limiter, not the model, so the gap is a floor:
 * a smaller `--delay-ms` is raised to it rather than obeyed.
 */
export function pacingFor(
  provider: { requestsPerMinute?: number },
  requestedDelayMs: number,
): { delayMs: number; floorMs: number } {
  const floorMs = provider.requestsPerMinute
    ? Math.ceil(60_000 / provider.requestsPerMinute) + 250
    : 0;
  return { delayMs: Math.max(requestedDelayMs, floorMs), floorMs };
}

/**
 * Why a run cannot stand as a measurement, or undefined when every task got an answer.
 * A task that never answered is not a wrong answer, and a run that lost tasks to a rate limit
 * or a cooling provider measured the pipeline rather than the model.
 */
export function invalidReason(results: TaskResult[]): string | undefined {
  const errored = results.filter(
    (row) => row.reason?.startsWith('status ') || row.reason?.startsWith('request failed'),
  );
  if (errored.length === 0) return undefined;
  const statuses = [...new Set(errored.map((row) => row.reason?.split(' ')[1] ?? '?'))].sort();
  return `${errored.length} task(s) never got an answer (status ${statuses.join(', ')})`;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const provider = args[args.indexOf('--provider') + 1];
  const outIndex = args.indexOf('--out');
  const out = outIndex >= 0 ? args[outIndex + 1] : undefined;
  const keyFileIndex = args.indexOf('--key-file');
  const keyFile = keyFileIndex >= 0 ? args[keyFileIndex + 1] : undefined;
  const delayIndex = args.indexOf('--delay-ms');
  // A free tier with a per-minute ceiling needs spacing between tasks, or the run measures the
  // Rate limiter instead of the provider.
  const delayMs = delayIndex >= 0 ? Number(args[delayIndex + 1]) : 0;
  if (!provider || provider.startsWith('--')) {
    console.error('usage: tsx scripts/model-bench.ts --provider <name> [--out <file>]');
    return 2;
  }
  const chosen = freeTierChain.filter((entry) => entry.name === provider);
  if (chosen.length === 0) {
    console.error(`no provider named ${provider} in the free-tier chain`);
    return 2;
  }
  const keyed = chosen[0]!.keyEnv;
  if (keyFile && keyed && !process.env[keyed]) {
    // The key is read here and handed to the router as an environment value: it is never an
    // Argument, never printed, and never written into the result file.
    const { readFile } = await import('node:fs/promises');
    process.env[keyed] = (await readFile(keyFile, 'utf8')).trim();
  }
  if (keyed && !process.env[keyed]) {
    // A missing key is a skip with a reason, not a zero: nothing was measured.
    const skipped = {
      runAt: new Date().toISOString(),
      taskSetVersion: '1',
      provider,
      model: chosen[0]!.model,
      skipped: `no key in ${keyed}`,
      results: [],
      summary: { passed: 0, total: 0 },
    };
    if (out) {
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, `${JSON.stringify(skipped, null, 2)}\n`);
    }
    console.log(`skipped: ${provider} needs ${keyed}, which is not set`);
    return 0;
  }

  const { readFile } = await import('node:fs/promises');
  const set = JSON.parse(await readFile(tasksPath, 'utf8')) as {
    version: string;
    tasks: BenchTask[];
  };
  const app = Fastify({ logger: false });
  registerFreeTierGateway(app, {
    chain: chosen,
    cache: false,
    probe: false,
    allowOptIn: args.includes('--allow-opt-in'),
    ownerContent: false,
  });
  const pacing = pacingFor(chosen[0]!, delayMs);
  const perDay = chosen[0]!.requestsPerDay;
  const planned = perDay ? set.tasks.slice(0, perDay) : set.tasks;
  if (planned.length < set.tasks.length)
    console.log(
      `${provider} allows ${perDay} requests a day, so this run covers ${planned.length} of ${set.tasks.length} tasks`,
    );
  const results: TaskResult[] = [];
  if (out && args.includes('--resume')) {
    // A run that is cut short keeps what it measured: the file holds one row per task that
    // Answered, and a second call picks up the rest instead of paying for the same tasks twice.
    const { readFile } = await import('node:fs/promises');
    const prior = await readFile(out, 'utf8').catch(() => undefined);
    if (prior) {
      for (const row of (JSON.parse(prior) as { results?: TaskResult[] }).results ?? [])
        results.push(row);
    }
    console.log(`resumed with ${results.length} of ${set.tasks.length} tasks already measured`);
  }
  const save = async () => {
    if (!out) return;
    await mkdir(dirname(out), { recursive: true });
    await writeFile(
      out,
      `${JSON.stringify(
        {
          runAt: new Date().toISOString(),
          taskSetVersion: set.version,
          provider,
          model: chosen[0]!.model,
          pacing: {
            delayMs: pacing.delayMs,
            floorMs: pacing.floorMs,
            tasksAttempted: planned.length,
          },
          results,
          summary: summarise(results),
        },
        null,
        2,
      )}\n`,
    );
  };
  const done = new Set(results.map((row) => row.id));
  for (const [index, task] of planned.entries()) {
    if (done.has(task.id)) continue;
    if (index > 0 && pacing.delayMs > 0)
      await new Promise((done) => setTimeout(done, pacing.delayMs));
    const startedAt = Date.now();
    let answer = '';
    let failure: string | undefined;
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/free-tier/chat/completions',
        payload: { model: chosen[0]!.model, messages: [{ role: 'user', content: task.prompt }] },
      });
      const ms = Date.now() - startedAt;
      if (response.statusCode !== 200) {
        results.push({
          id: task.id,
          difficulty: task.difficulty,
          pass: false,
          ms,
          reason: `status ${response.statusCode}`,
        });
        await save();
        continue;
      }
      const body = response.json() as { choices?: Array<{ message?: { content?: string } }> };
      answer = body.choices?.[0]?.message?.content ?? '';
      failure = await checkAnswer(task, answer);
      results.push({
        id: task.id,
        difficulty: task.difficulty,
        pass: !failure,
        ms,
        reason: failure,
      });
      await save();
    } catch (error) {
      results.push({
        id: task.id,
        difficulty: task.difficulty,
        pass: false,
        ms: Date.now() - startedAt,
        reason: `request failed: ${(error as Error).message}`,
      });
      await save();
    }
  }
  await app.close();
  const invalid = invalidReason(results);
  const record = {
    runAt: new Date().toISOString(),
    taskSetVersion: set.version,
    provider,
    model: chosen[0]!.model,
    pacing: {
      delayMs: pacing.delayMs,
      floorMs: pacing.floorMs,
      requestsPerMinute: chosen[0]!.requestsPerMinute ?? null,
      requestsPerDay: perDay ?? null,
      tasksInSet: set.tasks.length,
      tasksAttempted: planned.length,
      partial: planned.length < set.tasks.length,
    },
    invalid: invalid !== undefined,
    ...(invalid ? { invalidReason: invalid } : {}),
    results,
    summary: summarise(results),
  };
  if (out) {
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, `${JSON.stringify(record, null, 2)}\n`);
  }
  console.log(JSON.stringify(record.summary));
  return 0;
}

if (process.argv[1]?.endsWith('model-bench.ts')) process.exit(await main());
