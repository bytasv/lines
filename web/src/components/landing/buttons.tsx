import { createContext, useContext } from 'react';
import { Button, type ButtonProps } from '@mantine/core';
import { IconArrowRight, IconBrandAppleFilled } from '@tabler/icons-react';
import { signInHref } from '../../lib/asked';
import { DESKTOP_DOWNLOAD_ENABLED, DESKTOP_DOWNLOAD_HREF } from '../../lib/storage';
import { SendToMac } from '../SendToMac';

/** Where the landing page is, and who reads it. */
export interface SiteProps {
  /** The app's origin, empty where the page is on the app's own host. */
  app: string;
  /** This page's own address on its host. */
  page: string;
  /** On a phone or a tablet, which the Mac app cannot be put on, however wide its window is. */
  handheld: boolean;
}
export const Site = createContext<SiteProps>({ app: '', page: '/welcome', handheld: false });

const ICON = { sm: 16, md: 19, lg: 20 } as const;
type Size = keyof typeof ICON;

/** The way to the Mac app: its download, or from a phone this page on the reader's Mac. Nothing where no build is published. */
export function GetTheApp({ size = 'lg', ...props }: ButtonProps & { size?: Size }) {
  const { page, handheld } = useContext(Site);
  if (!DESKTOP_DOWNLOAD_ENABLED) return null;
  if (handheld) return <SendToMac page={page} size={size} {...props} />;
  return (
    <Button
      component="a"
      href={DESKTOP_DOWNLOAD_HREF}
      target="_blank"
      rel="noreferrer noopener"
      size={size}
      leftSection={<IconBrandAppleFilled size={ICON[size]} />}
      {...props}
    >
      Download for Mac
    </Button>
  );
}

/** On to the app, which signs somebody new in or up. The first button where there is no other. */
export function GetStarted({ size = 'lg', variant = 'outline', arrow = true, ...props }: ButtonProps & { size?: Size; arrow?: boolean }) {
  const { app } = useContext(Site);
  return (
    <Button
      component="a"
      href={signInHref(app)}
      size={size}
      variant={DESKTOP_DOWNLOAD_ENABLED ? variant : 'filled'}
      rightSection={arrow && <IconArrowRight size={size === 'lg' ? 18 : 15} />}
      {...props}
    >
      Get started
    </Button>
  );
}
