import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Badge, in shadcn/ui's shape. Their pill and their variants, our status colours:
 * the tones below are the ones the task list already uses for its states, so a
 * converted chip and an unconverted one read the same.
 */
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-full)] px-3 py-1 text-sm font-medium',
  {
    variants: {
      tone: {
        neutral: 'bg-control text-muted-foreground',
        info: 'bg-info-soft text-info',
        accent: 'bg-accent-soft text-primary',
        success: 'bg-success-soft text-success',
        warning: 'bg-warning-soft text-warning',
        danger: 'bg-error-soft text-error',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

function Badge({
  className,
  tone,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}

export { Badge, badgeVariants };
