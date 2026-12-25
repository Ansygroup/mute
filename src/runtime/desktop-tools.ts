import { Type } from '@sinclair/typebox';
import type { RuntimeContext } from '../ports/agent.ts';
import type { ToolCallDecision } from '../shared/autonomy.ts';
import type { MuteTool } from './tools.ts';
import { describeDesktopAct, type DesktopAsk, type DesktopSeen } from './desktop-gate.ts';
import { desktopPayload } from './desktop-payload.ts';
import { actReceipt } from './desktop-receipt.ts';

/*
 * The desktop hand's six tools, declared only when the turn carries the hand.
 *
 * The flag that decides whether a turn carries one is `MUTE_DESKTOP_HAND`, read in
 * src/server/composition.ts, which also owns the binary. Turning it on is the owner's decision, not
 * a default: with the flag off the context carries no hand, this builder returns an empty list, and
 * the model's tool list, the guidance catalog and the process table are exactly what they were.
 * tests/desktop-hand-flag.test.ts proves both halves.
 *
 * Every call is gated before it runs, and not by this file: `runTool` in src/runtime/index.ts sends
 * every declared tool through `decideToolCall` with the name the registry gave it, and the six
 * names are classified in src/shared/autonomy.ts (desktop_observe and session_status unattended,
 * the other four the owner's). A tool declared here is therefore closed on a turn with nobody in it
 * by the same line that closes every other tool.
 *
 * One child per call, started and stopped inside the call by the server layer: a child that
 * outlived its turn would hold the display for a turn that already ended. Measured 2026-12-17 on
 * the built binary under Xvfb, three start-call-stop rounds: 0.47 s for the first in a process,
 * then 0.15 s and 0.14 s.
 */

export const desktopHandTools = [
  'desktop_observe',
  'desktop_act',
  'overlay_annotate',
  'session_status',
  'session_resume',
  'session_stop',
] as const;

export type DesktopHandTool = (typeof desktopHandTools)[number];

/* What each tool says it does. The schemas below are the binary's own, dumped from tools/list. A dump
   is only as good as the binary it came from: re-dump when the binary moves, because a stale copy
   rejects a call the binary would have taken, and the model reads the refusal as its own mistake. */
const descriptions: Record<DesktopHandTool, string> = {
  desktop_observe:
    "Capture a JPEG of the owner's screen and the display geometry it was taken in, without the overlay. Reading the screen, so it may run with nobody watching.",
  desktop_act:
    "Submit one action or one semantic update to the desktop hand: provide either action or update, not both, and pass the observed envelope back so a stale action is refused. Moves the pointer or types, so it is the owner's to approve.",
  overlay_annotate:
    "Draw shapes on the captured desktop, or clear the canvas with an empty list. It writes to what the owner sees, so it is the owner's to approve.",
  session_status:
    'Read the session state and its revision counters. A read, so it may run with nobody watching.',
  session_resume:
    "Resume a paused or stopped session. It restarts automation on the owner's machine, so it is the owner's to approve.",
  session_stop:
    "Stop automation, release held input and flush audio. Ending a session changes what the owner's machine is doing, so it is the owner's to approve.",
};

/* The binary's own input schemas, dumped from tools/list, so a call is declared as it is checked.
   Verbatim is a claim about the dump, not a promise that it is current: the one place that decides
   whether a call is well formed is the binary, and this copy has to follow it. */
