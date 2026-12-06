export type TrustDecision = { allowed: true } | { allowed: false; reason: string };

/** The one trust check. Every tool call is judged here, whatever the tool is. */
export type TrustCheck<Context> = (
  context: Context,
  toolName: string,
  input: unknown,
) => TrustDecision | Promise<TrustDecision>;

export type Handler<Context, Input, Output> = (context: Context, input: Input) => Promise<Output>;

export class TrustRefusal extends Error {
  readonly toolName: string;
  constructor(toolName: string, reason: string) {
    super(`${toolName} was not allowed: ${reason}`);
    this.name = 'TrustRefusal';
    this.toolName = toolName;
  }
}

/**
 * Queue design (approvals): a tool's own guard can add limits, but it only ever runs after the one
 * trust check. The handler that comes back cannot be reached without passing that check: there is
 * no ungated copy to call by mistake. A check that throws counts as a refusal, never as a pass.
 */
export function gated<Context, Input, Output>(
  toolName: string,
  handler: Handler<Context, Input, Output>,
  check: TrustCheck<Context>,
): Handler<Context, Input, Output> {
  return async (context, input) => {
    let decision: TrustDecision;
    try {
      decision = await check(context, toolName, input);
    } catch {
      throw new TrustRefusal(toolName, 'the trust check failed to run');
    }
    if (decision.allowed !== true) throw new TrustRefusal(toolName, decision.reason);
    return handler(context, input);
  };
}

/** Gates a whole set of handlers at once, so a tool added later is gated too. */
export function gatedRegistry<Context>(
  handlers: Record<string, Handler<Context, never, unknown>>,
  check: TrustCheck<Context>,
): Record<string, Handler<Context, never, unknown>> {
  const out: Record<string, Handler<Context, never, unknown>> = {};
  for (const [name, handler] of Object.entries(handlers)) out[name] = gated(name, handler, check);
  return out;
}
