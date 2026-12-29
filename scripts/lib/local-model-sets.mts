// The declaration sets the model is measured against, in one place so the eval and the gate cannot
// send different catalogues and call it a comparison.
//
// `brief` is what a free-tier turn ships today. `lean` is the same catalogue with the text cut
// down - every tool, every required parameter, less prose - so a table from one can be set beside a
// table from the other and the only difference is how much the model reads. `wording` is the same
// size as `brief` with the descriptions in the person's words. `product` and `first8` are the
// tool-count question: eight or fewer tools declared, the rest reachable only through
// `mute_tool_search`, so a table from those answers whether a 4B can still find a tool it was not
// handed.

import { toolDefinitions } from '../../src/runtime/tools.ts';
import {
  briefDeclaration,
  declarationsOverBudget,
  freeTierDeclaredTools,
  leanDeclaration,
} from '../../src/shared/tool-declaration.ts';
import { wordingDeclaration } from '../../src/shared/tool-wording.ts';
import { searchTool, searchToolName, type EvalTool } from './local-model-eval.mts';

export type DeclarationKind = 'brief' | 'lean' | 'wording' | 'full' | 'product' | 'first8';

export interface DeclarationSet {
  kind: DeclarationKind;
  tools: EvalTool[];
  /** The tools this set does not declare: reachable only through the search call. */
  behind?: EvalTool[];
}

const catalogue = Object.values(toolDefinitions as unknown as Record<string, EvalTool>);

/**
 * The two free-tier constants the product declares with, copied rather than imported: they are
 * module-private in `src/providers/pi/index.ts` (4,000 characters of declared tools, six tools at
 * most), and reaching into the provider from a measurement script would pull the whole runtime in
 * to read two numbers. If the product's numbers move, this set moves with them or it stops being
 * the product's set - which is why the comment names where they came from.
 */
const freeTierDeclarationBudget = 4_000;
const freeTierDeclaredCount = 6;

/** The whole catalogue in the declaration the request ships. */
function briefCatalogue(): EvalTool[] {
  return catalogue.map((tool) => briefDeclaration(tool as never) as EvalTool);
}

/**
 * What the product itself would declare when the catalogue has to fit a small request.
 *
 * This is not a set invented for the measurement: it is `declarationsOverBudget` with the
 * free-tier constants the product ships - a 4,000-character declaration budget and a cap of six
 * declared tools - applied to Mute's own catalogue. The search tool is added on top, because a set
 * that hides tools without declaring the way back to them is not a set the product can run.
 */
function productSet(): DeclarationSet {
  const brief = briefCatalogue();
  const hidden = new Set(
    declarationsOverBudget(brief, freeTierDeclaredTools, freeTierDeclarationBudget, {
      countCap: freeTierDeclaredCount,
      preferred: new Set([searchToolName]),
    }),
  );
  return {
    kind: 'product',
    tools: [searchTool, ...brief.filter((tool) => !hidden.has(tool.name))],
    behind: brief.filter((tool) => hidden.has(tool.name)),
  };
}

/**
 * The eight a first turn would declare if the choice were made well: the search, and the seven
 * tools the eight cases ask for.
 *
 * It exists to separate the two things a tool-count run changes at once. If `first8` passes and
 * `product` fails, the size of the prompt was never the problem and the search was; if both fail,
 * the model does not carry eight declared tools either. It is a diagnostic, not a proposal: it is
 * chosen with the cases in hand, which is exactly why it cannot be the answer on its own.
 */
const firstTurnTools = [
  'send_message',
  'workspace_read',
  'memory',
  'mute',
  'browser',
  'task',
  'react_to_message',
] as const;

function firstEightSet(): DeclarationSet {
  const brief = briefCatalogue();
  const kept = new Set<string>(firstTurnTools);
  return {
    kind: 'first8',
    tools: [searchTool, ...brief.filter((tool) => kept.has(tool.name))],
    behind: brief.filter((tool) => !kept.has(tool.name)),
  };
}

export function declarationSet(kind: DeclarationKind): DeclarationSet {
  // The control for a tool-count run: the whole catalogue, and the search declared beside it, so
  // the only thing that differs between the columns is how many tools are declared rather than
  // whether the way back to a hidden tool exists.
  if (kind === 'full') return { kind, tools: [searchTool, ...briefCatalogue()] };
  if (kind === 'product') return productSet();
  if (kind === 'first8') return firstEightSet();
  const build =
    kind === 'lean' ? leanDeclaration : kind === 'wording' ? wordingDeclaration : briefDeclaration;
  return { kind, tools: catalogue.map((tool) => build(tool as never) as EvalTool) };
}

/**
 * The sets a `--declarations` value asks for.
 *
 * `both` is the vocabulary comparison the road turned on: the catalogue as it ships, then the same
 * catalogue in the person's words, at the same size. `shapes` is the tool-count comparison: the
 * whole catalogue, then the product's own small set, then the eight a first turn would declare if
 * the choice were made well. A comma list asks for exactly the sets named, in that order.
 */
export function declarationSets(value: string): DeclarationSet[] {
  const named: Record<string, DeclarationKind[]> = {
    '': ['brief'],
    brief: ['brief'],
    lean: ['lean'],
    wording: ['wording'],
    full: ['full'],
    product: ['product'],
    first8: ['first8'],
    both: ['brief', 'wording'],
    all: ['brief', 'wording', 'lean'],
    shapes: ['full', 'product', 'first8'],
  };
  const preset = named[value.trim()];
  if (preset) return preset.map(declarationSet);
  const kinds = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const known: readonly string[] = ['brief', 'lean', 'wording', 'full', 'product', 'first8'];
  for (const kind of kinds)
    if (!known.includes(kind))
      throw new Error(
        `--declarations takes brief, lean, wording, full, product, first8, both, all, shapes or a list of those, not ${kind}`,
      );
  return kinds.map((kind) => declarationSet(kind as DeclarationKind));
}

/**
 * The size of each set's declarations, and how far they are from the first one.
 *
 * A comparison is only a comparison if the two sets are what they claim to be: a wording set that
 * also grew the catalogue would answer a different question, and a counted set that quietly kept
 * every tool would answer nothing at all. So the drift is printed rather than assumed, and a
 * reader can see it beside the tables.
 */
export function declarationSizes(sets: readonly DeclarationSet[]): string {
  const first = sets[0];
  const base = first ? JSON.stringify(first.tools).length : 0;
  return sets
    .map((set) => {
      const size = JSON.stringify(set.tools).length;
      const delta = size - base;
      if (!set.behind)
        return `${set.kind} ${size.toLocaleString()} chars${delta ? ` (${delta > 0 ? '+' : ''}${delta})` : ''}`;
      // A counted set is only readable if the table says which tools it kept: a count alone cannot
      // be checked against a case, and the composition is half of what the result means.
      const kept = set.tools.map((tool) => tool.name).join(', ');
      return `${set.kind} ${size.toLocaleString()} chars${delta ? ` (${delta > 0 ? '+' : ''}${delta})` : ''}, ${set.behind.length} behind the search; declared: ${kept}`;
    })
    .join('  /  ');
}