const schemas: Record<DesktopHandTool, Record<string, unknown>> = {
  desktop_observe: {
    additionalProperties: false,
    properties: {
      max_size: { items: { minimum: 1, type: 'integer' }, maxItems: 2, minItems: 2, type: 'array' },
      monitor_id: { minLength: 1, type: 'string' },
    },
    type: 'object',
  },
  desktop_act: {
    additionalProperties: false,
    properties: {
      action: {
        additionalProperties: false,
        description:
          'Exactly one action key (for stopping or clearing overlays, use session_stop or overlay_annotate with shapes: []).',
        maxProperties: 1,
        minProperties: 1,
        properties: {
          arrow: {
            properties: {
              from: {
                properties: {
                  x: { maximum: 1, minimum: 0, type: 'number' },
                  y: { maximum: 1, minimum: 0, type: 'number' },
                },
                required: ['x', 'y'],
                type: 'object',
              },
              to: {
                properties: {
                  x: { maximum: 1, minimum: 0, type: 'number' },
                  y: { maximum: 1, minimum: 0, type: 'number' },
                },
                required: ['x', 'y'],
                type: 'object',
              },
            },
            required: ['from', 'to'],
            type: 'object',
          },
          box: {
            properties: {
              bounds: {
                properties: {
                  height: { minimum: 0, type: 'integer' },
                  width: { minimum: 0, type: 'integer' },
                  x: { type: 'integer' },
                  y: { type: 'integer' },
                },
                required: ['x', 'y', 'width', 'height'],
                type: 'object',
              },
            },
            required: ['bounds'],
            type: 'object',
          },
          circle: {
            properties: {
              center: {
                properties: {
                  x: { maximum: 1, minimum: 0, type: 'number' },
                  y: { maximum: 1, minimum: 0, type: 'number' },
                },
                required: ['x', 'y'],
                type: 'object',
              },
              radius_px: { exclusiveMinimum: 0, type: 'number' },
            },
            required: ['center', 'radius_px'],
            type: 'object',
          },
          click: {
            properties: {
              button: { enum: ['left', 'right', 'middle'], type: 'string' },
              count: { maximum: 255, minimum: 1, type: 'integer' },
              target: {
                additionalProperties: false,
                maxProperties: 1,
                minProperties: 1,
                properties: {
                  point: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  query: { type: 'string' },
                },
                type: 'object',
              },
            },
            required: ['target', 'button', 'count'],
            type: 'object',
          },
          drag: {
            properties: {
              from: {
                additionalProperties: false,
                maxProperties: 1,
                minProperties: 1,
                properties: {
                  point: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  query: { type: 'string' },
                },
                type: 'object',
              },
              to: {
                additionalProperties: false,
                maxProperties: 1,
                minProperties: 1,
                properties: {
                  point: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  query: { type: 'string' },
                },
                type: 'object',
              },
            },
            required: ['from', 'to'],
            type: 'object',
          },
          inspect: {
            properties: {
              target: {
                additionalProperties: false,
                maxProperties: 1,
                minProperties: 1,
                properties: {
                  point: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  query: { type: 'string' },
                },
                type: 'object',
              },
            },
            type: 'object',
          },
          key: {
            properties: { chord: { items: { type: 'string' }, minItems: 1, type: 'array' } },
            required: ['chord'],
            type: 'object',
          },
          label: {
            properties: {
              at: {
                properties: {
                  x: { maximum: 1, minimum: 0, type: 'number' },
                  y: { maximum: 1, minimum: 0, type: 'number' },
                },
                required: ['x', 'y'],
                type: 'object',
              },
              text: { type: 'string' },
            },
            required: ['at', 'text'],
            type: 'object',
          },
          move: {
            properties: {
              target: {
                additionalProperties: false,
                maxProperties: 1,
                minProperties: 1,
                properties: {
                  point: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  query: { type: 'string' },
                },
                type: 'object',
              },
            },
            required: ['target'],
            type: 'object',
          },
          scroll: {
            properties: {
              delta: { type: 'integer' },
              target: {
                additionalProperties: false,
                maxProperties: 1,
                minProperties: 1,
                properties: {
                  point: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  query: { type: 'string' },
                },
                type: 'object',
              },
            },
            required: ['target', 'delta'],
            type: 'object',
          },
          text: { type: 'string' },
          wait: {
            properties: {
              nanos: { minimum: 0, type: 'integer' },
              secs: { minimum: 0, type: 'integer' },
            },
            required: ['secs', 'nanos'],
            type: 'object',
          },
        },
        type: 'object',
      },
      envelope: {
        properties: {
          command_id: { type: 'string' },
          generation_id: { minimum: 0, type: 'integer' },
          observation_id: { type: ['integer', 'null'] },
          scene_revision: { minimum: 0, type: 'integer' },
          seq: { minimum: 0, type: 'integer' },
          session_id: { type: 'string' },
        },
        required: ['session_id', 'generation_id', 'seq', 'command_id', 'scene_revision'],
        type: 'object',
      },
      update: {
        additionalProperties: false,
        maxProperties: 1,
        minProperties: 1,
        properties: {
          ready: {
            additionalProperties: false,
            description:
              'Exactly one action key (for stopping or clearing overlays, use session_stop or overlay_annotate with shapes: []).',
            maxProperties: 1,
            minProperties: 1,
            properties: {
              arrow: {
                properties: {
                  from: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  to: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                },
                required: ['from', 'to'],
                type: 'object',
              },
              box: {
                properties: {
                  bounds: {
                    properties: {
                      height: { minimum: 0, type: 'integer' },
                      width: { minimum: 0, type: 'integer' },
                      x: { type: 'integer' },
                      y: { type: 'integer' },
                    },
                    required: ['x', 'y', 'width', 'height'],
                    type: 'object',
                  },
                },
                required: ['bounds'],
                type: 'object',
              },
              circle: {
                properties: {
                  center: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  radius_px: { exclusiveMinimum: 0, type: 'number' },
                },
                required: ['center', 'radius_px'],
                type: 'object',
              },
              click: {
                properties: {
                  button: { enum: ['left', 'right', 'middle'], type: 'string' },
                  count: { maximum: 255, minimum: 1, type: 'integer' },
                  target: {
                    additionalProperties: false,
                    maxProperties: 1,
                    minProperties: 1,
                    properties: {
                      point: {
                        properties: {
                          x: { maximum: 1, minimum: 0, type: 'number' },
                          y: { maximum: 1, minimum: 0, type: 'number' },
                        },
                        required: ['x', 'y'],
                        type: 'object',
                      },
                      query: { type: 'string' },
                    },
                    type: 'object',
                  },
                },
                required: ['target', 'button', 'count'],
                type: 'object',
              },
              drag: {
                properties: {
                  from: {
                    additionalProperties: false,
                    maxProperties: 1,
                    minProperties: 1,
                    properties: {
                      point: {
                        properties: {
                          x: { maximum: 1, minimum: 0, type: 'number' },
                          y: { maximum: 1, minimum: 0, type: 'number' },
                        },
                        required: ['x', 'y'],
                        type: 'object',
                      },
                      query: { type: 'string' },
                    },
                    type: 'object',
                  },
                  to: {
                    additionalProperties: false,
                    maxProperties: 1,
                    minProperties: 1,
                    properties: {
                      point: {
                        properties: {
                          x: { maximum: 1, minimum: 0, type: 'number' },
                          y: { maximum: 1, minimum: 0, type: 'number' },
                        },
                        required: ['x', 'y'],
                        type: 'object',
                      },
                      query: { type: 'string' },
                    },
                    type: 'object',
                  },
                },
                required: ['from', 'to'],
                type: 'object',
              },
              inspect: {
                properties: {
                  target: {
                    additionalProperties: false,
                    maxProperties: 1,
                    minProperties: 1,
                    properties: {
                      point: {
                        properties: {
                          x: { maximum: 1, minimum: 0, type: 'number' },
                          y: { maximum: 1, minimum: 0, type: 'number' },
                        },
                        required: ['x', 'y'],
                        type: 'object',
                      },
                      query: { type: 'string' },
                    },
                    type: 'object',
                  },
                },
                type: 'object',
              },
              key: {
                properties: { chord: { items: { type: 'string' }, minItems: 1, type: 'array' } },
                required: ['chord'],
                type: 'object',
              },
              label: {
                properties: {
                  at: {
                    properties: {
                      x: { maximum: 1, minimum: 0, type: 'number' },
                      y: { maximum: 1, minimum: 0, type: 'number' },
                    },
                    required: ['x', 'y'],
                    type: 'object',
                  },
                  text: { type: 'string' },
                },
                required: ['at', 'text'],
                type: 'object',
              },
              move: {
                properties: {
                  target: {
                    additionalProperties: false,
                    maxProperties: 1,
                    minProperties: 1,
                    properties: {
                      point: {
                        properties: {
                          x: { maximum: 1, minimum: 0, type: 'number' },
                          y: { maximum: 1, minimum: 0, type: 'number' },
                        },
                        required: ['x', 'y'],
                        type: 'object',
                      },
                      query: { type: 'string' },
                    },
                    type: 'object',
                  },
                },
                required: ['target'],
                type: 'object',
              },
              scroll: {
                properties: {
                  delta: { type: 'integer' },
                  target: {
                    additionalProperties: false,
                    maxProperties: 1,
                    minProperties: 1,
                    properties: {
                      point: {
                        properties: {
                          x: { maximum: 1, minimum: 0, type: 'number' },
                          y: { maximum: 1, minimum: 0, type: 'number' },
                        },
                        required: ['x', 'y'],
                        type: 'object',
                      },
                      query: { type: 'string' },
                    },
                    type: 'object',
                  },
                },
                required: ['target', 'delta'],
                type: 'object',
              },
              text: { type: 'string' },
              wait: {
                properties: {
                  nanos: { minimum: 0, type: 'integer' },
                  secs: { minimum: 0, type: 'integer' },
                },
                required: ['secs', 'nanos'],
                type: 'object',
              },
            },
            type: 'object',
          },
          semantic_action: {
            properties: {
              expected_effect: { type: 'string' },
              intent: {
                description:
                  'Use open_url, launch_app, focus_window or clipboard_paste for native operations.',
                type: 'string',
              },
              target: { type: 'string' },
            },
            required: ['intent', 'target', 'expected_effect'],
            type: 'object',
          },
        },
        type: 'object',
      },
    },
    type: 'object',
  },
  overlay_annotate: {
    additionalProperties: false,
    properties: {
      base_revision: { minimum: 0, type: 'integer' },
      envelope: {
        properties: {
          command_id: { type: 'string' },
          generation_id: { minimum: 0, type: 'integer' },
          observation_id: { type: ['integer', 'null'] },
          scene_revision: { minimum: 0, type: 'integer' },
          seq: { minimum: 0, type: 'integer' },
          session_id: { type: 'string' },
        },
        required: ['session_id', 'generation_id', 'seq', 'command_id', 'scene_revision'],
        type: 'object',
      },
      shapes: {
        items: {
          additionalProperties: false,
          maxProperties: 1,
          minProperties: 1,
          properties: {
            arrow: {
              properties: {
                from: {
                  properties: {
                    x: { maximum: 1, minimum: 0, type: 'number' },
                    y: { maximum: 1, minimum: 0, type: 'number' },
                  },
                  required: ['x', 'y'],
                  type: 'object',
                },
                to: {
                  properties: {
                    x: { maximum: 1, minimum: 0, type: 'number' },
                    y: { maximum: 1, minimum: 0, type: 'number' },
                  },
                  required: ['x', 'y'],
                  type: 'object',
                },
              },
              required: ['from', 'to'],
              type: 'object',
            },
            box: {
              properties: {
                bounds: {
                  properties: {
                    height: { minimum: 0, type: 'integer' },
                    width: { minimum: 0, type: 'integer' },
                    x: { type: 'integer' },
                    y: { type: 'integer' },
                  },
                  required: ['x', 'y', 'width', 'height'],
                  type: 'object',
                },
              },
              required: ['bounds'],
              type: 'object',
            },
            circle: {
              properties: {
                center: {
                  properties: {
                    x: { maximum: 1, minimum: 0, type: 'number' },
                    y: { maximum: 1, minimum: 0, type: 'number' },
                  },
                  required: ['x', 'y'],
                  type: 'object',
                },
                radius_px: { exclusiveMinimum: 0, type: 'number' },
              },
              required: ['center', 'radius_px'],
              type: 'object',
            },
            label: {
              properties: {
                at: {
                  properties: {
                    x: { maximum: 1, minimum: 0, type: 'number' },
                    y: { maximum: 1, minimum: 0, type: 'number' },
                  },
                  required: ['x', 'y'],
                  type: 'object',
                },
                text: { type: 'string' },
              },
              required: ['at', 'text'],
              type: 'object',
            },
          },
          type: 'object',
        },
        type: 'array',
      },
    },
    required: ['shapes'],
    type: 'object',
  },
  session_status: { additionalProperties: false, properties: {}, type: 'object' },
  session_resume: { additionalProperties: false, properties: {}, type: 'object' },
  session_stop: { additionalProperties: false, properties: {}, type: 'object' },
};

