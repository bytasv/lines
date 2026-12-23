import type { ReactNode, Ref } from 'react';
import { Avatar, Text } from '@mantine/core';
import { IconCheck, IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import type { Actor } from '@lines/shared';
import { splitRecommended } from '../lib/askDraft';
import { useIdentityResolver } from '../lib/identity';
import cs from './Composer.module.css';
import styles from './AskCard.module.css';

/**
 * The ask card family's parts: one card skin, header, option rows, keycaps and
 * footer for every place the agent asks something — questions, permissions,
 * plans and the Video Studio concept pick — live and in the decision log.
 */

export type AskMark = 'live' | 'done' | 'denied' | 'skipped' | 'expired' | 'permission' | 'plan' | 'none';

const MARK_GLYPH: Partial<Record<AskMark, string>> = { done: '✓', denied: '✕', skipped: '–', expired: '!' };

export function AskCard({
  children,
  phone,
  testId,
  className,
  onKeyDown,
  cardRef,
  label,
  focusable,
}: {
  children: ReactNode;
  phone?: boolean;
  testId?: string;
  className?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  cardRef?: Ref<HTMLDivElement>;
  label?: string;
  /** Takes focus on a click (not by Tab), so its own keys work once you are in it. */
  focusable?: boolean;
}) {
  return (
    <div
      ref={cardRef}
      tabIndex={focusable ? -1 : undefined}
      className={`${cs.palette} ${cs.card} ${styles.card}${className ? ` ${className}` : ''}`}
      data-phone={phone || undefined}
      data-testid={testId}
      onKeyDown={onKeyDown}
      role="group"
      aria-label={label}
    >
      {children}
    </div>
  );
}

export function AskHeader({
  mark,
  icon,
  title,
  titleId,
  wrap,
  dim,
  sub,
  aside,
  chevron,
  onToggle,
}: {
  mark: AskMark;
  /** Drawn in the mark's place. */
  icon?: ReactNode;
  title: ReactNode;
  titleId?: string;
  /** The title is content (a question), not a label: it wraps, never truncates. */
  wrap?: boolean;
  /** A muted title: an answered or not-yet-reached question. */
  dim?: boolean;
  /** After the title, lighter: "· Auto-install". */
  sub?: ReactNode;
  aside?: ReactNode;
  /** The card folds: ▸ closed, ▾ open. */
  chevron?: 'open' | 'closed';
  onToggle?: () => void;
}) {
  const corner = (
    <>
      {typeof aside === 'string' ? <span className={styles.aside}>{aside}</span> : aside}
      {chevron && (
        <span className={styles.chevron} style={aside ? undefined : { marginLeft: 'auto' }} aria-hidden>
          {chevron === 'open' ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
        </span>
      )}
    </>
  );
  return (
    <div
      className={styles.head}
      data-wrap={wrap || undefined}
      data-dim={dim || undefined}
      data-clickable={onToggle ? true : undefined}
      onClick={onToggle}
      {...(onToggle && {
        role: 'button',
        tabIndex: 0,
        'aria-expanded': chevron === 'open',
        onKeyDown: (e: React.KeyboardEvent) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggle();
          }
        },
      })}
    >
      {/* 'none': no mark at all, the title starts at the card's edge (a question:
          the indicators belong to its options and answers, not to it). */}
      {icon ??
        (mark === 'none' ? null : (
          <span className={styles.mark} data-mark={mark} aria-hidden>
            {MARK_GLYPH[mark] ?? ''}
          </span>
        ))}
      {/* Floated, so it comes first: only the title's first line makes room for it. */}
      {wrap && (aside || chevron) && <span className={styles.corner}>{corner}</span>}
      <span className={styles.title} id={titleId}>
        {title}
        {sub ? <span className={styles.titleSub}> · {sub}</span> : null}
      </span>
      {!wrap && corner}
    </div>
  );
}

export type IndicatorKind = 'radio' | 'checkbox' | 'glyph';

export function Indicator({
  kind,
  on,
  glyph,
  tone,
}: {
  kind: IndicatorKind;
  on?: boolean;
  glyph?: ReactNode;
  tone?: 'danger';
}) {
  const cls = kind === 'radio' ? styles.radio : kind === 'checkbox' ? styles.checkbox : '';
  return (
    <span className={`${styles.indicator} ${cls}`} data-on={on || undefined} data-tone={tone} aria-hidden>
      {kind === 'glyph' ? glyph : on ? <IconCheck size={10} stroke={3.5} /> : null}
    </span>
  );
}

export function Keycap({ children, small }: { children: ReactNode; small?: boolean }) {
  return (
    <kbd className={styles.keycap} data-small={small || undefined}>
      {children}
    </kbd>
  );
}

/** An option label with its "(Recommended)" aside split out into a tag. */
export function OptionLabel({ label }: { label: string }) {
  const { label: text, recommended } = splitRecommended(label);
  return (
    <>
      {text}
      {recommended && <span className={styles.rec}>Recommended</span>}
    </>
  );
}

