/**
 * Lines' own UI, captured for Kubi in the user's tab: the agent's `capture_ui`
 * with a `lines://` page (or Lines' own origin) lands here instead of Kubi's
 * headless browser, which would only see the sign-in page.
 *
 * The page loads in a hidden iframe of this same origin, so it is signed in the
 * way this tab is, at the width the agent asked for, with the user's real data
 * and theme. The frame runs in capture mode (lib/captureMode.ts): it renders, it
 * reads, and it never acts or saves, whatever the steps click. Kubi's own
 * in-page capture (`utils/webImport/inPageCapture.ts`, imported from Kubi's dev
 * server, the same extractor its website capture uses) then turns the frame's
 * document into a snapshot the embedded editor imports.
 *
 * Steps run as DOM events here, not through a browser driver: clicks, typing and
 * key presses reach the app's handlers; CSS `:hover` cannot be forced this way
 * (a hover step fires the pointer events JavaScript listens to).
 */
import type { KubiCaptureStep } from '@lines/shared';

const LOAD_TIMEOUT_MS = 25_000;
const STEP_TIMEOUT_MS = 10_000;
const SETTLE_MS = 300;

export interface LinesCaptureOptions {
  kubiOrigin: string;
  /** Path on this origin, e.g. `/session/<id>`. */
  path: string;
  width: number;
  height: number;
  selector?: string;
  waitFor?: string;
  steps?: KubiCaptureStep[];
  colorScheme?: 'light' | 'dark';
}

export interface LinesCaptureResult {
  snapshot: unknown;
  fonts: Record<string, string>;
  images: Record<string, string>;
  warnings: string[];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The element for `selector` in `doc`, waiting up to `ms`; null on timeout. Throws on an invalid selector. */
async function waitForElement(doc: Document, selector: string, ms: number): Promise<Element | null> {
  for (const end = Date.now() + ms; ; ) {
    const el = doc.querySelector(selector);
    if (el) return el;
    if (Date.now() > end) return null;
    await sleep(100);
  }
}

function frameUrl(path: string): string {
  const url = new URL(path, window.location.origin);
  if (url.origin !== window.location.origin) throw new Error('Only pages of this Lines app can be captured here.');
  url.searchParams.set('lines-capture', '1');
  return url.toString();
}

/** Type into an input, textarea or editable element the way a user would, so React sees it. */
function typeInto(el: Element, text: string): void {
  const win = el.ownerDocument.defaultView!;
  (el as HTMLElement).focus?.();
  if (el instanceof win.HTMLInputElement || el instanceof win.HTMLTextAreaElement) {
    const proto = el instanceof win.HTMLInputElement ? win.HTMLInputElement.prototype : win.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, text);
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
    return;
  }
  if ((el as HTMLElement).isContentEditable) {
    el.textContent = text;
    el.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: text }));
    return;
  }
  throw new Error('not a text field');
}

function press(target: Element, combo: string): void {
  const win = target.ownerDocument.defaultView!;
  const parts = combo.split('+');
  const key = parts.pop()!;
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const init: KeyboardEventInit = {
    key,
    bubbles: true,
    cancelable: true,
    metaKey: mods.has('meta') || mods.has('cmd'),
    ctrlKey: mods.has('control') || mods.has('ctrl'),
    altKey: mods.has('alt') || mods.has('option'),
    shiftKey: mods.has('shift'),
  };
  target.dispatchEvent(new win.KeyboardEvent('keydown', init));
  target.dispatchEvent(new win.KeyboardEvent('keyup', init));
}

