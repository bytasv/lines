import { useRef, type ComponentProps, type ReactNode } from 'react';
import { SignIn } from '@clerk/clerk-react';
import { useComputedColorScheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { clerkAppearance } from '../lib/clerkAppearance';
import { Says } from './landing/Closing';
import { LogoArt } from './landing/drawings';
import { Mark } from './landing/pictures';
import { useSize } from './landing/scroll';
import site from './landing/site.module.css';
import css from './Entrance.module.css';

/** The logo's lines, down past the words and out to the right, as large as there is room for. */
function Corner() {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  return (
    <div ref={box} className={css.lines}>
      <LogoArt w={w} h={h} />
    </div>
  );
}

interface EntranceProps {
  /** What Lines says, and what it asks, as large as each other. */
  says: string;
  asks: string;
  /** What comes under that, by whether it is on a phone. */
  children: (phone: boolean) => ReactNode;
}

/**
 * Where somebody signs in: the end of the landing page once more, with its lines, its column and its words
 * where they were, so that only what is under the words changes on the way here.
 */
export function Entrance({ says, asks, children }: EntranceProps) {
  const phone = !!useMediaQuery('(max-width: 700px)', undefined, { getInitialValueInEffect: false });
  return (
    <div className={`${site.site} ${css.page}`} data-phone={phone || undefined}>
      <a className={css.brand} href="/welcome">
        <Mark />
        Lines
      </a>
      {!phone && <Corner />}
      <main>
        <Says next={asks} phone={phone}>
          {says}
        </Says>
        {children(phone)}
      </main>
    </div>
  );
}

/** Clerk's own form in the app's look. One for both: whoever has no account gets one. */
export function WayIn(props: Omit<ComponentProps<typeof SignIn>, 'withSignUp' | 'appearance'>) {
  const scheme = useComputedColorScheme('dark');
  return (
    <div className={css.way}>
      <SignIn {...(props as ComponentProps<typeof SignIn>)} withSignUp appearance={clerkAppearance(scheme)} />
      <p>New here? This signs you up too.</p>
    </div>
  );
}
