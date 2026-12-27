import type { ComponentProps } from 'react';
import type { SignIn } from '@clerk/clerk-react';
import type { MantineColorsTuple } from '@mantine/core';
import { theme } from '../theme';

type Appearance = NonNullable<ComponentProps<typeof SignIn>['appearance']>;

const { monoLight, monoDark, dark, gray, red, green } = theme.colors as Record<string, MantineColorsTuple>;

/** What the app's own "default" button is made of. Twice the class: Clerk has rules by variant, which come first otherwise. */
const plain = {
  '&&': {
    background: 'var(--mantine-color-default)',
    border: '1px solid var(--mantine-color-default-border)',
    boxShadow: 'none',
    color: 'var(--mantine-color-default-color)',
  },
};
/** Clerk shows what has the keyboard with a shadow, which these have none of. */
const focus = { '&&:focus-visible': { outline: '2px solid var(--mantine-primary-color-filled)', outlineOffset: 2 } };
/** On a phone a field needs 16px, or iOS zooms the page into it, and a button a thumb's height. */
const PHONE = '@media (max-width: 700px)';
const size = { height: 36, minHeight: 36, padding: '0 12px', fontSize: 14, [PHONE]: { height: 42, minHeight: 42 } };

/** What only its first step has: the field for whoever it is. Its other steps share that step's class name. */
const FIRST_STEP = '.cl-card:has(.cl-formField__identifier)';

/**
 * Clerk's sign-in form in the app's look: colours, corners and spacing, on the page itself and not on a card.
 * What it is made of stays Clerk's, and so does "Secured by Clerk", which its free plan asks for.
 *
 * `variables` are plain colours, because Clerk works out others from them.
 */
export function clerkAppearance(scheme: 'light' | 'dark'): Appearance {
  const night = scheme === 'dark';
  return {
    variables: {
      colorPrimary: night ? monoDark[6] : monoLight[6],
      colorPrimaryForeground: night ? '#000000' : '#ffffff',
      colorForeground: night ? dark[0] : '#000000',
      colorMutedForeground: night ? dark[2] : gray[6],
      colorNeutral: night ? '#ffffff' : '#000000',
      colorBackground: night ? dark[9] : monoLight[0],
      colorInput: night ? dark[6] : '#ffffff',
      colorInputForeground: night ? dark[0] : '#000000',
      colorDanger: night ? red[5] : red[7],
      colorSuccess: green[6],
      borderRadius: '8px',
      fontFamily: 'inherit',
      fontSize: '14px',
    },
    elements: {
      rootBox: { width: '100%' },
      cardBox: { width: '100%', maxWidth: 'none', border: 0, borderRadius: 0, boxShadow: 'none', overflow: 'visible' },
      card: { gap: 14, margin: 0, padding: 0, border: 0, borderRadius: 0, boxShadow: 'none', background: 'none', textAlign: 'left' },
      main: { gap: 14, margin: 0 },
      form: { gap: 14 },
      header: {
        alignItems: 'flex-start',
        // On the first step the page says it (Entrance.tsx). Later it is where a code was sent to.
        [`${FIRST_STEP} &`]: { display: 'none' },
      },
      headerTitle: { fontSize: 18 },
      socialButtons: { gap: 10, [PHONE]: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' } },
      socialButtonsBlockButton: { ...size, ...plain, ...focus, '&&:hover': { background: 'var(--mantine-color-default-hover)' } },
      // Its mark is black, whatever it stands on.
      providerIcon__github: { filter: night ? 'invert(1)' : 'none' },
      dividerLine: { background: 'var(--mantine-color-default-border)' },
      formFieldInput: { ...size, ...plain, ...focus, [PHONE]: { height: 42, minHeight: 42, fontSize: 16 } },
      formButtonPrimary: {
        ...size,
        ...focus,
        fontWeight: 600,
        // Three times: its rules go by variant and by colour.
        '&&&': { background: 'var(--mantine-primary-color-filled)', border: 0, boxShadow: 'none' },
        '&&&:hover': { background: 'var(--mantine-primary-color-filled-hover)' },
        '&&&::before, &&&::after': { display: 'none' },
      },
      otpCodeFieldInput: plain,
      buttonArrowIcon: { display: 'none' },
      // To the right, beside what the page says on the left. A development instance adds a line, and stripes.
      footer: {
        margin: 0,
        padding: '14px 0 0',
        background: 'none',
        '& > :first-of-type, & > :last-of-type': { width: '100%', padding: 0, border: 0 },
        '& > :last-of-type > div:not(:last-child)': { display: 'none' },
        '& > :last-of-type > div:last-child': { alignItems: 'flex-end', gap: 4 },
        '& > :last-of-type > div:last-child > div': { justifyContent: 'flex-end' },
      },
      footerAction: { margin: '0 0 10px' },
    },
  };
}