function hover(el: Element): void {
  const win = el.ownerDocument.defaultView!;
  const r = el.getBoundingClientRect();
  const at = { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  el.dispatchEvent(new win.PointerEvent('pointerover', at));
  el.dispatchEvent(new win.PointerEvent('pointerenter', { ...at, bubbles: false }));
  el.dispatchEvent(new win.MouseEvent('mouseover', at));
  el.dispatchEvent(new win.MouseEvent('mouseenter', { ...at, bubbles: false }));
  el.dispatchEvent(new win.PointerEvent('pointermove', at));
  el.dispatchEvent(new win.MouseEvent('mousemove', at));
}

async function runSteps(doc: Document, steps: KubiCaptureStep[]): Promise<void> {
  for (const [i, step] of steps.entries()) {
    const label = `step ${i + 1} (${step.action}${'selector' in step && step.selector ? ` "${step.selector}"` : ''})`;
    try {
      if (step.action === 'wait' && 'ms' in step) {
        await sleep(step.ms);
        continue;
      }
      const selector = 'selector' in step ? step.selector : undefined;
      const el = selector ? await waitForElement(doc, selector, STEP_TIMEOUT_MS) : doc.activeElement ?? doc.body;
      if (!el) throw new Error(`nothing matched within ${STEP_TIMEOUT_MS / 1000} s`);
      switch (step.action) {
        case 'click':
          (el as HTMLElement).scrollIntoView?.({ block: 'center' });
          (el as HTMLElement).click();
          break;
        case 'hover':
          hover(el);
          break;
        case 'scroll':
          (el as HTMLElement).scrollIntoView?.({ block: 'center' });
          break;
        case 'type':
          typeInto(el, step.text);
          break;
        case 'press':
          press(el, step.key);
          break;
        case 'wait':
          break; // waited for the selector above
      }
      // Let the app react (menus open on the next frame, popovers after a tick).
      await sleep(150);
    } catch (err) {
      throw new Error(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Two animation frames of `win`, then a short pause: what was just triggered has painted. */
async function settle(win: Window): Promise<void> {
  await new Promise<void>((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => r())));
  await sleep(SETTLE_MS);
}

/**
 * Capture a page of this Lines app as Kubi sees a website: a hidden frame, the
 * wait, the colour scheme and the steps, then Kubi's in-page capture.
 */
export async function captureLinesPage(opts: LinesCaptureOptions): Promise<LinesCaptureResult> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  // Laid out at the asked size, but out of sight and out of the way.
  Object.assign(iframe.style, {
    position: 'fixed',
    left: '-20000px',
    top: '0',
    width: `${opts.width}px`,
    height: `${opts.height}px`,
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
  });
  const loaded = new Promise<void>((resolve, reject) => {
    iframe.onload = () => resolve();
    iframe.onerror = () => reject(new Error('The Lines page did not load.'));
  });
  iframe.src = frameUrl(opts.path);
  document.body.appendChild(iframe);
  try {
    await Promise.race([
      loaded,
      sleep(LOAD_TIMEOUT_MS).then(() => {
        throw new Error('The Lines page did not load.');
      }),
    ]);
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) throw new Error('The Lines page could not be read.');
    const target = opts.waitFor ?? opts.selector;
    if (target) {
      const shown = await waitForElement(doc, target, LOAD_TIMEOUT_MS);
      if (!shown) throw new Error(`The Lines page never showed ${target}. Check the selector against the code, or that the session has what you want to capture.`);
    }
    if (opts.colorScheme) doc.documentElement.setAttribute('data-mantine-color-scheme', opts.colorScheme);
    if (opts.steps?.length) await runSteps(doc, opts.steps);
    await doc.fonts?.ready;
    await settle(win);
    const root = opts.selector ? doc.querySelector(opts.selector) : null;
    if (opts.selector && !root) throw new Error(`${opts.selector} is not on the page after the steps.`);
    const kit = (await import(/* @vite-ignore */ `${opts.kubiOrigin}/utils/webImport/inPageCapture.ts`)) as {
      captureDocument: (o: { doc: Document; root?: Element | null; url?: string }) => Promise<LinesCaptureResult>;
    };
    return await kit.captureDocument({ doc, root, url: new URL(opts.path, window.location.origin).toString() });
  } finally {
    iframe.remove();
  }
}
