// Original local model driver (2026-12-26).
// Default is a deterministic stand-in: no network, no keys, no accounts.
// Replacement is by injection (a future real driver object with the same
// complete() shape) or by selecting a registered local driver via env.
// Env can never name a module path, URL, or key: unknown values fail closed.
import { createHash } from "node:crypto";

const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");
// Rough, honest unit estimate for the stand-in only (not a provider price).
const unitsFor = (text) => Math.max(1, Math.ceil(text.length / 4));

export class StandInModelDriver {
  constructor({ name = "standin-1" } = {}) {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw new TypeError(`bad model name: ${name}`);
    this.name = name;
    this.kind = "standin";
  }
  async complete({ prompt, maxUnits = 1000 } = {}) {
    if (typeof prompt !== "string" || prompt.length === 0)
      throw new TypeError("prompt must be a non-empty string");
    if (!(maxUnits > 0)) throw new TypeError("maxUnits must be > 0");
    const inputUnits = unitsFor(prompt);
    if (inputUnits > maxUnits)
      throw new Error(`prompt needs ~${inputUnits} units, over maxUnits ${maxUnits}; not started`);
    // Deterministic synthetic completion: echoes a bounded digest of the
    // prompt, never invents external facts, identical input -> identical out.
    const digest = sha256(prompt).slice(0, 16);
    const firstLine = prompt.split("\n")[0].slice(0, 80);
    const text = `[stand-in ${this.name}] ${firstLine} :: digest=${digest}`;
    const outputUnits = unitsFor(text);
    return {
      text,
      model: this.name,
      driver: this.kind,
      usageUnits: inputUnits + outputUnits,
      inputUnits,
      outputUnits,
      evidence: { ref: `model:${this.name}:${digest}` },
    };
  }
}

/** Echo driver: second registered local option, proves env switching works. */
export class EchoModelDriver {
  constructor() { this.name = "echo-1"; this.kind = "echo"; }
  async complete({ prompt, maxUnits = 1000 } = {}) {
    if (typeof prompt !== "string" || prompt.length === 0)
      throw new TypeError("prompt must be a non-empty string");
    const text = prompt.slice(0, 200);
    const usageUnits = unitsFor(prompt) + unitsFor(text);
    if (usageUnits > maxUnits) throw new Error("over maxUnits; not started");
    return {
      text, model: this.name, driver: this.kind, usageUnits,
      inputUnits: unitsFor(prompt), outputUnits: unitsFor(text),
      evidence: { ref: `model:echo-1:${sha256(prompt).slice(0, 16)}` },
    };
  }
}

const REGISTRY = {
  standin: (env) => new StandInModelDriver({ name: env.MUTE_MODEL_NAME || "standin-1" }),
  echo: () => new EchoModelDriver(),
};

/**
 * env: MUTE_MODEL_DRIVER = standin|echo (default standin),
 *      MUTE_MODEL_NAME   = label for the stand-in only.
 * Any key-shaped env is refused: this layer accepts no credentials at all.
 * `injected` (object with complete()) wins over env — that is the seam a
 * future real, separately-approved driver plugs into.
 */
export function createModelDriver({ env = {}, injected = null } = {}) {
  if (injected) {
    if (typeof injected.complete !== "function")
      throw new TypeError("injected model driver needs complete()");
    return injected;
  }
  for (const k of Object.keys(env))
    if (/KEY|TOKEN|SECRET|PASSWORD/i.test(k) && env[k])
      throw new Error(`refusing credential env ${k}: local drivers take no keys`);
  const name = env.MUTE_MODEL_DRIVER || "standin";
  const make = REGISTRY[name];
  if (!make) throw new Error(`unknown MUTE_MODEL_DRIVER: ${name} (allowed: ${Object.keys(REGISTRY).join(", ")})`);
  return make(env);
}
