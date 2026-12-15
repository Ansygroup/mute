/**
 * What a request may say about tools, and what it may not.
 *
 * A request that declares `tool_choice: "none"` tells the provider the model must not call a tool.
 * A model that calls one anyway is then a provider-side error, and the provider ends the call:
 * measured 2026-12-15, `groq / openai/gpt-oss-120b: Tool choice is none, but model called a tool
 * (HTTP 200)`, after the first provider had already answered 200 in 138 ms. The answer that had
 * arrived was thrown away by a rule we wrote and the model broke.
 *
 * The rule here is the one the contract needs: a turn that may not use tools declares no tools,
 * and says nothing about choosing between them. `none` is not a safety net, it is a contradiction
 * waiting for a model to disagree with it.
 */
export function withoutToolChoiceNone<T extends object>(options: T | undefined): T | undefined {
  if (!options || (options as { toolChoice?: unknown }).toolChoice !== 'none') return options;
  const { toolChoice: _dropped, ...rest } = options as T & { toolChoice?: unknown };
  return rest as T;
}
