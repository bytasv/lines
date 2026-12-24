/** More of the screen than this out of sight is a keyboard; the status bar alone is about 60px. */
const COVERED_MIN_PX = 160;

/**
 * The screen height to cap the app's shell at, or `null` where `100dvh` is right by itself.
 *
 * An iPhone home-screen app is drawn under the status bar, yet iOS reports `100dvh`
 * sometimes as the whole screen and sometimes as the screen less the status bar. The
 * shell adds the inset back (`--lines-viewport` in index.css), and this keeps it from
 * adding it to a height that already has it.
 */
export function standaloneScreenHeight(view: {
  /** Running from the iOS home screen. */
  standalone: boolean;
  screenWidth: number;
  screenHeight: number;
  innerWidth: number;
  /** The visual viewport's. */
  visualHeight: number;
  scale: number;
}): number | null {
  if (!view.standalone) return null;
  // iOS keeps the portrait `screen` size when turned, so the window's width tells: it
  // is the screen's short side only in portrait, and never in a narrow iPad window.
  if (view.innerWidth !== Math.min(view.screenWidth, view.screenHeight)) return null;
  const height = Math.max(view.screenWidth, view.screenHeight);
  // With the keyboard up the shell ends above it. `--lines-keyboard` cannot tell: iOS
  // often shrinks `innerHeight` as well, and it then reads 0.
  if (height - view.visualHeight * view.scale > COVERED_MIN_PX) return null;
  return height;
}
