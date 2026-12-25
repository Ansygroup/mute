import { z } from 'zod';

const fraction = z.number().min(0).max(1);

export const browserHandoffInput = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('mouse'),
      event: z.enum(['move', 'down', 'up']),
      x: fraction,
      y: fraction,
      button: z.enum(['left', 'middle', 'right']).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('wheel'),
      deltaX: z.number().int().min(-100_000).max(100_000),
      deltaY: z.number().int().min(-100_000).max(100_000),
    })
    .strict(),
  z.object({ type: z.literal('text'), text: z.string().min(1).max(100_000) }).strict(),
  z.object({ type: z.literal('copy') }).strict(),
  z
    .object({
      type: z.literal('key'),
      key: z.string().regex(/^[A-Za-z0-9+]{1,32}$/),
    })
    .strict(),
]);

// Bounded so one request cannot queue unbounded pointer/text work on the
// shared browser; a person handing over control sends a handful of inputs.
export const browserHandoffInputs = z.array(browserHandoffInput).min(1).max(128);

export type BrowserHandoffInput = z.infer<typeof browserHandoffInput>;
