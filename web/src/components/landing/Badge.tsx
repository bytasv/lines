import { MADE } from './content';
import { Stars } from './drawings';
import css from './Badge.module.css';

/** Where Lines is made, over the first words, and on to the part of the page about it. */
export const MadeBadge = () => (
  <a className={css.badge} href={`#${MADE.id}`}>
    <Stars />
    {MADE.title}
  </a>
);
