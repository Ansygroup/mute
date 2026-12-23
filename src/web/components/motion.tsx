import { useEffect, useRef, useState, type CSSProperties, type HTMLAttributes } from 'react';
import { cn } from '../lib/utils';

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}

// The sweep keeps the bearing the mark's old dot started from, so work still begins where the eye
// Expects it. The radius keeps a thin stroke clear of the ring rather than hugging it.
const orbitRadius = 15;
const orbitStart = (Math.atan2(-10, 9) * 180) / Math.PI;
const orbitLength = 2 * Math.PI * orbitRadius;
const orbitArc = orbitLength * 0.22;

export function MuteGlyph({
  size = 32,
  mode = 'idle',
  className,
  progress,
  waiting = false,
}: {
  size?: number;
  mode?: 'idle' | 'thinking' | 'still' | 'bounce';
  className?: string;
  progress?: number;
  waiting?: boolean;
}) {
  const orbiting = progress !== undefined;
  const thinking = mode === 'thinking';
  const [phase, setPhase] = useState<'rest' | 'spin' | 'settle'>(thinking ? 'spin' : 'rest');
  const live = useRef({ thinking, since: 0 });
  useEffect(() => {
    live.current = { thinking, since: performance.now() };
    if (prefersReducedMotion()) setPhase(thinking ? 'spin' : 'rest');
    else if (thinking) setPhase((current) => (current === 'rest' ? 'spin' : current));
  }, [thinking]);
  return (
    <svg
      className={cn(
        'ob-glyph',
        mode === 'bounce' && !orbiting && 'ob-glyph-bounce',
        orbiting && 'ob-glyph-orbiting',
        className,
      )}
      viewBox="0 0 32 32"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
    >
      {orbiting && (
        <>
          <circle className="ob-glyph-track" cx="16" cy="16" r={orbitRadius} />
          {progress > 0 && (
            <circle
              className={cn(
                'ob-glyph-trail',
                waiting ? 'ob-glyph-waiting' : progress < 1 && 'ob-glyph-receiving',
              )}
              cx="16"
              cy="16"
              r={orbitRadius}
              transform={`rotate(${orbitStart} 16 16)`}
              strokeDasharray={`${orbitLength * progress} ${orbitLength}`}
            />
          )}
        </>
      )}
      <g className={cn('ob-glyph-mark', mode === 'idle' && phase === 'rest' && 'ob-glyph-pulse')}>
        <g transform="translate(4 7.045) scale(0.179104)">
          <path
            d="M8.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 ZM36.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 ZM67.000,0.000 h0.000 a10.000,10.000 0 0 1 10.000,10.000 v80.000 a10.000,10.000 0 0 1 -10.000,10.000 h-0.000 a10.000,10.000 0 0 1 -10.000,-10.000 v-80.000 a10.000,10.000 0 0 1 10.000,-10.000 ZM97.500,21.000 h0.000 a9.000,9.000 0 0 1 9.000,9.000 v40.000 a9.000,9.000 0 0 1 -9.000,9.000 h-0.000 a9.000,9.000 0 0 1 -9.000,-9.000 v-40.000 a9.000,9.000 0 0 1 9.000,-9.000 ZM126.000,37.000 h0.000 a8.000,8.000 0 0 1 8.000,8.000 v10.000 a8.000,8.000 0 0 1 -8.000,8.000 h-0.000 a8.000,8.000 0 0 1 -8.000,-8.000 v-10.000 a8.000,8.000 0 0 1 8.000,-8.000 Z"
            fill="currentColor"
          />
        </g>
      </g>
      <g
        className="ob-glyph-orbit"
        data-phase={phase}
        onAnimationIteration={(event) => {
          if (
            event.target !== event.currentTarget ||
            event.animationName !== 'ob-spin' ||
            live.current.thinking
          )
            return;
          if (performance.now() - live.current.since > 600) setPhase('settle');
        }}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget && event.animationName === 'ob-spin-out')
            setPhase(live.current.thinking ? 'spin' : 'rest');
        }}
      >
        {/* The mark is the five bars; work in progress is a sweep around it, not a dot on it. */}
        {!orbiting && phase !== 'rest' && (
          <circle
            className="ob-glyph-arc"
            cx="16"
            cy="16"
            r={orbitRadius}
            transform={`rotate(${orbitStart} 16 16)`}
            strokeDasharray={`${orbitArc} ${orbitLength}`}
          />
        )}
      </g>
    </svg>
  );
}

export function Rise({
  show = true,
  index = 0,
  className,
  style,
  ...props
}: HTMLAttributes<HTMLDivElement> & { show?: boolean; index?: number }) {
  return (
    <div
      className={cn('ob-rise', className)}
      data-show={show}
      inert={!show}
      style={{ '--rise-delay': `${index * 70}ms`, ...style } as CSSProperties}
      {...props}
    />
  );
}
