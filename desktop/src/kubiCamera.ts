/**
 * Photographs the hidden Design worker's window (main.ts), for the pictures of a
 * session's designs a phone shows (server/src/kubiPreview.ts). The worker's page
 * says, through the bridge, how big it has to be and which part of it one design
 * is on. This sizes the window, takes that part, joins the parts of a design that
 * is taller than the page, and answers with PNGs.
 *
 * It is given the window to photograph, so it can never reach the user's own, and
 * the one thing it needs of Electron, so the server's tests can run it without.
 */
import type { KubiPreviewShot } from '@lines/shared';

type Size = { width: number; height: number };
type Rect = { x: number; y: number } & Size;

/** What is used of Electron's `NativeImage`. */
export interface CameraImage {
  isEmpty(): boolean;
  getSize(): Size;
  /** BGRA rows, top first, in the display's own colours. */
  toBitmap(): Buffer;
  /** Says which colours those are, when the image knows. */
  toPNG(): Buffer;
  crop(rect: Rect): CameraImage;
  resize(options: { width?: number; height?: number; quality?: 'good' | 'better' | 'best' }): CameraImage;
}

/** What is used of Electron's `BrowserWindow`. */
export interface CameraWindow {
  setContentSize(width: number, height: number): void;
  webContents: {
    getZoomFactor(): number;
    executeJavaScript(code: string): Promise<unknown>;
    enableDeviceEmulation(parameters: {
      screenPosition: 'desktop' | 'mobile';
      screenSize: Size;
      viewPosition: { x: number; y: number };
      deviceScaleFactor: number;
      viewSize: Size;
      scale: number;
    }): void;
    disableDeviceEmulation(): void;
    capturePage(rect: Rect, options: { stayHidden: boolean }): Promise<CameraImage>;
  };
}

/** A finished picture, and a small one of it for a list. */
export interface KubiPhotograph {
  png: Buffer;
  thumb: Buffer;
}

/** The most pixels one picture has: what a phone can still decode a few of. A 1440px page keeps its full density to 2400px down. */
const PICTURE_PX = 32_000_000;
/** Pixels for each CSS px of a design: a phone's own, so that zoomed to its real size it is as sharp as the phone. */
const DENSITY = 3;
/** A list's picture fits in this, px. */
const THUMB: Size = { width: 450, height: 600 };
/** Of a longer page the list shows the top, this many times as tall as it is wide. */
const THUMB_ASPECT = 2.2;

/** How often the window is looked at until two looks agree, and how far apart. */
const LOOKS = 8;
const LOOK_MS = 60;

/** Pixels of the picture for each CSS px of a design: fewer only for a very big one. */
export function pictureDensity({ width, height }: Size): number {
  return Math.min(DENSITY, Math.sqrt(PICTURE_PX / (width * height)));
}

/** A PNG's chunks: its 8-byte signature aside, each a length, a type, the data and a checksum. */
function chunksOf(png: Buffer): { type: string; bytes: Buffer }[] {
  const chunks: { type: string; bytes: Buffer }[] = [];
  for (let at = 8; at + 12 <= png.length; ) {
    const end = at + 12 + png.readUInt32BE(at);
    chunks.push({ type: png.toString('latin1', at + 4, at + 8), bytes: png.subarray(at, end) });
    at = end;
  }
  return chunks;
}

/**
 * `png` with the colour profile of `from`. An image made from joined bitmaps
 * forgets whose colours they are, and would be drawn a little pale.
 */
export function withProfile(png: Buffer, from: Buffer): Buffer {
  const profile = chunksOf(from).find((c) => c.type === 'iCCP');
  const own = chunksOf(png);
  if (!profile || own[0]?.type !== 'IHDR' || own.some((c) => c.type === 'iCCP')) return png;
  return Buffer.concat([png.subarray(0, 8), own[0].bytes, profile.bytes, ...own.slice(1).map((c) => c.bytes)]);
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Resolves once the page has drawn what was changed. */
const DRAWN = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))';

export class KubiCamera {
  /** The design being taken in parts: what there is of it so far. */
  private parts: { frameId: string; density: number; rows: Buffer[]; width: number; height: number; next: number } | null = null;
  /** Shots run one after another: one the bridge gave up on may still be at it. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly window: () => CameraWindow | null,
    private readonly fromBitmap: (bitmap: Buffer, size: Size) => CameraImage,
  ) {}

  /** The picture, once `shot` was the last part of it; null after any other part, or a mere sizing. */
  take(shot: KubiPreviewShot): Promise<KubiPhotograph | null> {
    const taken = this.turn.then(() => this.takeNow(shot));
    this.turn = taken.catch(() => undefined);
    return taken;
  }

