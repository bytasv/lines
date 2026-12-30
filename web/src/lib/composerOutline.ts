/**
 * The outline of the composer with its tabs, as an SVG path: up around the open tab, and
 * down around the card it stands on. ComposerLight.tsx cuts its light by it, and
 * ComposerPasteHint.tsx draws its line along it. Pure, tested in
 * server/src/composerOutline.test.ts.
 */

export interface ComposerShape {
  /** The open tab: how far in it starts, its width, and how far up it stands. All 0 without tabs. */
  left: number;
  tab: number;
  up: number;
  /** The card under it. */
  width: number;
  height: number;
  /** The corners of both, and the curve where one becomes the other. */
  corner: number;
}

/** How far inside its box the card's edge reads: past a transparent border, where its inset shadow starts. */
export const COMPOSER_EDGE = 1;

/** `inset`: every edge that far inside the shape, still in the shape's own box, so two outlines bound a band. */
export function composerOutline({ left, tab, up, width, height, corner }: ComposerShape, inset = 0): string {
  const round = corner - inset;
  // Seen from inside, the curve into the card turns the other way.
  const join = Math.max(0, corner + inset);
  const [tabLeft, tabRight, right] = [left + inset, left + tab - inset, width - inset];
  const [top, bottom] = [up + inset, up + height - inset];
  const arc = (r: number, sweep: 0 | 1, x: number, y: number) => `A${r} ${r} 0 0 ${sweep} ${x} ${y}`;
  const cardCorner = [`M${inset} ${top + round}`, arc(round, 1, inset + round, top)];
  const openTab = [
    // The first tab stands at the card's own side, and runs straight down into it.
    ...(left > 0 ? [...cardCorner, `H${tabLeft - join}`, arc(join, 0, tabLeft, top - join), `V${inset + round}`] : [`M${inset} ${inset + round}`]),
    arc(round, 1, tabLeft + round, inset),
    `H${tabRight - round}`,
    arc(round, 1, tabRight, inset + round),
    `V${top - join}`,
    arc(join, 0, tabRight + join, top),
  ];
  return [
    ...(tab ? openTab : cardCorner),
    `H${right - round}`,
    arc(round, 1, right, top + round),
    `V${bottom - round}`,
    arc(round, 1, right - round, bottom),
    `H${inset + round}`,
    arc(round, 1, inset, bottom - round),
    'Z',
  ].join(' ');
}
