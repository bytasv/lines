const FAVICON_SRC = '/favicon.png';
// The theme's own: blue-6 and green-6 as the sidebar's status dots, yellow-5 as the count on the logo.
const RUNNING_BLUE = '#4b84be';
const FINISHED_GREEN = '#529158';
const WAITING_AMBER = '#d89f3a';
const ON_AMBER = '#1a1a1a';

interface FaviconState {
  /** Sessions that need the user. */
  waiting: number;
  /** Something has finished that nobody has looked at. */
  finished: boolean;
  running: boolean;
}

let baseImage: Promise<HTMLImageElement> | null = null;
let pending: FaviconState | null = null;
let lastKey = '';

function loadBase(): Promise<HTMLImageElement> {
  if (!baseImage) {
    baseImage = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = FAVICON_SRC;
    });
  }
  return baseImage;
}

function faviconLink(): HTMLLinkElement | null {
  return document.querySelector('link[rel="icon"]');
}

function restorePlain(): void {
  const link = faviconLink();
  if (!link) return;
  link.type = 'image/png';
  link.href = FAVICON_SRC;
}

function drawLogo(ctx: CanvasRenderingContext2D, img: HTMLImageElement, size: number): void {
  const ratio = img.width / img.height;
  let w = size;
  let h = size;
  if (ratio > 1) h = size / ratio;
  else w = size * ratio;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
}

function render(img: HTMLImageElement, state: FaviconState): void {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  drawLogo(ctx, img, size);

  if (state.waiting > 0) {
    const r = size * 0.34;
    const cx = size - r;
    const cy = size - r;
    ctx.fillStyle = WAITING_AMBER;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ON_AMBER;
    ctx.font = `bold ${Math.round(r * 1.3)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = state.waiting > 9 ? '9+' : String(state.waiting);
    ctx.fillText(label, cx, cy + 1);
  } else {
    const r = size * 0.22;
    const cx = size - r - 2;
    const cy = size - r - 2;
    ctx.fillStyle = state.finished ? FINISHED_GREEN : RUNNING_BLUE;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const link = faviconLink();
  if (!link) return;
  link.type = 'image/png';
  link.href = canvas.toDataURL('image/png');
}

/** Put on the favicon what the sessions need first: a count, a green dot for a finish, a blue one while they run. */
export function updateFavicon(state: FaviconState): void {
  const key = `${state.waiting}|${state.finished}|${state.running}`;
  if (key === lastKey) return;
  lastKey = key;

  if (state.waiting === 0 && !state.finished && !state.running) {
    pending = null;
    restorePlain();
    return;
  }

  try {
    pending = state;
    void loadBase()
      .then((img) => {
        if (pending) render(img, pending);
      })
      .catch(() => {
        // ignore — title badge still conveys the count
      });
  } catch {
    // ignore
  }
}
