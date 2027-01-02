/**
 * The message Render sends in a drawing's 3D view: what is asked, and what Kubi says is to be seen in the
 * picture that goes with it. DOM-free: the server workspace runs its spec, as kubiEmbed.ts's.
 */

/** Things of one name in a view. Places are percent from the picture's left and from its top. */
export interface KubiViewThing {
  name: string;
  count: number;
  /** The least and the most of them, metres. */
  height: [number, number];
  width: [number, number];
  /** The middle of each, from left to right; without it there are many, and `within` says where. */
  at?: [number, number][];
  /** The box round all of them: left, top, right, bottom. */
  within: [number, number, number, number];
  /** So many are partly behind something, and so many go on past the edge. */
  behind?: number;
  cut?: number;
}

/** The light in a view: how high the sun is, degrees, below 0 when it is gone; and how many lamps are on. */
export interface KubiViewLight {
  sun: number;
  lamps: number;
}

/** Most kinds of thing one view lists (Kubi's own cap), and most places of one kind. */
export const MAX_VIEW_THINGS = 40;
const MAX_PLACES = 12;
const NAME_MAX = 120;

const inside = (v: unknown, least: number, most: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= least && v <= most;
const numbers = (v: unknown, length: number, most: number): number[] | null =>
  Array.isArray(v) && v.length === length && v.every((n) => inside(n, 0, most)) ? v : null;

/** What a view lists, as far as it can be read. A thing that cannot is left out: the picture is what counts. */
export function parseViewThings(value: unknown): KubiViewThing[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_VIEW_THINGS).flatMap((raw): KubiViewThing[] => {
    const t = (raw ?? {}) as Record<string, unknown>;
    // One line, and no quotes that would end it: it is the user's word for a thing, not a part of the request.
    // eslint-disable-next-line no-control-regex
    const name = typeof t.name === 'string' ? t.name.replace(/[\u0000-\u001f\u007f\u2028\u2029\s“”"]+/g, ' ').trim().slice(0, NAME_MAX) : '';
    const [height, width, within] = [numbers(t.height, 2, 1000), numbers(t.width, 2, 1000), numbers(t.within, 4, 100)];
    if (!name || !Number.isInteger(t.count) || !inside(t.count, 1, 100_000) || !height || !width || !within) return [];
    const at = Array.isArray(t.at) && t.at.length === t.count && t.at.length <= MAX_PLACES && t.at.every((p) => numbers(p, 2, 100)) ? (t.at as [number, number][]) : undefined;
    const some = (v: unknown) => (Number.isInteger(v) && inside(v, 1, t.count as number) ? v : undefined);
    const [behind, cut] = [some(t.behind), some(t.cut)];
    return [
      {
        name,
        count: t.count,
        height: height as [number, number],
        width: width as [number, number],
        ...(at ? { at } : {}),
        within: within as [number, number, number, number],
        ...(behind ? { behind } : {}),
        ...(cut ? { cut } : {}),
      },
    ];
  });
}

export function parseViewLight(value: unknown): KubiViewLight | null {
  const l = (value ?? {}) as Record<string, unknown>;
  return inside(l.sun, -90, 90) && Number.isInteger(l.lamps) && inside(l.lamps, 0, 1000) ? { sun: l.sun, lamps: l.lamps } : null;
}

/** The light of a view as the picture has to keep it. */
function lightLine({ sun, lamps }: KubiViewLight): string {
  const time = sun > 12 ? 'by day, with the sun up' : sun > 0 ? 'with a low sun' : sun > -8 ? 'at dusk, after the sun has gone' : 'at night';
  const lit = lamps ? `, and ${lamps} lamp${lamps === 1 ? ' is' : 's are'} on` : '';
  return `The light in it is meant as it is: it is ${time}${lit}. Keep the time of day, where the light comes from, how far each lamp reaches, its colour, and what stays dark. Add no other light, and do not brighten it.`;
}

const span = ([least, most]: [number, number]): string => (least === most ? `${most}` : `${least} to ${most}`);

function thingLine({ name, count, height, width, at, within: [left, top, right, bottom], behind, cut }: KubiViewThing): string {
  const some = (n: number | undefined, what: string) => (n ? [count === 1 ? what : n === count ? `all ${what}` : `${n} of them ${what}`] : []);
  return `- “${name}”: ${[
    `${count}`,
    // What lies flat has no height to speak of.
    ...(height[1] >= 0.03 ? [`${span(height)} m tall`] : []),
    `${span(width)} m wide`,
    at ? `at ${at.map(([x, y]) => `${x}/${y}`).join(', ')}` : `spread between ${left}/${top} and ${right}/${bottom}`,
    ...some(behind, 'partly hidden behind something'),
    ...some(cut, 'cut off by the edge of the picture'),
  ].join(', ')}`;
}

const ASKS = 'Make a photorealistic picture of this 3D view of ';
/** Whether a message is what Render sent. */
export const isRenderRequest = (text: string): boolean => text.startsWith(ASKS);

/**
 * No tool names: a guest in a shared session can read it. `models` are the ones Lines takes first for this, by
 * name; without them (not read yet) the agent goes by what its own list says.
 */
export function renderRequest(name: string, things: KubiViewThing[] = [], models: string[] = [], light?: KubiViewLight): string {
  const [first, ...others] = models;
  const choose = first
    ? `Use the image model ${first}${others.length ? `, and offer ${others.join(' and ')} as ${others.length > 1 ? 'alternatives' : 'the alternative'}` : ''}, unless I have asked for another one in this chat. Write its prompt yourself, and propose it to me.`
    : 'Choose an image model that works from a reference picture, write its prompt yourself, and propose it to me.';
  return [
    `${ASKS}“${name}”, as if photographed from exactly here.`,
    // Held to the model's own shapes, a picture comes back as the same model with nicer surfaces.
    'The attached picture is a simplified 3D model of the view. It decides the layout: the camera angle and framing, where each thing stands, which way it faces, how large it is and what is in front of what. Keep all of that.',
    `It does not decide what things look like. Show each one as the real thing it stands for, with its true structure, proportions, outline, textures and fine detail, even where that differs from the model: a named car as that car was really built, a pine with real needles on real branches, every plant with its own leaves and flowers and the way it grows. Do not carry over what is only the model’s: smooth or simplified shapes, clumps for foliage, wrong or missing parts, copies that are all alike. ${light ? 'Real ground as well.' : 'Real ground, light and sky as well.'} Leave out lines that only belong to the plan, such as plot and building limits.`,
    ...(light ? [lightLine(light)] : []),
    ...(things.length
      ? [
          'What is to be seen in it, by the names in the design. Places are percent from the left / from the top of the picture:\n' + things.map(thingLine).join('\n'),
          'Say in the prompt what each of these really is, and look up what you are not sure of. For a plant: its full botanical name, and what makes it recognisable, such as habit, branching, leaves, bark, and flowers where it is their season. For a product: the exact make, model and generation, and its real design. Keep to these counts, and add no other plants or objects. Where the list and the picture differ on what is there or where, the picture is right.',
        ]
      : []),
    `${choose} The layout is in the picture, so spend the prompt on how the real things look, and do not ask the model to keep outlines or to change only surfaces.`,
  ].join('\n\n');
}
