// The one glass surface every screen uses.
//
// The fill is a scrim, not a tint, because the ground behind it is the user's
// own image and we cannot assume anything about it. Light type is --ink,
// #f5f6f8, relative luminance 0.904. For 4.5:1 the composite behind the type
// must stay at or below 0.161:
//
//   (0.904 + 0.05) / (L + 0.05) >= 4.5   =>   L <= 0.161
//
// 0.161 is sRGB #6f6f6f. Over pure white (L 1.0) a scrim of alpha a with a
// base of #0d0f12 (L 0.004) gives 255 - 245a on the worst channel, so
// a = 0.60 is the smallest scrim that holds #6f6f6f over white. The token is
// 0.62 for a margin of about 0.2 stops, and --glass-fill-strong at 0.74 is
// what a focused surface uses. Over a dark image the scrim costs nothing that
// matters: the room is already there.
//
// Measured worst cases (near-white, busy high contrast, dark) are recorded
// beside the check that produced them; do not raise these alphas without
// re-running it.
import type { ReactNode } from 'react';

export type GlassSurfaceProps = {
  children: ReactNode;
  /** focused surfaces carry the Orbit and the stronger fill */
  focus?: boolean;
  /** receded or secondary surfaces: quieter fill, no Orbit */
  quiet?: boolean;
  /** the Orbit's position on the lap, in seconds, for stills and tests */
  orbitDelay?: number;
  /** fill alpha derived by lib/glass-scrim.ts from the ground behind this
      surface; omitted means the room's own token applies (no user image) */
  fillAlpha?: number;
  className?: string;
  as?: 'div' | 'section' | 'article' | 'aside' | 'form' | 'main';
};

export function GlassSurface({
  children,
  focus = false,
  quiet = false,
  orbitDelay,
  fillAlpha,
  className = '',
  as: Element = 'div',
}: GlassSurfaceProps) {
  const classes = ['glass', focus ? 'glass--focus' : '', quiet ? 'glass--quiet' : '', className]
    .filter(Boolean)
    .join(' ');

  return (
    <Element
      className={classes}
      style={
        fillAlpha === undefined
          ? undefined
          : ({ '--glass-fill': `rgba(13, 15, 18, ${fillAlpha})` } as React.CSSProperties)
      }
    >
      {focus && (
        <span
          className="orbit"
          aria-hidden="true"
          style={orbitDelay === undefined ? undefined : { animationDelay: `${-orbitDelay}s` }}
        >
          <span className="orbit__band">
            <span className="orbit__wrap">
              <span className="orbit__ring" />
            </span>
          </span>
        </span>
      )}
      {children}
    </Element>
  );
}
