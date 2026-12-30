import { markPath, type PictureMark } from '../../../shared/annotations.ts';
import type { GenFileAs, GenRef } from '../../../shared/genAi.ts';
import { MediaError } from './media.ts';

/**
 * What the user drew on a picture, drawn for the model: on a copy of the picture, or alone on a
 * transparent sheet of its size. It looks as it does in Lines (web/src/components/annotate):
 * black with a white edge, the number in a square whose sharp corner stands on the spot.
 */

const MAX_PIXELS = 160_000_000;
/** No model reads finer than this, and a copy larger than it takes long to fetch. */
const COPY_PX = 4096;

/** Digits as strokes in a box 6 wide and 10 high: a server has no fonts to count on. */
const DIGITS = [
  'M3 0C1 0 0 2 0 5S1 10 3 10 6 8 6 5 5 0 3 0Z',
  'M1 2L3.6 0V10',
  'M.3 2.6C.3 1 1.4 0 3 0S5.7 1 5.7 2.7C5.7 5 .2 7.2 .2 10H5.9',
  'M.5 1.4C1 .5 1.9 0 3 0 4.5 0 5.5 1 5.5 2.5S4.5 4.8 2.5 4.8C4.7 4.8 5.9 5.9 5.9 7.4S4.7 10 3 10C1.6 10 .6 9.3 .1 8.2',
  'M4.6 10V0L0 7H6',
  'M5.5 0H1L.5 4.6C1.2 4 2 3.7 3 3.7 4.8 3.7 5.9 5 5.9 6.8S4.7 10 2.9 10C1.6 10 .7 9.5 .1 8.6',
  'M5.2 .9C4.6 .3 4 0 3.2 0 1.2 0 .1 2 .1 5.5M3 4.2C1.3 4.2 .1 5.4 .1 7.1S1.3 10 3 10 5.9 8.8 5.9 7.1 4.7 4.2 3 4.2Z',
  'M.2 0H5.9L2.2 10',
  'M3 0C1.5 0 .6 1 .6 2.4S1.6 4.7 3 4.7 5.4 3.8 5.4 2.4 4.5 0 3 0ZM3 4.7C1.2 4.7 .1 5.8 .1 7.3S1.2 10 3 10 5.9 8.8 5.9 7.3 4.8 4.7 3 4.7Z',
  'M.8 9.1C1.4 9.7 2 10 2.8 10 4.8 10 5.9 8 5.9 4.5M3 5.8C4.7 5.8 5.9 4.6 5.9 2.9S4.7 0 3 0 .1 1.2 .1 2.9 1.3 5.8 3 5.8Z',
];

/** The annotations as an SVG for a picture this large. */
export function marksSvg(marks: readonly PictureMark[], width: number, height: number): string {
  // As wide as it is on a picture 760 px across in Lines, and to be seen on a long thin one.
  const unit = Math.max(1, Math.sqrt(width * height) / 640);
  const n = (v: number) => Number(v.toFixed(2));
  const strokes = marks.map(({ kind, pts }) => {
    const d = markPath(kind, pts.map(([x, y]) => [x * width, y * height]));
    return d && `<path d="${d}" stroke="#fff" stroke-width="${n(6.2 * unit)}"/><path d="${d}" stroke="#111" stroke-width="${n(2.6 * unit)}"/>`;
  });
  const tiles = marks.map(({ pts: [[px, py]] }, i) => {
    const digits = String(i + 1);
    const edge = 1.6 * unit;
    const h = 22 * unit;
    const w = h * (digits.length > 1 ? 1.28 : 1);
    // On the spot by its lower left corner, and moved in where it would leave the picture.
    const x = Math.min(Math.max(px * width, edge), Math.max(edge, width - w - edge));
    const y = Math.min(Math.max(py * height - h, edge), Math.max(edge, height - h - edge));
    const r = h * 0.28;
    const box = `M${n(x)} ${n(y + h)}V${n(y + r)}Q${n(x)} ${n(y)} ${n(x + r)} ${n(y)}H${n(x + w - r)}Q${n(x + w)} ${n(y)} ${n(x + w)} ${n(y + r)}V${n(y + h - r)}Q${n(x + w)} ${n(y + h)} ${n(x + w - r)} ${n(y + h)}Z`;
    const scale = (h * 0.5) / 10;
    const step = 8.2;
    const left = x + (w - (6 + step * (digits.length - 1)) * scale) / 2;
    const glyphs = [...digits].map((c, k) => `<path transform="translate(${n(left + k * step * scale)} ${n(y + h * 0.25)}) scale(${n(scale * 100) / 100})" d="${DIGITS[Number(c)]}" stroke="#fff" stroke-width="1.7"/>`);
    return `<path d="${box}" fill="#111" stroke="#fff" stroke-width="${n(edge)}"/>${glyphs.join('')}`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" fill="none" stroke-linecap="round" stroke-linejoin="round">${strokes.join('')}${tiles.join('')}</svg>`;
}

export interface DrawnFile {
  body: Buffer;
  mime: string;
}

/**
 * One file for the model. Upright, however the camera held it: the annotations were made on the
 * picture as it is seen. `clean` is there for a picture that is not upright as it is stored, which
 * the others would not lie on; null where the stored one will do.
 */
export async function drawFile(picture: Buffer, marks: readonly PictureMark[], as: GenFileAs): Promise<DrawnFile | null> {
  const { default: sharp } = await import('sharp');
  try {
    const { orientation = 1, width: w = 0, height: h = 0 } = await sharp(picture, { limitInputPixels: MAX_PIXELS }).metadata();
    if (!w || !h) throw new Error('it has no size');
    const [width, height] = orientation > 4 ? [h, w] : [w, h];
    const upright = () => sharp(picture, { limitInputPixels: MAX_PIXELS }).rotate();
    if (as === 'overlay') return { body: await sharp(Buffer.from(marksSvg(marks, width, height))).png().toBuffer(), mime: 'image/png' };
    if (as === 'clean') return orientation > 1 ? { body: await upright().webp({ quality: 95 }).toBuffer(), mime: 'image/webp' } : null;
    const shrink = Math.min(1, COPY_PX / Math.max(width, height));
    const size = { width: Math.max(1, Math.round(width * shrink)), height: Math.max(1, Math.round(height * shrink)) };
    const small = await upright().resize({ ...size, fit: 'fill' }).png({ compressionLevel: 1 }).toBuffer();
    const body = await sharp(small).composite([{ input: Buffer.from(marksSvg(marks, size.width, size.height)) }]).webp({ quality: 92 }).toBuffer();
    return { body, mime: 'image/webp' };
  } catch (err) {
    throw new MediaError(`The annotations could not be drawn: ${(err as Error).message}`);
  }
}

const EXT: Record<GenFileAs, string> = { clean: 'clean.webp', marked: 'marked.webp', overlay: 'marks.png' };

/** Where such a file is while its run goes: under the job, and no asset of anybody's. */
export const drawnKey = (userId: string, jobId: string, at: number, as: GenFileAs): string => `runs/${encodeURIComponent(userId)}/${jobId}/${at}-${EXT[as]}`;

/** Every file a job may have had drawn. */
export const drawnKeys = (userId: string, jobId: string, refs: readonly GenRef[]): string[] =>
  refs.flatMap((r, at) => (r.marks?.length ? (Object.keys(EXT) as GenFileAs[]).map((as) => drawnKey(userId, jobId, at, as)) : []));
