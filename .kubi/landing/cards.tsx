import type { CSSProperties, ReactNode } from 'react';
import { CREWMEN, PROMPT, type Step } from '../../web/src/components/landing/crew';
import { HERO } from '../../web/src/components/landing/content';
import { AppWindow, CARD, Mark, SessionCard, WINDOW } from '../../web/src/components/landing/pictures';
import { bend } from '../../web/src/components/landing/scroll';
import site from '../../web/src/components/landing/site.module.css';
import { Field, PANEL, Talk } from '../../web/src/components/landing/Talk';
import css from './cards.module.css';

/*
 * What the landing page's story looks like where the page is not: on the card a shared link gets, and at the
 * top of the README. Made of the page's own parts, and exported like the pictures on it (export.mjs).
 */

const Put = ({ x, y, w, s, children }: { x: number; y: number; w?: number; s?: number; children: ReactNode }) => (
  <div style={{ position: 'absolute', left: x, top: y, width: w, transform: s ? `scale(${s})` : undefined, transformOrigin: '0 0' }}>{children}</div>
);

/** As in the story: two are done, one is at work. */
const AT: Step = 'drawn';

/** The three sessions one under the other, `apart` from each other round `middle`, and the lines Lines holds to them. */
const Three = ({ from, x, middle, apart }: { from: number; x: number; middle: number; apart: number }) => (
  <>
    <svg className={css.ties} width="100%" height="100%">
      {CREWMEN.map((who, i) => (
        <path key={who} d={bend(from, middle + (i - 1) * 10, x, middle + (i - 1) * apart)} />
      ))}
    </svg>
    {CREWMEN.map((who, i) => (
      <Put key={who} x={x} y={middle + (i - 1) * apart - CARD.h / 2} w={CARD.w}>
        <SessionCard who={who} step={AT} />
      </Put>
    ))}
  </>
);

/** 1200 by 630, which is what link previews ask for. */
const Shared = () => (
  <div className={`${site.site} ${css.shared}`} style={{ width: 1200, height: 630 }}>
    <Put x={64} y={52}>
      <span className={css.brand}>
        <Mark size={32} />
        Lines
      </span>
    </Put>
    <Put x={64} y={138} w={1072}>
      <div className={css.says}>
        <h1>{HERO.title}</h1>
        <p>Your own machine, your own accounts. Free and open source.</p>
      </div>
    </Put>
    <Put x={64} y={378} w={420} s={1.2}>
      <Field words={PROMPT} />
    </Put>
    <Three from={64 + 420 * 1.2} x={738} middle={442} apart={104} />
    <span className={css.address}>heylines.com</span>
  </div>
);

/** One conversation, and the three sessions it runs. */
const Runs = () => (
  <div className={`${site.site} ${css.runs}`} style={{ width: 1080, height: 656 }}>
    <Put x={56} y={48}>
      <div className={css.panel}>
        <Talk step={AT} />
      </div>
    </Put>
    <Three from={56 + PANEL.w} x={626} middle={48 + PANEL.h / 2} apart={148} />
  </div>
);

/** The canvas in the app's window, with the picked design linked to where its button leads. */
const Designs = () => (
  <div className={site.site} style={{ width: WINDOW.w, height: WINDOW.h, borderRadius: 14, overflow: 'hidden' } as CSSProperties}>
    <AppWindow step="linked" picked />
  </div>
);

/** Every one by the name of its file. */
export const CARDS: Record<string, ReactNode> = { og: <Shared />, 'readme-lines': <Runs />, 'readme-design': <Designs /> };