/** Calls this process has sent to the hand. Zero while the tools are only declared. */
export const desktopCalls = { started: 0 };

/**
 * The six tools when the turn carries the hand, and an empty list when it does not.
 *
 * Declaring them starts nothing: the child is spawned inside a call, so a turn that declares these
 * tools and never calls one pays nothing.
 */
/* The four tools that change the owner's screen. Reading it and asking about a session do not. */
const actingTools = new Set(['desktop_act', 'overlay_annotate', 'session_resume', 'session_stop']);

/**
 * What the observation named, when it named anything.
 *
 * The hand's result is typed `unknown` and its input schema carries an observation id rather than a
 * description, so the application and window are read from the result when they are there and the
 * card says plainly when they are not.
 */
function readObservation(result: unknown, at: number): DesktopSeen {
  // The observation comes back in the MCP envelope like every other hand reply, so the payload is
  // Read out of it first: read at the top level, this returned only the time and the approval card
  // Could not name the application or the window it was asking about.
  const record = desktopPayload(result);
  const text = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;
  const app = text(record.app) ?? text(record.application);
  const window = text(record.window) ?? text(record.title);
  return { at, ...(app ? { app } : {}), ...(window ? { window } : {}) };
}

export function desktopTools(
  hand: RuntimeContext['desktopHand'],
  options: {
    /** Asks the owner before a tool touches his screen, and refuses this call until he answers. */
    ask?: (ask: DesktopAsk) => Promise<ToolCallDecision>;
    now?: () => number;
  } = {},
): MuteTool[] {
  if (!hand) return [];
  const now = options.now ?? Date.now;
  // The last screen this turn looked at, which is the only place the act's target can come from.
  let seen: DesktopSeen | undefined;
  return desktopHandTools.map((name) => ({
    name,
    description: descriptions[name],
    parameters: Type.Unsafe<Record<string, unknown>>(schemas[name]),
    execute: async (params: unknown) => {
      desktopCalls.started += 1;
      const input = (params ?? {}) as Record<string, unknown>;
      if (actingTools.has(name)) {
        const ask = options.ask;
        const decision: ToolCallDecision = ask
          ? await ask({ tool: name, params: input, seen, now: now() })
          : {
              allow: false,
              reason: `Not run: ${describeDesktopAct(name, input)}. No approvals port was supplied, so nobody can be asked.`,
            };
        if (!decision.allow) throw new Error(decision.reason);
      }
      const result = await hand.call(name, input);
      if (name === 'desktop_observe') seen = readObservation(result, now());
      // An act comes back with a receipt, so the model learns from the same result whether the
      // screen confirmed the action instead of spending a second call and a frame on it. Nothing
      // is added to the other five: an observation's own answer is the observation.
      const receipt = actReceipt(name, input, result);
      if (!receipt) return result;
      return result && typeof result === 'object' && !Array.isArray(result)
        ? { ...(result as Record<string, unknown>), receipt }
        : { result, receipt };
    },
  }));
}
