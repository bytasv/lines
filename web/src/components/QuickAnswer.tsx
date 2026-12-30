import { memo, type CSSProperties, type ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconChartBar,
  IconCheck,
  IconChevronDown,
  IconCircleDashed,
  IconClock,
  IconCopy,
  IconEqual,
  IconNotes,
  IconPlusMinus,
  IconQuestionMark,
  IconQuote,
  IconScale,
  IconShieldCheck,
  IconTrendingDown,
  IconTrendingUp,
  IconUser,
  type Icon,
} from '@tabler/icons-react';
import {
  keyFacts,
  QUICK_ITEMS_MAX,
  QUICK_STATE_TITLES,
  type QuickFact,
  type QuickNumber,
  type QuickReply,
  type QuickState,
} from '@lines/shared';
import composer from './Composer.module.css';
import styles from './QuickAnswer.module.css';

/** Pictures of what a fact is. On a round ground the sign of an action, such as a pencil, would read as a button. */
const SIGNS: Record<QuickState, Icon> = {
  checked: IconCheck,
  unchecked: IconCircleDashed,
  you: IconUser,
  risk: IconAlertTriangle,
  change: IconPlusMinus,
  same: IconEqual,
  decided: IconScale,
  check: IconShieldCheck,
};
const SIGN = { size: 14, stroke: 1.8 };

function StateSign({ fact: { state, title } }: { fact: QuickFact }) {
  if (!state) return <IconNotes {...SIGN} aria-hidden />;
  const Sign = SIGNS[state];
  const says = QUICK_STATE_TITLES[state];
  return (
    // The name beside it may say it already.
    <span className={styles.sign} {...(title === says ? { 'aria-hidden': true } : { role: 'img', 'aria-label': says, title: says })}>
      <Sign {...SIGN} stroke={state === 'checked' ? 2.2 : SIGN.stroke} />
    </span>
  );
}

/** One thing in the list: its number or sign on a round ground, its name, and the rest below that. */
function Item({
  mark,
  tone,
  name,
  beside,
  children,
}: {
  mark: ReactNode;
  /** It needs the user, or it is the option the agent would take. */
  tone?: 'needs' | 'pick' | false;
  name?: string;
  beside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className={styles.item}>
      <span className={styles.mark} data-tone={tone || undefined}>
        {mark}
      </span>
      <div className={styles.body}>
        {name && (
          <div className={styles.name}>
            {name}
            {beside}
          </div>
        )}
        {children}
      </div>
    </li>
  );
}

/** A value as its number and its unit: two of them compare only in the same one. */
function amount(value: string | undefined): { n: number; unit: string } | null {
  const m = /^\s*(\d[\d.,]*)\s*(\D*)$/.exec(value ?? '');
  const n = m ? Number(m[1].replace(/,(?=\d{3}\b)/g, '').replace(',', '.')) : NaN;
  return Number.isNaN(n) ? null : { n, unit: m![2].trim() };
}

function percent(value: string | undefined): number | null {
  const a = amount(value);
  return a?.unit === '%' && a.n <= 100 ? a.n : null;
}

/** Which way a number went, where that can be told. */
function numberSign({ now, was }: QuickNumber): ReactNode {
  const [a, b] = [amount(now), amount(was)];
  const Sign = !a || !b || a.unit !== b.unit || a.n === b.n ? IconChartBar : a.n > b.n ? IconTrendingUp : IconTrendingDown;
  return <Sign {...SIGN} aria-hidden />;
}

/** A share of a hundred as a bar: what it was, and the part it moved by. */
function Meter({ number }: { number: QuickNumber }) {
  const now = percent(number.now);
  if (now === null) return null;
  const was = percent(number.was) ?? now;
  const low = Math.min(now, was);
  return (
    <span className={styles.meter} aria-hidden>
      {low > 0 && <span style={{ flexGrow: low }} />}
      {now !== was && <span data-moved={now > was ? 'up' : 'down'} style={{ flexGrow: Math.abs(now - was) }} />}
      {Math.max(now, was) < 100 && <span data-rest style={{ flexGrow: 100 - Math.max(now, was) }} />}
    </span>
  );
}

/** Values as wide as the longest of them, so that the bars after them start in one line. */
const columns = (numbers: QuickNumber[]) =>
  ({
    '--now': Math.max(...numbers.map((n) => n.now.length)),
    '--was': Math.max(...numbers.map((n) => (n.was ? n.was.length + 4 : 0))),
  }) as CSSProperties;

