import { summariseAtCharacters } from '../../shared/request-ceiling.ts';

export function modelContext<
  T extends { provider: string; id: string; contextWindow: number; maxTokens: number },
>(model: T, companion?: Pick<T, 'contextWindow' | 'maxTokens'>) {
  const routed =
    model.provider === 'openrouter' && ['openrouter/free', 'openrouter/auto'].includes(model.id);
  const window = Math.min(
    model.contextWindow,
    companion?.contextWindow ?? Infinity,
    routed ? 8192 : Infinity,
  );
  const compact = window < 65_536;
  return {
    model: {
      ...model,
      contextWindow: window,
      maxTokens: Math.min(
        model.maxTokens,
        companion?.maxTokens ?? Infinity,
        model.provider === 'openrouter' || model.provider === 'hostinger' ? 32_768 : Infinity,
        Math.floor(window / (compact ? 4 : 2)),
      ),
    },
    compact,
    margin: Math.min(2048, Math.max(128, Math.floor(window / 16))),
    // What fits the fixed overhead (the system prompt and the tool descriptions) is its own
    // Number, so the point where older turns are summarised can move without moving it. These
    // Are the values it had while it shared the compaction settings.
    toolBudget: {
      reserveTokens: compact ? Math.floor(window / 2) : Math.max(16_384, window - 256_000),
      keepRecentTokens: compact
        ? Math.floor(window / 8)
        : Math.max(0, Math.round(Math.min(256_000, window - 16_384) / 3)),
    },
    compaction: {
      enabled: true,
      // The session is compacted on the measured request size, not on the model window, so the
      // Window threshold is out of the way: reserveTokens at the window means any session is
      // Eligible, and the character trigger in the provider decides when it is turned on. The
      // Recent share keeps about half the request budget, at the 3-characters-a-token floor.
      reserveTokens: window,
      keepRecentTokens: Math.ceil(summariseAtCharacters / 2 / 3),
    },
    toolOutput: {
      maxBytes: Math.floor(window / 2),
      maxTokens: Math.floor(window / 8),
      previewCharacters: 1000,
    },
  };
}