  private async takeNow({ view, take }: KubiPreviewShot): Promise<KubiPhotograph | null> {
    const w = this.window();
    if (!w) throw new Error('The Design worker is not open.');
    if (!take) {
      this.parts = null;
      await this.fit(w, view, null);
      return null;
    }
    const { frame, rect, top } = take;
    if (top === 0) this.parts = { frameId: frame.id, density: pictureDensity(frame), rows: [], width: 0, height: 0, next: 0 };
    const parts = this.parts;
    if (!parts || parts.frameId !== frame.id || parts.next !== top) throw new Error('A part of the design is missing.');

    // The window's px for a CSS px of the page.
    const scale = await this.fit(w, view, parts.density);
    // Whole px of the design only: a part of one would show what is behind it.
    const px = (v: number) => Math.floor(v * scale + 0.01);
    const { image, bitmap } = await this.still(w, { x: px(rect.x), y: px(rect.y), width: px(rect.width), height: px(rect.height) });
    const size = image.getSize();
    if (parts.rows.length && size.width !== parts.width) throw new Error('The window changed size while it was photographed.');
    parts.rows.push(bitmap);
    parts.width = size.width;
    parts.height += size.height;
    parts.next = top + rect.height;
    if (parts.next < frame.height) return null;
    this.parts = null;

    const whole = parts.rows.length === 1 ? image : this.fromBitmap(Buffer.concat(parts.rows), { width: parts.width, height: parts.height });
    const colours = image.crop({ x: 0, y: 0, width: 1, height: 1 }).toPNG();
    return { png: withProfile(whole.toPNG(), colours), thumb: withProfile(this.small(whole).toPNG(), colours) };
  }

  /** The top of the picture, small. */
  private small(whole: CameraImage): CameraImage {
    const { width, height } = whole.getSize();
    const shown = Math.min(height, Math.round(width * THUMB_ASPECT));
    const top = shown < height ? whole.crop({ x: 0, y: 0, width, height: shown }) : whole;
    const scale = Math.min(1, THUMB.width / width, THUMB.height / shown);
    return top.resize({ width: Math.max(1, Math.round(width * scale)), quality: 'best' });
  }

  /**
   * Make the page `view` CSS px, drawn at `density` px for each (null: as the
   * display has it), and answer how many px of the window one of its is. The
   * page itself only ever sees `view`: the rest is the window's size and a scale.
   */
  private async fit(w: CameraWindow, view: Size, density: number | null): Promise<number> {
    const page = w.webContents;
    // The user's own zoom, which every window of the app shares.
    const zoom = page.getZoomFactor();
    const ratio = Number(await page.executeJavaScript('devicePixelRatio')) || 1;
    const unscaled = { width: Math.round(view.width * zoom), height: Math.round(view.height * zoom) };
    // To a whole px of the page's height, where the parts of a tall design meet.
    const height = density === null ? unscaled.height : Math.max(1, Math.round((unscaled.height * density) / ratio));
    const scale = height / unscaled.height;
    if (scale === 1) page.disableDeviceEmulation();
    else {
      page.enableDeviceEmulation({
        screenPosition: 'desktop',
        screenSize: unscaled,
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: 0,
        viewSize: unscaled,
        scale,
      });
    }
    w.setContentSize(Math.ceil(unscaled.width * scale), height);
    await page.executeJavaScript(DRAWN);
    return zoom * scale;
  }

  /** That part of the window once two looks at it agree; as it is, when something in it never rests. */
  private async still(w: CameraWindow, rect: Rect): Promise<{ image: CameraImage; bitmap: Buffer }> {
    let last: Buffer | null = null;
    for (let look = 1; ; look++) {
      const image = await w.webContents.capturePage(rect, { stayHidden: true });
      if (!image.isEmpty()) {
        const bitmap = image.toBitmap();
        if (last?.equals(bitmap) || look >= LOOKS) return { image, bitmap };
        last = bitmap;
      } else if (look >= LOOKS) {
        throw new Error('The Design worker drew nothing to photograph.');
      }
      await pause(LOOK_MS);
    }
  }
}