function CopyButton({ text, children, label }: { text: string; children?: ReactNode; label: string }) {
  const { copied, copy } = useClipboard({ timeout: 1500 });
  return (
    <UnstyledButton className={styles.copy} aria-label={copied ? 'Copied' : label} onClick={() => copy(text)}>
      {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
      {children && (copied ? 'Copied' : children)}
    </UnstyledButton>
  );
}

/**
 * A reply's or a plan's short version: the answer as a title with a sentence or two below
 * it, then the few things it comes down to, always one after the other. Nothing in it but
 * the copy buttons and the switch to the full text is pressed: options are answered in
 * words, or by a suggested reply.
 */
export const QuickAnswer = memo(function QuickAnswer({
  quick,
  copyText,
  plan,
  only,
  fullLabel,
  open,
  onToggle,
}: {
  quick: QuickReply;
  /** The words `quick.copy` is the title of, out of the full reply (`copyBlock`). */
  copyText?: string | null;
  /** A plan's: all of it, or its key facts inside a card that is there already. */
  plan?: 'whole' | 'brief';
  /** Just its title and sentence, its list, or the switch alone, where the rest is on screen already. */
  only?: 'head' | 'list' | 'switch';
  /** The switch to the full text; absent, it has none. */
  fullLabel?: string;
  open?: boolean;
  onToggle?: () => void;
}) {
  const { list: names = [], options = [], steps = [], numbers = [], facts: all = [] } = quick;
  const facts = plan === 'whole' ? all : plan ? keyFacts(quick) : all.slice(0, QUICK_ITEMS_MAX);
  // What is left out. Not of a plan, which has its own place for the rest.
  const more = plan || only ? 0 : (quick.more ?? 0) + all.length - facts.length;
  // The start of a longer list counts, unless its facts have signs that say more.
  const counted = more > 0 && !names.length && !facts.some((fact) => fact.state);
  const words = quick.copy ? copyText : null;
  const listed = options.length + steps.length + numbers.length + facts.length > 0 || !!words || !!quick.ask;
  return (
    <div className={`${composer.palette} ${styles.root}`} data-plan={plan} data-only={only} data-testid="quick-answer">
      {(!only || only === 'head') && (
        <div>
          {plan === 'brief' && <div className={styles.ready}>Plan ready</div>}
          <div className={styles.title}>
            {quick.wait && <IconClock className={styles.wait} size={14} role="img" aria-label="Still going" />}
            <span>{quick.title}</span>
          </div>
          {quick.text && <p className={styles.text}>{quick.text}</p>}
        </div>
      )}
      {names.length > 0 && (!only || only === 'list') && (
        <ul className={styles.names} role="list" data-testid="quick-names">
          {names.map((name, i) => (
            <li key={i}>{name}</li>
          ))}
        </ul>
      )}
      {listed && (!only || only === 'list') && (
        <ul className={styles.list} data-steps={steps.length > 0 || undefined} role="list">
          {options.map((option, i) => (
            <Item
              key={`o${i}`}
              mark={i + 1}
              tone={option.pick && 'pick'}
              name={option.title}
              beside={option.pick && <span className={`${styles.note} ${styles.pick}`}>My pick</span>}
            >
              {option.text && <p className={styles.detail}>{option.text}</p>}
            </Item>
          ))}
          {steps.map((step, i) => (
            <Item key={`s${i}`} mark={i + 1}>
              <div className={styles.step}>
                <span>{step.do}</span>
                {step.run && (
                  <span className={styles.run}>
                    <code>{step.run}</code>
                    <CopyButton text={step.run} label="Copy the command" />
                  </span>
                )}
                {step.sub && <span className={styles.note}>{step.sub}</span>}
              </div>
            </Item>
          ))}
          {numbers.map((number, i) => (
            <Item key={`n${i}`} mark={numberSign(number)} name={number.title}>
              <div className={styles.figure} style={columns(numbers)}>
                <span className={styles.now}>{number.now}</span>
                {number.was && <span className={styles.was}>was {number.was}</span>}
                <Meter number={number} />
              </div>
            </Item>
          ))}
          {facts.map((fact, i) => (
            <Item
              key={`f${i}`}
              mark={counted ? i + 1 : <StateSign fact={fact} />}
              tone={(fact.state === 'you' || fact.state === 'risk') && 'needs'}
              name={fact.title}
            >
              <p className={styles.detail}>{fact.text}</p>
            </Item>
          ))}
          {words && (
            <Item
              mark={<IconQuote {...SIGN} aria-hidden />}
              name={quick.copy}
              beside={
                <CopyButton text={words} label={`Copy: ${quick.copy}`}>
                  Copy
                </CopyButton>
              }
            >
              <div className={styles.words}>
                {words.split(/\n{2,}/).map((part, i) => (
                  <p key={i}>{part}</p>
                ))}
              </div>
            </Item>
          )}
          {quick.ask && (
            <Item mark={<IconQuestionMark {...SIGN} aria-hidden />} tone="needs" name="Question">
              <p className={styles.detail} data-lit>
                {quick.ask}
              </p>
            </Item>
          )}
        </ul>
      )}
      {fullLabel && (
        <UnstyledButton className={styles.full} aria-expanded={!!open} onClick={onToggle}>
          {more && !open ? `${more} more` : fullLabel}
          <IconChevronDown size={12} />
        </UnstyledButton>
      )}
    </div>
  );
});
