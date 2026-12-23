import type * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * Progress, in shadcn/ui's shape, without their Radix dependency.
 *
 * The registry version wraps @radix-ui/react-progress, which buys the ARIA contract
 * and an indeterminate state this card does not use. The contract is four attributes,
 * so they are written here instead: the maximum is the step count and the value is how
 * many are done, which means a screen reader reads "2 of 5 steps" rather than "40%".
 *
 * The animation is ours either way: a width transition, 240ms, the same duration the
 * design pass settled on.
 */
function Progress({
  className,
  done,
  total,
  label,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  done: number;
  total: number;
  label: string;
}) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total} steps`}
      aria-label={label}
      className={cn(
        'relative h-1 w-full overflow-hidden rounded-[var(--radius-full)] bg-surface-inset',
        className,
      )}
      {...props}
    >
      <div
        className="h-full bg-primary transition-[width] duration-[240ms]"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

export { Progress };
