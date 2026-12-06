#!/usr/bin/env node
// Measures latency and observed rate limits of free-tier LLM providers.
// Keys come from environment variables only and are never printed or logged.
// Usage: node scripts/free-tier-probe.mjs [--probes N] [--provider name,...] [--json out.json]

const providers = [
  {
    name: 'opencode-zen',
    baseUrl: 'https://opencode.ai/zen/v1',
    model: 'mimo-v2.6-flash-free',
    // Keyless, shared-IP quota.
    keyEnv: null,
  },
  {
    name: 'pollinations',
    baseUrl: 'https://text.pollinations.ai/openai',
    model: 'openai-fast',
    // Keyless, anonymous tier.
    keyEnv: null,
  },
  {
    name: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-20b',
    keyEnv: 'GROQ_API_KEY',
  },
  {
    name: 'cerebras',
    baseUrl: 'https://api.cerebras.ai/v1',
    model: 'llama3.1-8b',
    keyEnv: 'CEREBRAS_API_KEY',
  },
  {
    name: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.8-flash',
    keyEnv: 'GEMINI_API_KEY',
  },
  {
    name: 'openrouter-free',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'baidu/ernie-5.5-flash-preview:free',
    keyEnv: 'OPENROUTER_API_KEY',
  },
];

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const probes = Number(flag('probes', '10'));
const only = flag('provider', '')?.split(',').filter(Boolean);
const jsonOut = flag('json', '');

const prompt = [{ role: 'user', content: 'Reply with the single word: OK' }];

async function probeOnce(provider, key) {
  const headers = { 'content-type': 'application/json' };
  if (key) headers.authorization = `Bearer ${key}`;
  const started = performance.now();
  try {
    const response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: provider.model, messages: prompt, max_tokens: 8 }),
      signal: AbortSignal.timeout(30_000),
    });
    const latencyMs = Math.round(performance.now() - started);
    const body = await response.text();
    let errorType;
    if (!response.ok) {
      try {
        const parsed = JSON.parse(body);
        errorType = parsed?.error?.type ?? parsed?.error?.code ?? 'http_error';
      } catch {
        errorType = 'http_error';
      }
    }
    return {
      ok: response.ok,
      status: response.status,
      latencyMs,
      errorType,
      retryAfter: response.headers.get('retry-after'),
      rateLimitRemaining:
        response.headers.get('x-ratelimit-remaining-requests') ??
        response.headers.get('x-ratelimit-remaining'),
      rateLimitReset:
        response.headers.get('x-ratelimit-reset-requests') ??
        response.headers.get('x-ratelimit-reset'),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      latencyMs: Math.round(performance.now() - started),
      errorType: error?.name === 'TimeoutError' ? 'timeout' : 'network_error',
    };
  }
}

const percentile = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

const results = [];
for (const provider of providers) {
  if (only?.length && !only.includes(provider.name)) continue;
  const key = provider.keyEnv ? process.env[provider.keyEnv] : undefined;
  if (provider.keyEnv && !key) {
    results.push({ provider: provider.name, skipped: `no ${provider.keyEnv} in environment` });
    continue;
  }
  const samples = [];
  for (let i = 0; i < probes; i++) {
    samples.push(await probeOnce(provider, key));
  }
  const ok = samples.filter((sample) => sample.ok);
  const latencies = ok.map((sample) => sample.latencyMs).sort((a, b) => a - b);
  results.push({
    provider: provider.name,
    model: provider.model,
    keyless: !provider.keyEnv,
    probes: samples.length,
    ok: ok.length,
    rateLimited: samples.filter((sample) => sample.status === 429).length,
    errors: Object.fromEntries(
      Object.entries(
        samples
          .filter((sample) => !sample.ok)
          .reduce((acc, sample) => {
            const key = `${sample.status}:${sample.errorType}`;
            acc[key] = (acc[key] ?? 0) + 1;
            return acc;
          }, {}),
      ),
    ),
    latencyMs: ok.length
      ? {
          min: latencies[0],
          p50: percentile(latencies, 50),
          p95: percentile(latencies, 95),
          max: latencies.at(-1),
        }
      : undefined,
    rateLimitHeaders: samples.some((sample) => sample.rateLimitRemaining || sample.retryAfter)
      ? {
          remaining: samples.find((sample) => sample.rateLimitRemaining)?.rateLimitRemaining,
          reset: samples.find((sample) => sample.rateLimitReset)?.rateLimitReset,
          retryAfter: samples.find((sample) => sample.retryAfter)?.retryAfter,
        }
      : undefined,
  });
}

const report = { at: new Date().toISOString(), probesPerProvider: probes, results };
const json = JSON.stringify(report, null, 2);
if (jsonOut) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(jsonOut, json);
  console.log(`wrote ${jsonOut}`);
} else {
  console.log(json);
}
