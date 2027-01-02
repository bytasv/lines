/**
 * The lamps of a scene in words, for the agent that set them: what each gives and how much of it
 * arrives where it is aimed, so that it can help choose real ones. Kubi's own sums
 * (apps/web/utils/scene3d/lamps.ts), as far as an answer needs them.
 */
import type { KubiLamp, KubiScene, KubiSceneObject, KubiVector } from '@lines/shared';

/** What an LED lamp gives for each watt, about. */
const LUMENS_PER_WATT = 90;
const KELVIN = 2700;
/** So many give light in Kubi: the first ones. */
const MAX_BEAMS = 24;
const MAX_ROUND = 8;
/** Lamps said one by one. */
const LISTED = 40;

const few = (n: number): number => (n >= 10 ? Math.round(n) : Number(n.toPrecision(2)));

/** `point` turned by degrees about x, y and z, z first, as Kubi turns things. */
function turned([x, y, z]: KubiVector, rotation: KubiVector): KubiVector {
  const [a, b, c] = rotation.map((degrees) => (degrees * Math.PI) / 180);
  const [x1, y1] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
  const [x2, z2] = [x1 * Math.cos(b) + z * Math.sin(b), z * Math.cos(b) - x1 * Math.sin(b)];
  return [x2, y1 * Math.cos(a) - z2 * Math.sin(a), y1 * Math.sin(a) + z2 * Math.cos(a)];
}

/** Lux in the middle of a beam, one metre away. */
function candela({ lumens, beam }: KubiLamp): number {
  if (beam === undefined) return lumens / (4 * Math.PI);
  const outer = Math.min(1.5, Math.acos(Math.max(-1, 2 * Math.cos((beam * Math.PI) / 360) - 1)));
  return lumens / (Math.PI * (1 - Math.cos(outer)));
}

function lampLine({ id, lamp, position, rotation, size }: KubiSceneObject & { lamp: KubiLamp }): string {
  const { lumens, beam, kelvin = KELVIN, aim, off } = lamp;
  const head = `- ${id}: ${few(lumens)} lm, about ${few(lumens / LUMENS_PER_WATT)} W as an LED, ${kelvin} K, ${beam === undefined ? 'shines all round' : `beam ${beam}°`}`;
  if (off) return `${head}, switched off`;
  if (!aim || beam === undefined) return head;
  const up = turned([0, size[1] * (position[1] >= 1.5 ? 0.1 : 0.9), 0], rotation);
  const from = lamp.from ?? (position.map((v, i) => v + up[i]) as KubiVector);
  const metres = Math.hypot(...aim.map((v, i) => v - from[i]));
  return metres < 0.01 ? head : `${head}, aimed at a point ${few(metres)} m away, where ${few(candela(lamp) / metres ** 2)} lx arrive`;
}

/** What `scene` is lit by; nothing where it has no lamp. */
export function lampsText({ objects }: Pick<KubiScene, 'objects'>): string[] {
  const lamps = objects.filter((o): o is KubiSceneObject & { lamp: KubiLamp } => !!o.lamp && !o.hidden);
  if (!lamps.length) return [];
  const on = lamps.filter((o) => !o.lamp.off);
  const lumens = on.reduce((sum, o) => sum + o.lamp.lumens, 0);
  const beams = on.filter((o) => o.lamp.beam !== undefined).length;
  const over = Math.max(0, beams - MAX_BEAMS) + Math.max(0, on.length - beams - MAX_ROUND);
  return [
    `Lamps: ${lamps.length}, ${on.length === lamps.length ? '' : `${on.length} on, `}${few(lumens)} lm in all, about ${few(lumens / LUMENS_PER_WATT)} W as LEDs. What arrives is worked out from these numbers with nothing in between: good to choose by, no proof.\n` +
      lamps.slice(0, LISTED).map(lampLine).join('\n') +
      (lamps.length > LISTED ? `\n- and ${lamps.length - LISTED} more` : ''),
    ...(over ? [`${over} of the lamps give${over === 1 ? 's' : ''} no light: Kubi lights the first ${MAX_BEAMS} with a beam and the first ${MAX_ROUND} that shine all round. Use fewer, or tell the user.`] : []),
  ];
}
