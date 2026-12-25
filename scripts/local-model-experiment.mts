#!/usr/bin/env node
// The experiment behind the token claim: the same tasks, run twice, once with the declarations the
// Keyed path sends and once with the compact ones the local road sends.
//
// Run: pnpm run experiment:local-model
//
// Nothing here estimates. Each row is a real request to a real server, and the numbers are the
// Server's own: prompt and completion tokens from its usage block, seconds from the wall clock, and
// Whether a tool call came back at all. The tasks are printed, so anyone can run this again on any
// Machine and compare.
//
// A refusal is a result, not a crash: a turn that does not fit the context is printed with the
// Server's own reason, because that is the difference the change is supposed to make.

import { createLocalModel } from '../src/providers/local-model/install.ts';
import {
  localModelContextTokens,
  localModelId,
  localModelPort,
} from '../src/providers/local-model/registry.ts';
import { systemPrompt } from '../src/runtime/prompt.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';
import { briefDeclaration, withDetail } from '../src/shared/tool-declaration.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--base-url');
const baseUrl = at >= 0 ? (args[at + 1] ?? '') : `http://127.0.0.1:${localModelPort}/v1`;

const tasks = ['Send Sara a message that I will be ten minutes late.', 'What is 17 times 24?'];

type Tool = { name: string; description?: string; parameters?: unknown };
const definitions = Object.values(toolDefinitions as unknown as Record<string, Tool>);

const variants = {
  // What a keyed provider receives today: every description and the guidance behind it.
  'before: full declarations': definitions.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: withDetail(tool).description,
      parameters: tool.parameters,
    },
  })),
  // What the free tier and this road send: the first sentence, and the parameter schema without prose.
  'after: compact declarations': definitions.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: briefDeclaration(tool).description,
      parameters: briefDeclaration(tool).parameters,
    },
  })),
};

const own = at < 0 ? createLocalModel({ enabled: true }) : undefined;
const status = await own?.prepare();
if (own && !status?.ready) {
  console.log(`local model: ${status?.state} — ${status?.message ?? 'not running'}`);
  process.exit(2);
}
const system = systemPrompt({} as never);

console.log(`endpoint ${baseUrl}, context ${localModelContextTokens}, ${definitions.length} tools`);
for (const task of tasks) {
  console.log(`\ntask: ${task}`);
  for (const [label, tools] of Object.entries(variants)) {
    const body = {
      model: localModelId,
      temperature: 0,
      stream: false,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: task },
      ],
      tools,
    };
    const chars = JSON.stringify(body).length;
    const started = Date.now();
    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(600_000),
      });
      const answer = (await response.json()) as {
        error?: { message?: string };
        usage?: { prompt_tokens?: number; completion_tokens?: number };
        choices?: Array<{
          message?: {
            content?: string;
            tool_calls?: Array<{ function?: { name?: string; arguments?: string } }>;
          };
        }>;
      };
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (!response.ok) {
        console.log(
          `  ${label.padEnd(28)} ${String(chars).padStart(7)} chars  refused in ${seconds} s: ${answer.error?.message ?? response.status}`,
        );
        continue;
      }
      const call = answer.choices?.[0]?.message?.tool_calls?.[0]?.function;
      const said = answer.choices?.[0]?.message?.content?.trim() ?? '';
      console.log(
        `  ${label.padEnd(28)} ${String(chars).padStart(7)} chars  prompt ${answer.usage?.prompt_tokens}  completion ${answer.usage?.completion_tokens}  ${seconds} s  ${
          call
            ? `called ${call.name} ${call.arguments}`
            : `no tool call; it said ${JSON.stringify(said.slice(0, 80))}`
        }`,
      );
    } catch (error) {
      console.log(`  ${label.padEnd(28)} failed: ${(error as Error).message}`);
    }
  }
}
await own?.close();
