import type { JSX, ReactNode, SVGProps } from 'react';

/* His own six glyphs, from the approved design set:
   docs/design-current/assets/icons.svg in Ansygroup/mute-phone, stroke 2.5,
   round caps and joins, nothing filled. The geometry below is that file's path
   data, moved into a 24-unit box; nothing is redrawn by eye and no other app's
   icons are used. Where a glyph is not square in the source it is scaled to fit
   the box and the stroke is held at 2.5px with non-scaling-stroke, so the weight
   stays his at every render size. */

type Props = Omit<SVGProps<SVGSVGElement>, 'ref'> & { size?: number };

function Glyph({
  size = 20,
  children,
  ...props
}: Props & { children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

/** plus: source `M14 8v24M2 20h24` */
export function MutePlus(props: Props): JSX.Element {
  return (
    <Glyph {...props}>
      <g vectorEffect="non-scaling-stroke">
        <path d="M12 0v24M0 12h24" vectorEffect="non-scaling-stroke" />
      </g>
    </Glyph>
  );
}

/** camera: source rect(48,10,28,20,r5) + circle(62,20,5) */
export function MuteCamera(props: Props): JSX.Element {
  return (
    <Glyph {...props}>
      <g transform="translate(12 12) scale(0.857) translate(-62 -20)">
        <rect x="48" y="10" width="28" height="20" rx="5" vectorEffect="non-scaling-stroke" />
        <circle cx="62" cy="20" r="5" vectorEffect="non-scaling-stroke" />
      </g>
    </Glyph>
  );
}

/** mic: source rect(92,6,12,20,r6) + `M86 18a12 12 0 0 0 24 0M98 30v6` */
export function MuteMic(props: Props): JSX.Element {
  return (
    <Glyph {...props}>
      <g transform="translate(12 12) scale(0.8) translate(-98 -21)">
        <rect x="92" y="6" width="12" height="20" rx="6" vectorEffect="non-scaling-stroke" />
        <path d="M86 18a12 12 0 0 0 24 0M98 30v6" vectorEffect="non-scaling-stroke" />
      </g>
    </Glyph>
  );
}

/** send arrow: source `M132 20h24M146 8l12 12-12 12` */
export function MuteSend(props: Props): JSX.Element {
  return (
    <Glyph {...props}>
      <g transform="translate(12 12) scale(0.923) translate(-145 -20)">
        <path d="M132 20h24M146 8l12 12-12 12" vectorEffect="non-scaling-stroke" />
      </g>
    </Glyph>
  );
}

/** back: source `M190 8l-12 12 12 12` */
export function MuteBack(props: Props): JSX.Element {
  return (
    <Glyph {...props}>
      <path d="M12 0L0 12l12 12" vectorEffect="non-scaling-stroke" />
    </Glyph>
  );
}

/** menu: source `M210 12h24M210 20h24M210 28h24` */
export function MuteMenu(props: Props): JSX.Element {
  return (
    <Glyph {...props}>
      <path d="M0 4h24M0 12h24M0 20h24" vectorEffect="non-scaling-stroke" />
    </Glyph>
  );
}

/* The read-receipt mark on his own message: the blue double tick he draws between
   the time and "You". It is not in icons.svg, so it is traced from his mock rather
   than invented: two checks, the second offset right, round caps, the accent blue
   measured off that mock.

   It carries no state. The app records no delivery or read state for a message, so
   this is his mark and not a claim about delivery - decoration until there is a
   delivery record behind it, and it must not be read as one before then. If a real
   state ever lands in the model, this glyph takes it; until then it means nothing
   and should not be trusted to. */
export function MuteTicks({ size = 13 }: { size?: number }): JSX.Element {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={(size * 16) / 24}
      viewBox="0 0 24 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="mute-ticks"
    >
      <path d="M2 9.4l3.2 3.2L14 4.2" />
      <path d="M9.2 12.6l1.6 1.6L22 4.2" />
    </svg>
  );
}
