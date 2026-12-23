import { useId } from 'react';
import type { KubiLook } from '../lib/kubiChoice';
import styles from './KubiChoice.module.css';

/**
 * The Kubi choice's picture: one screen, drawn on the left of a slanted seam and
 * code on the right. Where the seam stands and how big things are drawn is all
 * CSS, by the card's `data-step`.
 */

type Art = 'sidebar' | 'cards' | 'hero' | 'code';
/** x, y, width, height, tone, corner: a bar on a 96 by 64 screen. */
type Bar = [number, number, number, number, string, number?];

const ART: Record<Art, Bar[]> = {
  sidebar: [
    [0, 0, 26, 64, 'soft', 0],
    [6, 8, 14, 4, 'firm'],
    [6, 17, 11, 3, 'firm'],
    [6, 24, 13, 3, 'firm'],
    [6, 31, 9, 3, 'firm'],
    [34, 9, 34, 5, 'firm'],
    [34, 20, 54, 3, 'soft'],
    [34, 27, 46, 3, 'soft'],
    [34, 34, 50, 3, 'soft'],
    [34, 46, 26, 10, 'cyan', 3],
  ],
  cards: [
    [8, 8, 30, 5, 'firm'],
    [73, 7, 15, 7, 'pink', 3.5],
    [8, 22, 24, 34, 'soft', 3],
    [36, 22, 24, 34, 'soft', 3],
    [64, 22, 24, 34, 'soft', 3],
    [12, 27, 16, 10, 'firm', 2],
    [40, 27, 16, 10, 'cyan', 2],
    [68, 27, 16, 10, 'firm', 2],
    [12, 42, 12, 3, 'firm'],
    [40, 42, 14, 3, 'firm'],
    [68, 42, 10, 3, 'firm'],
  ],
  hero: [
    [40, 9, 16, 16, 'coral', 8],
    [24, 32, 48, 5, 'firm'],
    [31, 41, 34, 3, 'soft'],
    [37, 50, 22, 8, 'firm', 4],
  ],
  code: [
    [8, 8, 12, 3, 'firm'],
    [23, 8, 22, 3, 'soft'],
    [14, 16, 20, 3, 'soft'],
    [37, 16, 12, 3, 'firm'],
    [52, 16, 26, 3, 'soft'],
    [20, 24, 30, 3, 'soft'],
    [53, 24, 14, 3, 'firm'],
    [20, 32, 16, 3, 'firm'],
    [39, 32, 36, 3, 'soft'],
    [20, 40, 40, 3, 'soft'],
    [14, 48, 12, 3, 'firm'],
    [29, 48, 18, 3, 'soft'],
    [8, 56, 14, 3, 'firm'],
  ],
};

const TONE: Record<string, string> = {
  soft: styles.soft,
  firm: styles.firm,
  cyan: styles.cyan,
  pink: styles.pink,
  coral: styles.coral,
};

function Screen({ art }: { art: Art }) {
  return (
    <svg viewBox="0 0 96 64" aria-hidden>
      {ART[art].map(([x, y, w, h, tone, r = 1.5], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx={r} className={TONE[tone]} />
      ))}
    </svg>
  );
}

/** `look`: what the canvas shows, one design or what the follow-up's answer would put there. */
export function KubiChoicePicture({ look, own }: { look: KubiLook; own: string }) {
  return (
    <span className={styles.stage} aria-hidden>
      <span className={styles.frames} data-look={look}>
        <span className={styles.frame} data-at="left">
          <Screen art="sidebar" />
        </span>
        <span className={styles.frame} data-at="right">
          <Screen art="hero" />
        </span>
        <span className={styles.frame} data-at="mid">
          <Screen art="cards" />
          <i className={styles.handles} />
        </span>
        <span className={styles.frame} data-at="own">
          <span className={styles.words}>{own}</span>
          <i className={styles.caret} />
        </span>
        <svg className={styles.cursor} viewBox="0 0 16 19" width="16" height="19">
          <path d="M1.5 1.5v13.2l3.6-3.2 2.6 5.8 2.6-1.2-2.6-5.7 4.9-.4z" />
        </svg>
      </span>
      <span className={styles.code}>
        <span className={styles.frames} data-look="one">
          <span className={styles.frame} data-at="mid">
            <Screen art="code" />
          </span>
        </span>
      </span>
      <span className={styles.line} />
    </span>
  );
}

/** Kubi's mark, as its own app draws it. */
export function KubiMark({ size = 20 }: { size?: number }) {
  const id = useId();
  const arm = `${id}-arm`;
  const stem = `${id}-stem`;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M20.391 3.14661C21.3808 4.43136 21.1386 6.27285 19.85 7.25969L13.6604 12L19.85 16.7403C21.1386 17.7272 21.3808 19.5686 20.391 20.8534C19.4013 22.1381 17.5543 22.3797 16.2658 21.3928L7.03875 14.3262C6.31381 13.7711 5.8889 12.9114 5.8889 12C5.8889 11.0886 6.31381 10.2289 7.03875 9.67375L16.2658 2.60719C17.5543 1.62035 19.4013 1.86186 20.391 3.14661Z"
        fill={`url(#${arm})`}
      />
      <rect x="4" y="2" width="5.9365" height="20" rx="2.96825" fill={`url(#${stem})`} />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M9.9365 7.45449V16.5455L7.03875 14.3262C6.31381 13.771 5.8889 12.9114 5.8889 12C5.8889 11.0886 6.31381 10.2289 7.03875 9.67375L9.9365 7.45449Z"
        fill="white"
      />
      <defs>
        <linearGradient id={arm} x1="13.4445" y1="2" x2="13.4445" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#E859FF" />
          <stop offset="1" stopColor="#FF5C44" />
        </linearGradient>
        <linearGradient id={stem} x1="6.96825" y1="2" x2="6.96825" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#15B9FF" />
          <stop offset="1" stopColor="#0BF4E6" />
        </linearGradient>
      </defs>
    </svg>
  );
}
