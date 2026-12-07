import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

const baseProps: IconProps = {
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

/** Laser pointer: bright center dot with radiating rays. */
export function LaserIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      <path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9L18 18M18 6l-2.1 2.1M8.1 15.9L6 18" />
    </svg>
  );
}

/** Categorization bucket container. */
export function BucketIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4 7h16" />
      <path d="M5.5 7l1.6 11.2A2 2 0 0 0 9.1 20h5.8a2 2 0 0 0 2-1.8L18.5 7" />
      <path d="M8.5 11.5h7" />
    </svg>
  );
}

/** Shapes flyout group: square, circle, and triangle. */
export function ShapesIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="3.5" width="8" height="8" rx="1.5" />
      <circle cx="16.5" cy="7.5" r="4" />
      <path d="M12 12.5l5.5 8h-11z" />
    </svg>
  );
}

/** Snap shapes: sparkle wand over a geometric shape. */
export function SnapShapesIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="4" y="11" width="9" height="9" rx="1.5" />
      <path d="M14 10l6-6" />
      <path d="M17 3v2M21 7h-2M12.5 5.5l1 1" />
    </svg>
  );
}

/** Bring learner here: viewport frame with inward focus arrows. */
export function BringLearnerHereIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="12" cy="12" r="2" />
      <path d="M7.5 8.5L10 11M16.5 8.5L14 11M7.5 15.5L10 13M16.5 15.5L14 13" />
    </svg>
  );
}

/** Pointer sharing: cursor arrow with broadcast arcs. */
export function PointerSharingIcon(props: IconProps) {
  return (
    <svg {...baseProps} {...props}>
      <path d="M4 4l6.5 15 2.2-5.5L18 11.3z" />
      <path d="M16.5 5.5a4.5 4.5 0 0 1 2 2M18.5 3.5a7.5 7.5 0 0 1 2.5 2.5" />
    </svg>
  );
}
