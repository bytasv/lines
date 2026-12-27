import { useComputedColorScheme } from '@mantine/core';
import keepDark from '../../assets/landing/keep-dark.webp';
import keepLight from '../../assets/landing/keep-light.webp';
import keepPhoneDark from '../../assets/landing/keep-phone-dark.webp';
import keepPhoneLight from '../../assets/landing/keep-phone-light.webp';
import pickDark from '../../assets/landing/pick-dark.webp';
import pickLight from '../../assets/landing/pick-light.webp';
import pickPhoneDark from '../../assets/landing/pick-phone-dark.webp';
import pickPhoneLight from '../../assets/landing/pick-phone-light.webp';
import startDark from '../../assets/landing/start-dark.webp';
import startLight from '../../assets/landing/start-light.webp';
import startPhoneDark from '../../assets/landing/start-phone-dark.webp';
import startPhoneLight from '../../assets/landing/start-phone-light.webp';
import tangentDark from '../../assets/landing/tangent-dark.webp';
import tangentLight from '../../assets/landing/tangent-light.webp';
import tangentPhoneDark from '../../assets/landing/tangent-phone-dark.webp';
import tangentPhoneLight from '../../assets/landing/tangent-phone-light.webp';
import teamDark from '../../assets/landing/team-dark.webp';
import teamLight from '../../assets/landing/team-light.webp';
import teamPhoneDark from '../../assets/landing/team-phone-dark.webp';
import teamPhoneLight from '../../assets/landing/team-phone-light.webp';
import css from './Shown.module.css';

type Sources = [dark: string, light: string, phoneDark: string, phoneLight: string];
const PICTURES: Record<string, Sources> = {
  start: [startDark, startLight, startPhoneDark, startPhoneLight],
  tangent: [tangentDark, tangentLight, tangentPhoneDark, tangentPhoneLight],
  keep: [keepDark, keepLight, keepPhoneDark, keepPhoneLight],
  pick: [pickDark, pickLight, pickPhoneDark, pickPhoneLight],
  team: [teamDark, teamLight, teamPhoneDark, teamPhoneLight],
};

/**
 * One of the small things, in a picture made of the app's own parts (.kubi/landing exports it). The wide
 * one comes with 40 px round it, which is where its shadows fall. Fetched only once it is nearly in view.
 */
export function Shown({ name, alt, phone }: { name: string; alt: string; phone?: boolean }) {
  const light = useComputedColorScheme('dark') === 'light';
  const src = PICTURES[name][(phone ? 2 : 0) + (light ? 1 : 0)];
  const [width, height] = phone ? [344, 260] : [640, 440];
  return (
    <div className={phone ? css.phone : css.wide}>
      <img src={src} alt={alt} width={width} height={height} loading="lazy" decoding="async" />
    </div>
  );
}
