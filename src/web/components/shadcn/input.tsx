import type * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Input, in shadcn/ui's shape.
 *
 * Their structure and their state hooks (`aria-invalid`, `focus-visible`,
 * `data-state`), our values: every colour and radius below resolves through the
 * bridge in styles.css to a token in theme.css.
 *
 * Three deliberate departures from the registry default, all to keep what shipped:
 * the height is our --input-height rather than their h-9, the radius is our
 * --input-radius rather than their rounded-md, and the focus ring is our
 * --focus-halo rather than their ring-2.
 *
 * `text-sm` is 14px, which is what --text-control is today. Tying the type scale to
 * tokens is a separate decision and is not made here.
 *
 * The `input` class name is still emitted: 34 stylesheets and the search field use
 * it as a hook (`.search-field > .input` gives the search box its pill and its
 * 40px icon padding), so it stays on the element while the values come from
 * utilities.
 */
export function inputClasses(className?: string) {
  return cn(
    'input',
    'w-full min-w-0 min-h-[var(--input-height)] px-4 py-2',
    'rounded-[var(--input-radius)] border border-input bg-input-background text-foreground text-sm leading-normal',
    'transition-[border-color,box-shadow] duration-[160ms] ease-[ease]',
    'placeholder:text-placeholder',
    'enabled:hover:border-input-hover aria-invalid:enabled:hover:border-input-hover',
    'aria-invalid:not-focus-visible:border-error aria-invalid:not-focus-visible:[box-shadow:0_0_0_4px_var(--error-soft)]',
    'disabled:opacity-[0.55]',
    'focus-visible:border-focus-border focus-visible:[box-shadow:var(--focus-halo)] focus-visible:[outline:none]',
    'data-[state=open]:border-focus-border data-[state=open]:[box-shadow:var(--focus-halo)]',
    className,
  );
}

function Input({ className, ...props }: React.ComponentProps<'input'>) {
  return <input className={inputClasses(className)} {...props} />;
}

export { Input };
