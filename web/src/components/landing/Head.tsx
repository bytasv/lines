import { memo, useContext, useEffect, useState, type CSSProperties, type Ref } from 'react';
import { ActionIcon, Button } from '@mantine/core';
import { IconBrandGithub, IconMenu2, IconX } from '@tabler/icons-react';
import { signInHref } from '../../lib/asked';
import { DESKTOP_DOWNLOAD_ENABLED, DESKTOP_DOWNLOAD_HREF } from '../../lib/storage';
import { Site } from './buttons';
import { LINKS, REPO, type Part } from './content';
import { Mark } from './pictures';
import css from './Head.module.css';

/** What Clerk leaves on the whole domain for whoever is signed in: splash-guard.js reads it too. */
const SIGNED_IN = /(?:^|; )__client_uat(?:_[^=]*)?=[1-9]/;

/** Into the app: signing in first, for whoever has to. */
function Enter({ size }: { size: 'xs' | 'sm' }) {
  const { app } = useContext(Site);
  const [signedIn] = useState(() => SIGNED_IN.test(document.cookie));
  return (
    <Button component="a" href={signedIn ? `${app}/` : signInHref(app)} variant="default" size={size}>
      {signedIn ? 'Open Lines' : 'Sign in'}
    </Button>
  );
}

const Brand = () => (
  <a className={css.brand} href="#top">
    <Mark />
    Lines
  </a>
);

/**
 * The story's progress along the bottom of the header: a segment per beat, as the app draws a workflow's
 * steps. `ends` says where each one ends. How far the story is comes from `--told` on the header, which the
 * story sets itself: the header is not drawn again for it.
 */
const Segments = ({ ends }: { ends: number[] }) => (
  <span className={css.segments} aria-hidden="true">
    {ends.map((end, i) => {
      const from = i ? ends[i - 1] : 0;
      return (
        <i key={end} style={{ flexGrow: end - from, '--from': from, '--long': end - from } as CSSProperties}>
          <i />
        </i>
      );
    })}
  </span>
);

const Links = ({ onPick }: { onPick?: () => void }) =>
  (Object.keys(LINKS) as Part[]).map((part) => (
    <a key={part} href={`#${part}`} onClick={onPick}>
      {LINKS[part]}
    </a>
  ));

interface HeadProps {
  ref: Ref<HTMLElement>;
  ends: number[];
}

export const HeadWide = memo(function HeadWide({ ref, ends }: HeadProps) {
  const { handheld } = useContext(Site);
  return (
    <header ref={ref} className={css.wide}>
      <Brand />
      <nav aria-label="On this page">
        <Links />
      </nav>
      <span className={css.acts}>
        <ActionIcon component="a" href={REPO} target="_blank" rel="noreferrer" variant="subtle" color="gray" size={36} aria-label="Lines on GitHub">
          <IconBrandGithub size={20} stroke={1.5} />
        </ActionIcon>
        <Enter size="sm" />
        {DESKTOP_DOWNLOAD_ENABLED && !handheld && (
          <Button component="a" href={DESKTOP_DOWNLOAD_HREF} target="_blank" rel="noreferrer noopener" size="sm">
            Download
          </Button>
        )}
      </span>
      <Segments ends={ends} />
    </header>
  );
});

/** On a phone what it links to is behind a button. */
export const HeadNarrow = memo(function HeadNarrow({ ref, ends }: HeadProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const shut = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', shut);
    return () => window.removeEventListener('keydown', shut);
  }, [open]);
  const close = () => setOpen(false);
  return (
    <header ref={ref} className={css.narrow} data-open={open || undefined}>
      <div>
        <Brand />
        <Enter size="xs" />
        <ActionIcon variant="subtle" color="gray" size={40} aria-label={open ? 'Close the menu' : 'Menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <IconX size={21} stroke={1.6} /> : <IconMenu2 size={21} stroke={1.6} />}
        </ActionIcon>
        <Segments ends={ends} />
        {open && (
          <>
            {/* A tap beside the menu puts it away. */}
            <div className={css.beside} onClick={close} />
            <nav aria-label="On this page">
              <Links onPick={close} />
              <hr />
              <a href={REPO} target="_blank" rel="noreferrer" onClick={close}>
                GitHub
                <IconBrandGithub size={19} stroke={1.5} />
              </a>
            </nav>
          </>
        )}
      </div>
    </header>
  );
});
