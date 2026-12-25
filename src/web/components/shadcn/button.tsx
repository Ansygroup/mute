import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Button, in shadcn/ui's shape.
 *
 * The structure, the variant vocabulary and the state handling are theirs. Every
 * value is ours: each utility below resolves through the bridge in styles.css to a
 * token in theme.css, so theme.css still decides what the interface looks like.
 *
 * Two deliberate departures from the registry default, both to keep the look the
 * owner approved: the radius stays a pill and reads our --radius-full token rather
 * than their rounded-md (Tailwind's rounded-full is a hardcoded huge px, which would
 * stop following theme.css), and the sizes keep our 40px and 32px control heights.
 *
 * Colours and radii resolve to theme.css tokens. Spacing steps and text-sm come from
 * Tailwind's own scale, which matches our 4px grid and our 14px control size today;
 * tying the type scale to tokens is a separate decision and is not made here.
 *
 * The `button`, `button-<variant>` and `button-<size>` class names are still
 * emitted because 34 stylesheets use them as hooks for contextual overrides.
 */
const buttonVariants = cva(
  [
    'button',
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap',
    'rounded-[var(--radius-full)] border border-transparent text-sm font-medium leading-[1.4]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    // Disabled is a neutral surface with AA text, never a washed-out accent:
    // opacity on the primary blue made Continue pale-blue on near-white.
    'disabled:bg-[var(--disabled-surface)] disabled:text-[var(--disabled-foreground)] disabled:opacity-100',
  ].join(' '),
  {
    variants: {
      variant: {
        default:
          'button-primary bg-primary text-primary-foreground enabled:hover:bg-primary-hover enabled:active:bg-primary-pressed',
        secondary:
          'button-secondary bg-accent-soft text-primary enabled:hover:bg-accent-soft-hover',
        outline:
          'button-outline bg-control text-control-foreground enabled:hover:bg-control-hover enabled:hover:text-foreground enabled:active:bg-control-active',
        ghost:
          'button-ghost bg-transparent text-muted-foreground enabled:hover:bg-hover enabled:hover:text-foreground enabled:active:bg-control-active',
        destructive:
          'button-destructive bg-destructive text-on-solid enabled:hover:bg-destructive-hover',
        none: '',
      },
      size: {
        default: 'button-default min-h-10 px-6 py-2',
        sm: 'button-sm min-h-8 px-4 py-1',
        icon: 'button-icon size-8 p-0',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export type ButtonVariantProps = VariantProps<typeof buttonVariants>;

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  ButtonVariantProps & {
    asChild?: boolean;
  }) {
  const Component = asChild ? Slot : 'button';
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { Button, buttonVariants };
