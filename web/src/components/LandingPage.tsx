import { useMemo, useRef, type CSSProperties } from 'react';
import { Site } from './landing/buttons';
import { DayNarrow, ENDS as ENDS_NARROW, HeroNarrow } from './landing/DayNarrow';
import { DayWide, ENDS as ENDS_WIDE, STAGE } from './landing/DayWide';
import { HeadNarrow, HeadWide } from './landing/Head';
import { useSize } from './landing/scroll';
import { SectionsNarrow } from './landing/SectionsNarrow';
import { SectionsWide } from './landing/SectionsWide';
import site from './landing/site.module.css';
import { isHandheld } from './SendToMac';
import css from './LandingPage.module.css';

/** From here up, the story is told on a stage as wide as the window; below, as a phone tells it. */
const WIDE_FROM = 1100;
/** The widest column of a phone's page (LandingPage.module.css, --column). */
const COLUMN = 560;

/**
 * The marketing page: a story told by scrolling, then what else there is, in the parts under landing/.
 * Every word of it is in landing/content.tsx.
 *
 * The app shows it to whoever is signed out, and to anybody at /welcome. The same component is also
 * built on its own for the apex, with `appUrl` set (web/src/landing.tsx). That page is served by the
 * relay's host, so nothing of the app may be in it, nor Clerk: what the story shows of the app is drawn
 * or a picture, and every way in is a plain link to the app's sign-in page.
 */
export function LandingPage({ appUrl }: { appUrl?: string } = {}) {
  const page = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const { w } = useSize(page);
  const wide = w >= WIDE_FROM;
  const here = useMemo(() => ({ app: appUrl ?? '', page: appUrl ? '/' : '/welcome', handheld: isHandheld() }), [appUrl]);
  return (
    <Site.Provider value={here}>
      <div
        ref={page}
        className={`${site.site} ${css.page}`}
        data-narrow={!wide || undefined}
        style={{ '--k': Math.min(1, w / STAGE.w).toFixed(4) } as CSSProperties}
      >
        {wide ? (
          <>
            <HeadWide ref={head} ends={ENDS_WIDE} />
            <main>
              <DayWide head={head} />
              <SectionsWide />
            </main>
          </>
        ) : (
          <>
            <HeadNarrow ref={head} ends={ENDS_NARROW} />
            <main>
              <HeroNarrow />
              <DayNarrow head={head} />
              <SectionsNarrow w={Math.min(w, COLUMN)} />
            </main>
          </>
        )}
      </div>
    </Site.Provider>
  );
}
