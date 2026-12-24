/**
 * The outline of a rounded box with a tab hanging from its left side, as an SVG
 * path: the Kubi choice's picture joined to its button (KubiChoice.tsx).
 *
 * Every result has the same commands in the same order, so CSS can animate
 * `clip-path: path()` between a flat tab (`height` equal to `top`) and a full one.
 *
 * Pure, tested in server/src/kubiChoice.test.ts.
 */

/** The outer corners, and the inner one where the tab meets the box. */
const CORNER = 14;
const JOIN = 12;
/** Never quite 0: WebKit reads an arc without a radius as a line, and then has nothing to animate. */
const SHARP = 0.01;

export interface TabOutline {
  width: number;
  /** Down to the tab's lower edge. */
  height: number;
  /** Down to the box's own lower edge. */
  top: number;
  /** The tab's width. */
  tab: number;
  /** How far inside the outline to draw, for the inner edge of a ring. */
  inset?: number;
}

export function tabOutline({ width, height, top, tab, inset = 0 }: TabOutline): string {
  const drop = Math.max(0, height - top);
  // The join and the tab's corner share its height: in a short tab both are smaller.
  const fit = Math.min(1, drop / (CORNER + JOIN));
  const corner = Math.max(SHARP, Math.min(CORNER, width / 2, top / 2) - inset);
  const tabCorner = Math.max(SHARP, CORNER * fit - inset);
  // Seen from inside the shape this corner turns the other way, so the inset widens it.
  const join = Math.max(SHARP, Math.min(JOIN * fit + inset, drop - tabCorner));

  const right = width - inset;
  const boxEnd = top - inset;
  const tabRight = tab - inset;
  const end = top + drop - inset;
  const arc = (r: number, sweep: 0 | 1, x: number, y: number) => `A${r} ${r} 0 0 ${sweep} ${x} ${y}`;

  return [
    `M${inset + corner} ${inset}`,
    `H${right - corner}`,
    arc(corner, 1, right, inset + corner),
    `V${boxEnd - corner}`,
    arc(corner, 1, right - corner, boxEnd),
    `H${tabRight + join}`,
    arc(join, 0, tabRight, boxEnd + join),
    `V${end - tabCorner}`,
    arc(tabCorner, 1, tabRight - tabCorner, end),
    `H${inset + corner}`,
    arc(corner, 1, inset, end - corner),
    `V${inset + corner}`,
    arc(corner, 1, inset + corner, inset),
    'Z',
  ].join(' ');
}