export function AskRow({
  indicator,
  label,
  aside,
  description,
  keyLabel,
  picked,
  focused,
  readOnly,
  disabled,
  onClick,
  onFocus,
  onBlur,
  onKeyDown,
  tabIndex,
  role,
  ariaChecked,
  rowRef,
  testId,
  children,
}: {
  indicator: ReactNode;
  label?: ReactNode;
  /** On the label's line, at the right edge: who answered and when. */
  aside?: ReactNode;
  description?: ReactNode;
  /** The keycap on the right (1…n); none on a phone, in a log, or for a guest. */
  keyLabel?: ReactNode;
  picked?: boolean;
  focused?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
  tabIndex?: number;
  role?: string;
  ariaChecked?: boolean;
  rowRef?: Ref<HTMLButtonElement>;
  testId?: string;
  /** Replaces label and description (the own-answer input). */
  children?: ReactNode;
}) {
  const body = (
    <>
      {indicator}
      <span className={styles.rowBody}>
        {children ?? (
          <>
            {aside ? (
              <span className={styles.labelLine}>
                <span className={styles.label}>{label}</span>
                <span className={styles.by}>{aside}</span>
              </span>
            ) : (
              <span className={styles.label}>{label}</span>
            )}
            {description && <span className={styles.desc}>{description}</span>}
          </>
        )}
      </span>
      {keyLabel !== undefined && (
        <span className={styles.rowKey}>
          <Keycap>{keyLabel}</Keycap>
        </span>
      )}
    </>
  );
  const data = {
    'data-picked': picked || undefined,
    'data-focused': focused || undefined,
    'data-nokey': keyLabel === undefined || undefined,
    'data-testid': testId,
  };
  if (readOnly) {
    return (
      <div className={styles.row} data-readonly {...data}>
        {body}
      </div>
    );
  }
  return (
    <button
      ref={rowRef}
      type="button"
      className={styles.row}
      disabled={disabled}
      onClick={onClick}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      tabIndex={tabIndex}
      role={role}
      aria-checked={ariaChecked}
      {...data}
    >
      {body}
    </button>
  );
}

/**
 * An answered question's answer, where its options were: the picked options as
 * the same rows, checked, descriptions kept; a typed answer quoted, with the
 * own-answer row's ✎. Folding a question only drops the rows that were not picked.
 */
export function AnswerRows({
  picked,
  typed,
  none,
  multi,
  aside,
}: {
  picked: { label: string; description?: string }[];
  typed?: string;
  none?: string;
  /** A multiple-choice question: its picks keep the checkbox's square. */
  multi?: boolean;
  /** Across from the last answer: who answered and when. */
  aside?: ReactNode;
}) {
  return (
    <div className={styles.rows}>
      {picked.map((o, i) => (
        <AskRow
          key={o.label}
          readOnly
          picked
          indicator={<Indicator kind={multi ? 'checkbox' : 'radio'} on />}
          label={<OptionLabel label={o.label} />}
          aside={!typed && i === picked.length - 1 && aside}
          description={o.description}
        />
      ))}
      {typed && (
        // Typed, not picked: the own-answer row's ✎, as it was while answering.
        <AskRow
          readOnly
          picked
          indicator={<Indicator kind="glyph" glyph="✎" />}
          label={`“${typed}”`}
          aside={aside}
          description="Your own answer"
        />
      )}
      {picked.length === 0 && !typed && (
        <AskRow
          readOnly
          indicator={<Indicator kind="glyph" glyph="–" />}
          label={<span className={styles.noneText}>{none ?? 'No answer'}</span>}
          aside={aside}
        />
      )}
    </div>
  );
}

export function KeyHints({
  count,
  multi,
  own,
  back = true,
}: {
  count: number;
  multi?: boolean;
  own?: boolean;
  /** Esc goes back to an earlier question. */
  back?: boolean;
}) {
  const last = count + (own ? 1 : 0);
  return (
    <>
      <span className={styles.hint}>
        <Keycap>↑</Keycap>
        <Keycap>↓</Keycap>
        move
      </span>
      <span className={styles.hint}>
        <Keycap>↵</Keycap>
        {multi ? 'next' : 'choose'}
      </span>
      {last > 0 && (
        <span className={styles.hint}>
          <Keycap>1</Keycap>–<Keycap>{last}</Keycap>
          pick
        </span>
      )}
      {multi && (
        <span className={styles.hint}>
          <Keycap small>space</Keycap>
          toggle
        </span>
      )}
      {back && (
        <span className={styles.hint}>
          <Keycap small>esc</Keycap>
          back
        </span>
      )}
    </>
  );
}

export function AskFooter({ hints, children }: { hints?: ReactNode; children?: ReactNode }) {
  return (
    <div className={styles.footer}>
      {hints}
      {children && <span className={styles.actions}>{children}</span>}
    </div>
  );
}

/** "by you", "by voice" or "by <name>" with their avatar. */
export function ByWhom({ actor, voice, verb = 'answered' }: { actor?: Actor; voice?: boolean; verb?: string }) {
  const identify = useIdentityResolver();
  const who = actor ? identify(actor.userId, actor) : null;
  const by = verb ? `${verb} by` : 'by';
  if (voice) return <span className={styles.who}>{by} voice</span>;
  if (!who || who.self) return <span className={styles.who}>{by} you</span>;
  return (
    <span className={styles.who}>
      {by}
      <Avatar src={who.imageUrl ?? undefined} size={14} radius="xl" color={who.color} variant="filled">
        <Text size="7px" fw={700}>
          {who.initials}
        </Text>
      </Avatar>
      {who.name}
    </span>
  );
}

export { styles as askStyles };
