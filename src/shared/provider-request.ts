/**
 * The provider request, decided in one place.
 *
 * Two roads reach a provider: the free-tier gateway, and the runtime calling the provider with
 * its own key. A setting written on one road was invisible to the other, and the same model
 * answered on one and came back empty on the other: measured 2026-12-15, openai/gpt-oss-20b
 * spent completion_tokens 80 of 80 and then 512 of 512 on thinking through the runtime, while
 * the gateway sent reasoning_effort low and got content in 64 tokens, twice.
 *
 * So the extras live here, keyed by the provider's model id, and both roads finalize the body
 * through `finalProviderBody`. A field the caller already set is left alone: the caller knows
 * what it asked for, and this table only fills what neither road was setting.
 */

/**
 * What a model needs sent with every request, keyed by the provider's model id.
 *
 * A reasoning model left to its own effort spends the answer's budget on thinking, and a model
 * with thinking on by default spends it the same way. Both are turned down here rather than at
 * the call site, because there are two call sites and only one of them remembered.
 */
export const providerRequestExtras: Readonly<Record<string, Record<string, unknown>>> = {
  'openai/gpt-oss-20b': { reasoning_effort: 'low' },
  'nvidia/nemotron-3.5-lightning-30b-a3b': { chat_template_kwargs: { enable_thinking: false } },
};

/** The extras for one model, or nothing when the model needs none. */
export function requestExtrasFor(model: string): Record<string, unknown> | undefined {
  const extras = providerRequestExtras[model];
  return extras ? { ...extras } : undefined;
}

/**
 * The body as it will leave for the provider.
 *
 * Called by the gateway before it sends, and by the runtime's own call before it sends. Nothing
 * else adds these fields, so a road that skips this function is a road that sends none of them.
 */
export function finalProviderBody(
  body: Record<string, unknown>,
  model: string,
): Record<string, unknown> {
  const extras = requestExtrasFor(model);
  // An empty tool list is not sent: measured 2026-12-17 against text.pollinations.ai with model
  // `openai-fast`, no `tools` key is a 200 and `tools: []` is a 400 "Invalid model or alias:
  // \"openai/gpt-6-luna:classic\"" - the same body, a refusal that names a model instead of the
  // Field it refused. That 400 read as our own bad model name through a whole soak leg. Both roads
  // Pass through here, which is why the rule lives here rather than at one call site.
  const emptyTools = Array.isArray(body.tools) && body.tools.length === 0;
  if (!extras && !emptyTools) return body;
  const final: Record<string, unknown> = { ...body };
  if (emptyTools) delete final.tools;
  for (const [key, value] of Object.entries(extras ?? {})) {
    if (final[key] !== undefined) continue;
    final[key] =
      value && typeof value === 'object' && !Array.isArray(value)
        ? { ...(value as Record<string, unknown>) }
        : value;
  }
  return final;
}
