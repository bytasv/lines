/**
 * The outline of the composer with its tabs, as an SVG path: up around the open tab, and
 * down around the card it stands on. ComposerLight.tsx cuts its light by it. Pure, tested in
 * server/src/composerOutline.test.ts.
 */

export interface ComposerShape {
  /** The open tab: how far in it starts, its width, and how far up it stands. */
  left: number;
  tab: number;
  up: number;
  /** The card under it. */
  width: number;
  height: number;
  /** The corners of both, and the curve where one becomes the other. */
  corner: number;
}

/** `out`: drawn that far outside the shape, for a box that is larger by as much on every side. */
export function composerOutline({ left, tab, up, width, height, corner }: ComposerShape, out: number): string {
  const round = corner + out;
  // Seen from outside, the curve into the card turns the other way.
  const join = Math.max(0, corner - out);
  const [tabRight, right, bottom] = [left + tab + 2 * out, width + 2 * out, up + height + 2 * out];
  const arc = (r: number, sweep: 0 | 1, x: number, y: number) => `A${r} ${r} 0 0 ${sweep} ${x} ${y}`;
  return [
    // The first tab stands at the card's own side, and runs straight down into it.
    ...(left > 0 ? [`M0 ${up + round}`, arc(round, 1, round, up), `H${left - join}`, arc(join, 0, left, up - join), `V${round}`] : [`M0 ${round}`]),
    arc(round, 1, left + round, 0),
    `H${tabRight - round}`,
    arc(round, 1, tabRight, round),
    `V${up - join}`,
    arc(join, 0, tabRight + join, up),
    `H${right - round}`,
    arc(round, 1, right, up + round),
    `V${bottom - round}`,
    arc(round, 1, right - round, bottom),
    `H${round}`,
    arc(round, 1, 0, bottom - round),
    'Z',
  ].join(' ');
}
