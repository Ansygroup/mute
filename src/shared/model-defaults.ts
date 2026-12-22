import type { ModelChoice, ModelEffort, ModelMethod, ModelProvider } from './models.ts';
import { rankingFor } from './model-ranking.ts';

export const agentModels: Partial<Record<ModelProvider, string>> = {
  'ant-ling': 'Ling-3.1-flash',
  anthropic: 'claude-opus-5-5',
  azure: 'gpt-6.1-sol',
  baseten: 'moonshotai/Kimi-K3',
  cerebras: 'qwen-3.8-27b',
  'cloudflare-ai-gateway': 'gpt-6.1-sol',
  'cloudflare-workers-ai': '@cf/moonshotai/kimi-k2.7-code',
  deepseek: 'deepseek-flash',
  fireworks: 'accounts/fireworks/models/kimi-k3',
  // No default on Google: its free tier trains on what it receives, so the model
  // Stays an explicit choice the owner makes with the warning in front of him.
  groq: 'qwen/qwen3.8-27b',
  huggingface: 'moonshotai/Kimi-K3',
  'kimi-coding': 'k3',
  meta: 'muse-spark-1.3',
  minimax: 'MiniMax-M3',
  'minimax-cn': 'MiniMax-M3',
  mistral: 'mistral-large-4',
  moonshotai: 'kimi-k3',
  'moonshotai-cn': 'kimi-k3',
  nvidia: 'z-ai/glm-5.3-flash',
  openai: 'gpt-6.1-sol',
  opencode: 'gpt-6.1-sol',
  'opencode-go': 'kimi-k3',
  openrouter: 'openai/gpt-6.1-sol',
  hostinger: 'default-hostinger',
  'qwen-token-plan': 'qwen3.8-max',
  'qwen-token-plan-cn': 'qwen3.8-max',
  'qwen-token-plan-individual': 'qwen3.8-max',
  radius: 'balanced',
  together: 'moonshotai/Kimi-K3',
  'vercel-ai-gateway': 'openai/gpt-6.1-sol',
  xai: 'grok-4.7',
  xiaomi: 'mimo-v2.6-pro',
  'xiaomi-token-plan-ams': 'mimo-v2.6-pro',
  'xiaomi-token-plan-cn': 'mimo-v2.6-pro',
  'xiaomi-token-plan-sgp': 'mimo-v2.6-pro',
  zai: 'glm-5.3-flash',
  'zai-coding-cn': 'glm-5.3-flash',
};

export const memoryModels: Partial<Record<ModelProvider, string>> = {
  openai: 'gpt-6-luna',
  anthropic: 'claude-haiku-5-5',
  openrouter: 'openai/gpt-6-luna',
  hostinger: 'gpt-6-luna',
  google: 'gemini-3.8-flash',
  'google-vertex': 'gemini-3.8-flash',
  mistral: 'mistral-small-latest',
  opencode: 'gpt-6-luna',
  'vercel-ai-gateway': 'openai/gpt-6-luna',
  radius: 'cheap',
};

export function defaultModel(provider: ModelProvider, models: ModelChoice[], method?: ModelMethod) {
  if (provider === 'amazon-bedrock' && models.length > 1) return undefined;
  const preferred =
    (provider === 'openai' && models.find((model) => model.id === 'gpt-6.2-sol')) ||
    (method === 'subscription' && models.find((model) => model.id === 'gpt-6-sol')) ||
    models.find((model) => model.id === agentModels[provider]);
  if (preferred || provider === 'google') return preferred;
  return models[0];
}

/**
 * The model a person's own key should land on when the provider publishes no default.
 *
 * Bedrock returns no default when it lists more than one model, so a key pasted for it used to
 * Leave the person on "it uses no model yet" with nothing to press (measured on the 0.10.22
 * Installer, run 50936367051, for a Google key; the same rule applies to every provider that does
 * Not train on what it receives). The strongest model the connection offers is the answer: the
 * Published intelligence index where a row matches, and the widest context window where none does.
 */
export function strongestModel(provider: ModelProvider, models: ModelChoice[]) {
  const ranked = models
    .map((choice) => ({ choice, row: rankingFor(provider, choice.id) }))
    .filter(({ row }) => row.status === 'matched' && typeof row.intelligence === 'number');
  if (ranked.length)
    return ranked.sort((a, b) => (b.row.intelligence ?? 0) - (a.row.intelligence ?? 0))[0].choice;
  return [...models].sort((a, b) => b.contextWindow - a.contextWindow)[0];
}

export function defaultEffort(model: ModelChoice): ModelEffort {
  return (
    (['medium', 'high'] as const).find((effort) => model.efforts.includes(effort)) ??
    model.efforts[0]
  );
}
