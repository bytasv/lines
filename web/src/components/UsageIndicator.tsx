import { disconnectedProviders } from '../lib/disconnectedProviders';
import { forwardRef, useState, type ComponentPropsWithoutRef, type CSSProperties } from 'react';
import { AntigravitySetup } from './AntigravitySetup';
import { IconGauge } from '@tabler/icons-react';
import { ActionIcon, Button, Modal, Box, Drawer, HoverCard, Menu, UnstyledButton } from '@mantine/core';
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconDots,
  IconExternalLink,
} from '@tabler/icons-react';
import {
  capabilitiesFor,
  dayKey,
  foldDays,
  hasEstimatedSpend,
  mergeSpend,
  periodBounds,
  periodLabel,
  providerForModel,
  shiftPeriod,
  sortedSpend,
} from '@lines/shared';
import type {
  ClientMessage,
  Granularity,
  ModelOption,
  ModelProvider,
  ModelSpend,
  ResetCreditOutcome,
  UsageCredits,
  UsageSnapshot,
  UsageWindow,
} from '@lines/shared';
import { useStore } from '../store';
import { consumeOpenaiResetCredit, send } from '../ws';
import {
  formatAgo,
  formatMinorCurrency,
  formatSpendUsd,
  formatTimeLeft,
  formatTokens,
  modelName,
} from '../lib/format';
import { useClaudeLoginNeeded, useIsGuest } from '../lib/can';
import { claudeConnection, type ClaudeConnection } from '../lib/recoveryStatus';
import {
  barWindows,
  bindingWindows,
  openaiDisplay,
  overButAllowed,
  percentTone,
  windowElapsed,
  windowTone,
  type UsageTone,
} from '../lib/usageWindows';
import composer from './Composer.module.css';
import phone from './Phone.module.css';
import { ProviderMark } from './ProviderMark';
import styles from './UsageIndicator.module.css';

/** Anthropic names its windows with stable keys, so the label is a lookup. OpenAI
 *  reports only primary/secondary plus a duration, so its labels ride on the
 *  window itself (see UsageWindow.label). */
const WINDOW_LABELS: Record<string, string> = {
  five_hour: '5-hour limit',
  seven_day: 'Weekly (all models)',
  seven_day_sonnet: 'Weekly (Sonnet)',
  seven_day_opus: 'Weekly (Opus)',
};

function windowLabel(w: UsageWindow): string {
  return w.label ?? WINDOW_LABELS[w.id] ?? w.id.replace(/_/g, ' ');
}

/** The windows every plan has, in the few letters a row leaves them. */
const SHORT_WINDOW: Record<string, string> = {
  '5-hour limit': '5 hours',
  'Weekly (all models)': 'Week',
  'Weekly limit': 'Week',
  'Weekly (Sonnet)': 'Sonnet',
  'Weekly (Opus)': 'Opus',
};

function shortWindowLabel(w: UsageWindow): string {
  const label = windowLabel(w);
  return SHORT_WINDOW[label] ?? label;
}

/** "2h 14m" until an ISO timestamp; null when unknown or already past. */
function timeUntil(iso: string | null): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  return Number.isFinite(ms) && ms > 0 ? formatTimeLeft(ms) : null;
}

/** What happens now that the limit is reached: credits take over, or the earliest
 *  reset among the windows that are full. */
function limitReachedDetail(usage: UsageSnapshot): string | null {
  const full = usage.windows
    .filter((w) => w.utilization >= 100 && w.resetsAt)
    .sort((a, b) => new Date(a.resetsAt!).getTime() - new Date(b.resetsAt!).getTime());
  const left = timeUntil(full[0]?.resetsAt ?? null);
  if (usage.credits?.exhausted) return left ? `Credits used up · resets in ${left}` : 'Credits used up';
  return left ? `Resets in ${left}` : null;
}

const TICKS = 25;

/** One limit: its name, a tick meter, the percent used, the time left, and a note under it. */
function LimitRow({
  name,
  title,
  percent,
  tone,
  left,
  dim,
  note,
}: {
  name: string;
  /** The full name, where `name` is a short one. */
  title?: string;
  percent: number;
  tone: UsageTone | null;
  left?: string | null;
  dim?: boolean;
  note?: string | null;
}) {
  const on = percent > 0 ? Math.max(1, Math.round((Math.min(100, percent) / 100) * TICKS)) : 0;
  return (
    <div>
      <div className={styles.limit} data-tone={tone ?? undefined} data-dim={dim || undefined}>
        <span className={styles.limitName} title={title}>
          {name}
        </span>
        <span className={styles.ticks} aria-hidden>
          <span style={{ '--on': on } as CSSProperties} />
        </span>
        <span className={styles.used}>{Math.round(percent)}%</span>
        <span className={styles.left}>{left && `${left} left`}</span>
      </div>
      {note && <div className={styles.muted}>{note}</div>}
    </div>
  );
}

function WindowRow({ window: w, provider, usage }: { window: UsageWindow; provider: ModelProvider; usage: UsageSnapshot }) {
  // The reading predates the window's reset: dim it until a fresh poll lands.
  const elapsed = windowElapsed(w);
  const note = elapsed
    ? 'Window reset — waiting for a fresh reading'
    : w.soft
      ? 'Weekly usage applies'
      : overButAllowed(w, provider, usage) && usage.credits?.enabled && !usage.credits.exhausted
        ? 'Over the limit — continuing on credits'
        : w.resetsAt === null
          ? 'Reset time not reported'
          : null;
  return (
    <LimitRow
      name={shortWindowLabel(w)}
      title={windowLabel(w)}
      percent={w.utilization}
      tone={windowTone(w, provider, usage)}
      left={timeUntil(w.resetsAt)}
      dim={w.soft || elapsed}
      note={note}
    />
  );
}

/**
 * Pay-as-you-go headroom past the windows. One component for both providers:
 * Claude's extra usage carries a monthly cap in minor units, OpenAI's credits a
 * balance — whichever fields are present decide what renders.
 */
function CreditsRow({ provider, credits }: { provider: ModelProvider; credits: UsageCredits }) {
  const name = provider === 'anthropic' ? 'Extra usage' : 'Credits';
  if (credits.enabled && !credits.unlimited && credits.limitMinor !== undefined) {
    const used = credits.usedMinor ?? 0;
    const percent = credits.utilization ?? (credits.limitMinor > 0 ? (used / credits.limitMinor) * 100 : 0);
    const spent = `${formatMinorCurrency(used, credits.currency)} of ${formatMinorCurrency(credits.limitMinor, credits.currency)}`;
    return (
      <LimitRow
        name={provider === 'anthropic' ? 'Extra' : name}
        title={name}
        percent={percent}
        tone={percentTone(percent)}
        note={`${name}: ${spent} this month`}
      />
    );
  }
  // A workspace's credits can arrive with no balance at all; say what is known
  // rather than print a bare heading.
  const state = !credits.enabled
    ? 'Off'
    : credits.unlimited
      ? 'Unlimited'
      : credits.exhausted
        ? 'Used up'
        : credits.balance !== undefined
          ? `${credits.balance.toLocaleString()} remaining`
          : 'Available';
  const estimates =
    credits.enabled &&
    !credits.unlimited &&
    (credits.approxLocalMessages !== undefined || credits.approxCloudMessages !== undefined);
  return (
    <div>
      <div className={styles.row}>
        <span className={styles.limitName}>{name}</span>
        <span className={state === 'Used up' ? styles.reached : styles.muted}>{state}</span>
      </div>
      {estimates && (
        <div className={styles.muted}>
          ≈ {credits.approxLocalMessages ?? 0} local / {credits.approxCloudMessages ?? 0} cloud messages
        </div>
      )}
    </div>
  );
}

const RESET_RESULT_COPY: Record<ResetCreditOutcome, string> = {
  reset: 'Limit reset.',
  nothingToReset: "Nothing to reset — you're under the limit. No credit was used.",
  noCredit: 'No reset credit is available on this account.',
  alreadyRedeemed: 'That reset credit was already redeemed.',
  error: 'The reset failed.',
};

/**
 * "N limit resets available", and the button that spends one.
 *
 * The confirmation is inline rather than a modal on purpose: a portaled modal
 * renders outside the hover card, which dismisses the card (see the Menu's
 * `withinPortal={false}` note). The result is shown in place for the same reason.
 */
function ResetCreditsRow({
  available,
  applicable,
  limitReached,
}: {
  available: number;
  /** Spendable now; undefined from a backend that does not say, which falls back to `available`. */
  applicable: number | undefined;
  limitReached: boolean;
}) {
  const usable = applicable ?? available;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const consume = async () => {
    setConfirming(false);
    setBusy(true);
    setResult(null);
    try {
      const { outcome, message } = await consumeOpenaiResetCredit();
      const text = outcome === 'error' && message ? message : RESET_RESULT_COPY[outcome];
      setResult({ ok: outcome === 'reset' || outcome === 'nothingToReset', text });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.block}>
      <div className={styles.row}>
        <span className={styles.limitName}>
          {available} limit reset{available === 1 ? '' : 's'}{' '}
          {usable > 0 ? 'available' : 'saved — usable once you hit a limit'}
        </span>
        {!confirming && usable > 0 && (
          <UnstyledButton
            className={limitReached ? composer.primaryButton : composer.ghostButton}
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            {busy ? 'Resetting…' : 'Reset limit'}
          </UnstyledButton>
        )}
      </div>
      {confirming && (
        <>
          <span>Use 1 of {usable} reset credits to reset your Codex usage limit now? This can't be undone.</span>
          <div className={styles.confirm}>
            <UnstyledButton className={composer.ghostButton} onClick={() => setConfirming(false)}>
              Cancel
            </UnstyledButton>
            <UnstyledButton className={composer.primaryButton} onClick={() => void consume()}>
              Use a reset
            </UnstyledButton>
          </div>
        </>
      )}
      {result && (
        <span role="status" className={result.ok ? styles.muted : styles.error}>
          {result.text}
        </span>
      )}
    </div>
  );
}

/**
 * Which period the spend table is showing. `anchor` is any day key inside it —
 * the bounds are derived, so paging is one date shift rather than a range.
 *
 * Ephemeral UI state, deliberately not in zustand: it is lifted only as far as
 * `UsageIndicator` so it outlives the card closing, and nothing
 * outside the card has any business reading it.
 */
interface Period {
  g: Granularity;
  anchor: string;
}

const GRANULARITIES: { value: Granularity; label: string }[] = [
  // All first and default: it is the only figure that spans machines, and it is
  // the number this card already showed — upgrading must not silently change
  // what the user is reading.
  { value: 'all', label: 'All time' },
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

function totalOf(rows: [string, ModelSpend][]): ModelSpend {
  return rows.reduce(
    (acc, [, spend]) => ({
      costUsd: acc.costUsd + spend.costUsd,
      tokens: acc.tokens + spend.tokens,
      turns: acc.turns + spend.turns,
    }),
    { costUsd: 0, tokens: 0, turns: 0 },
  );
}

/** Rows by model name, dearest first: a dated snapshot and its plain id are one model. */
function byName(rows: [string, ModelSpend][], models: ModelOption[]): [string, ModelSpend][] {
  return sortedSpend(mergeSpend(rows.map(([id, spend]) => ({ [modelName(id, models)]: spend }))));
}

/** The provider reports no cost, so its figures are computed from a price table
 *  rather than billed — see shared/estimateSpend.ts. */
const isEstimated = (provider: ModelProvider) => !capabilitiesFor(provider).cost;

/**
 * Dollars and tokens. The cost is left out when there is none rather than printed as
 * `$0.00`: a turn can report tokens and no USD at all (an unpriced model, or a row
 * recorded before estimates existed), so a zero would read as "free" instead of
 * "we are not told".
 */
function SpendFigures({ spend, estimated }: { spend: ModelSpend; estimated: boolean }) {
  return (
    <>
      <span className={styles.usd}>{spend.costUsd > 0 && formatSpendUsd(spend.costUsd, estimated)}</span>
      <span className={styles.tokens}>{formatTokens(spend.tokens)}</span>
    </>
  );
}

/** A total that unfolds into its models. */
function SpendTotal({
  name,
  rows,
  estimated,
  models,
}: {
  name: string;
  /** Keyed by model id. */
  rows: [string, ModelSpend][];
  estimated: boolean;
  models: ModelOption[];
}) {
  const [unfolded, setUnfolded] = useState(false);
  const total = totalOf(rows);
  return (
    <>
      <UnstyledButton className={styles.total} aria-expanded={unfolded} onClick={() => setUnfolded((v) => !v)}>
        <IconChevronRight size={12} className={styles.fold} />
        <span className={styles.totalName}>{name}</span>
        <SpendFigures spend={total} estimated={estimated} />
      </UnstyledButton>
      {unfolded && (
        <div className={styles.models}>
          {byName(rows, models).map(([model, spend]) => (
            <div key={model} className={styles.model}>
              <span className={styles.modelName} title={model}>
                {model}
              </span>
              <span className={styles.share} aria-hidden>
                {total.costUsd > 0 && <span style={{ width: `${(spend.costUsd / total.costUsd) * 100}%` }} />}
              </span>
              <SpendFigures
                spend={spend}
                // Per row: a workflow session can cross providers.
                estimated={rows.some(([id]) => modelName(id, models) === model && isEstimated(providerForModel(id)))}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

const MENU = { dropdown: composer.menu, item: composer.menuItem };

/** Period picker and pager, one total per plan, then the open session's. */
function SpendBlock({
  plans,
  period,
  onPeriod,
  tzNote,
  models,
}: Pick<UsageCardProps, 'plans' | 'period' | 'onPeriod' | 'tzNote' | 'models'>) {
  const { g, anchor } = period;
  const spent = plans
    .map((plan) => ({ plan, rows: g === 'all' ? plan.allTimeRows : plan.periodRows }))
    .filter(({ rows }) => rows.length > 0);
  const sessionRows = plans.flatMap((plan) => plan.sessionRows);
  // A single-model session adds nothing over the sidebar's own total.
  const showSession = sessionRows.length > 1;
  const sessionEstimated = hasEstimatedSpend(Object.fromEntries(sessionRows));
  // Nothing to page forward into: this period already contains today.
  const atLatest = periodBounds(anchor, g).to >= dayKey(Date.now());

  return (
    <div className={styles.spend}>
      <div className={styles.row}>
        <span className={styles.label}>Spend</span>
        {/* `withinPortal={false}` is load-bearing, not a preference: a portaled
            dropdown renders outside the hover card, so moving the pointer onto it
            counts as leaving the card and dismisses both. Kept inside, the menu
            is part of what the card considers itself. */}
        <Menu position="bottom-end" offset={4} width={110} withinPortal={false} classNames={MENU}>
          <Menu.Target>
            <UnstyledButton className={styles.pick} aria-label="Change period">
              {GRANULARITIES.find((s) => s.value === g)?.label}
              <IconChevronDown size={12} />
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            {GRANULARITIES.map((segment) => (
              <Menu.Item
                key={segment.value}
                data-selected={segment.value === g || undefined}
                // Re-anchored on today, so switching granularity never lands the
                // user in a period they did not navigate to.
                onClick={() => onPeriod({ g: segment.value, anchor: dayKey(Date.now()) })}
              >
                <span className={composer.menuItemLabel}>{segment.label}</span>
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </div>
      {g !== 'all' && (
        <div className={styles.row}>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="gray"
            aria-label="Previous period"
            onClick={() => onPeriod({ g, anchor: shiftPeriod(anchor, g, -1) })}
          >
            <IconChevronLeft size={14} />
          </ActionIcon>
          <span>{periodLabel(anchor, g)}</span>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="gray"
            aria-label="Next period"
            disabled={atLatest}
            onClick={() => onPeriod({ g, anchor: shiftPeriod(anchor, g, 1) })}
          >
            <IconChevronRight size={14} />
          </ActionIcon>
        </div>
      )}
      {spent.map(({ plan, rows }) => (
        <SpendTotal
          key={plan.provider}
          name={PLAN_NAMES[plan.provider]}
          rows={rows}
          estimated={isEstimated(plan.provider)}
          models={models}
        />
      ))}
      {spent.length === 0 && <span className={styles.muted}>No spend in this period.</span>}
      {g !== 'all' && (
        <span className={styles.faint}>This machine only{tzNote ? ` · days counted in ${tzNote}` : ''}</span>
      )}
      {showSession && (
        <SpendTotal name="This session" rows={sessionRows} estimated={sessionEstimated} models={models} />
      )}
      {/* Said once, here, for every `~` in the card: the tilde alone marks a figure
          as computed but cannot say what it is computed against. */}
      {(spent.some(({ plan }) => isEstimated(plan.provider)) || (showSession && sessionEstimated)) && (
        <span className={styles.faint}>~ estimated at API list prices, not what you were billed</span>
      )}
    </div>
  );
}

const PLAN_NAMES: Record<ModelProvider, string> = { antigravity: 'Antigravity', anthropic: 'Claude', openai: 'ChatGPT' };

interface Plan {
  notice?: string;
  provider: ModelProvider;
  /** Null while the provider is connected but no reading has arrived (or the last
   *  one was dropped) — the plan still renders, empty, rather than vanishing. */
  usage: UsageSnapshot | null;
  /** Heads the plan's "⋯" menu; absent leaves the menu out. */
  accountLabel?: string;
  /** The provider's own usage page. */
  manageUrl: string;
  /** Sent by the menu's Disconnect. */
  signOut?: ClientMessage;
  /** What is going on with the provider's connection; absent while all is well. */
  status?: ClaudeConnection;
  /** This provider's reset credits can be redeemed from the card (OpenAI only). */
  canResetLimit?: boolean;
  /** All-time rollup for this provider's models only. Derived from the synced
   *  sessions, so it spans machines. */
  allTimeRows: [string, ModelSpend][];
  /** The same, folded out of this machine's day ledger for the selected period. */
  periodRows: [string, ModelSpend][];
  sessionRows: [string, ModelSpend][];
}

interface UsageCardProps {
  connections?: React.ReactNode;
  plans: Plan[];
  /** "Plan usage", or whose plan it is for a machine guest. */
  heading: string;
  period: Period;
  onPeriod: (next: Period) => void;
  /** The bridge's timezone when it disagrees with this browser's; null when it
   *  matches or is unknown. Day keys are frozen at write time, so a mismatch is
   *  reported rather than re-bucketed. */
  tzNote: string | null;
  models: ModelOption[];
}

/** The connection's state, and what the user can do about it. */
function ConnectionStatus({ status }: { status: ClaudeConnection }) {
  const openLoginModal = useStore((s) => s.openLoginModal);
  return (
    <div className={styles.row} role="status">
      <div>
        <div>{status.text}</div>
        <div className={styles.muted}>{status.hint}</div>
      </div>
      {status.state === 'signed-out' && (
        <UnstyledButton className={composer.primaryButton} onClick={openLoginModal}>
          Sign in
        </UnstyledButton>
      )}
    </div>
  );
}

/** One plan: whose it is, its account menu, and a line per limit. */
function PlanBlock({ plan }: { plan: Plan }) {
  const { provider, usage, status, accountLabel } = plan;
  const reachedDetail = usage?.limitReached ? limitReachedDetail(usage) : null;
  return (
    <div className={styles.block}>
      <div className={styles.row}>
        <span className={styles.group}>
          <ProviderMark provider={provider} size={14} />
          <span className={styles.name}>{PLAN_NAMES[provider]}</span>
          {usage?.plan && <span className={styles.muted}>{usage.plan}</span>}
        </span>
        <span className={styles.group}>
          {usage?.limitReached && <span className={styles.reached}>Limit reached</span>}
          {plan.notice && <span className={styles.muted}>{plan.notice}</span>}
          {accountLabel && (
            // Inside the card, as the period menu is (see SpendBlock).
            <Menu position="bottom-end" offset={4} width={190} withinPortal={false} classNames={MENU}>
              <Menu.Target>
                <UnstyledButton className={styles.more} aria-label={`${PLAN_NAMES[provider]} account`}>
                  <IconDots size={16} />
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label className={styles.email} title={accountLabel}>
                  {accountLabel}
                </Menu.Label>
                <Menu.Item
                  component="a"
                  href={plan.manageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  rightSection={<IconExternalLink size={12} />}
                >
                  <span className={composer.menuItemLabel}>Manage usage</span>
                </Menu.Item>
                {plan.signOut && <Menu.Item onClick={() => send(plan.signOut!)}>
                  <span className={composer.menuItemLabel}>Disconnect</span>
                </Menu.Item>}
              </Menu.Dropdown>
            </Menu>
          )}
        </span>
      </div>
      {reachedDetail && <div className={styles.muted}>{reachedDetail}</div>}
      {status && <ConnectionStatus status={status} />}
      {/* One generic line, not per-cause copy: the client cannot tell "first fetch
          pending" from "token rejected". The menu above stays — Disconnect and
          reconnect is the fix for a stale token. */}
      {!usage && status?.state !== 'signed-out' && (
        <div className={styles.muted}>Usage not available yet. Lines checks every 5 minutes.</div>
      )}
      {usage?.windows.map((w) => <WindowRow key={w.id} window={w} provider={provider} usage={usage} />)}
      {/* A machine guest never sees this or the credit notes above: `guestUsage`
          strips `credits` on the bridge. */}
      {usage?.credits && <CreditsRow provider={provider} credits={usage.credits} />}
      {plan.canResetLimit && usage?.resetCreditsAvailable ? (
        <ResetCreditsRow
          available={usage.resetCreditsAvailable}
          applicable={usage.resetCreditsApplicable}
          limitReached={Boolean(usage.limitReached)}
        />
      ) : null}
    </div>
  );
}

/** Every plan's limits, then what was spent. A phone's sheet has the heading as its title. */
function UsageCard({ plans, heading, hideHeading, connections, ...spend }: UsageCardProps & { hideHeading?: boolean }) {
  // The older reading of the two: the card is only as fresh as that one.
  const readings = plans.flatMap((plan) => (plan.usage ? [plan.usage.fetchedAt] : []));
  const ago = readings.length > 0 ? formatAgo(Math.min(...readings)) : null;
  // A deleted session leaves the rollup but not the ledger, so either side alone
  // is reason enough to show the section.
  const hasSpend = plans.some((plan) => plan.allTimeRows.length > 0 || plan.periodRows.length > 0);
  return (
    <div className={`${composer.palette} ${styles.card}`}>
      <div className={styles.limits}>
        {(!hideHeading || ago) && (
          <div className={styles.row}>
            {!hideHeading && <span className={styles.label}>{heading}</span>}
            {ago && <span className={styles.faint}>Updated {ago === 'now' ? 'just now' : `${ago} ago`}</span>}
          </div>
        )}
        {plans.map((plan) => (
          <PlanBlock key={plan.provider} plan={plan} />
        ))}
        {connections}
      </div>
      {hasSpend && <SpendBlock plans={plans} {...spend} />}
    </div>
  );
}

/**
 * The one button for every plan: a mark over a bar each, the 5-hour limit in front of a
 * fainter week. Grey until it is hovered, focused or its card is open; a limit running
 * out keeps its colour at rest. A week less used than the 5-hour limit is hidden behind it.
 * Forwards its ref and props so it can be a HoverCard's target.
 */
const UsageTrigger = forwardRef<
  HTMLButtonElement,
  { plans: Plan[]; placement: 'rail' | 'header' } & ComponentPropsWithoutRef<'button'>
>(function UsageTrigger({ plans, placement, className, ...button }, ref) {
  const shown = plans.map(({ provider, usage }) => ({ provider, bars: barWindows(usage, provider) }));
  const says = shown.map(({ provider, bars }) => {
    if (!bars) return `${PLAN_NAMES[provider]}, no data yet`;
    const limits = bars
      .filter((bar) => bar.current)
      .map(({ window: w }) => `${shortWindowLabel(w)} ${Math.round(w.utilization)}%`);
    const reached = bars.some((bar) => bar.tone === 'red') ? ', limit reached' : '';
    return `${PLAN_NAMES[provider]} ${limits.join(', ')}${reached}`;
  });
  return (
    <UnstyledButton
      {...button}
      ref={ref}
      className={`${styles.trigger} ${className ?? ''}`}
      data-placement={placement}
      aria-label={`Plan usage: ${says.join('; ') || 'Connect providers'}`}
    >
      {!shown.length && <IconGauge size={16} />}
      {shown.map(({ provider, bars }) => (
        // No reading: a dimmed mark over an empty bar, never a `0`, which would
        // read as "0% used".
        <span key={provider} className={styles.plan} data-empty={!bars || undefined}>
          <ProviderMark provider={provider} size={16} />
          <span className={styles.bar}>
            {bars?.map(
              ({ window: w, tone, current }, i) =>
                current && (
                  <span
                    key={w.id}
                    data-tone={tone ?? undefined}
                    data-week={i > 0 || undefined}
                    style={{ width: `${Math.min(100, w.utilization)}%` }}
                  />
                ),
            )}
          </span>
        </span>
      ))}
    </UnstyledButton>
  );
});

/** Spend keyed by model, narrowed to one provider's models. A generation (`wiro:…`) is on no plan: Assets says what those cost. */
function rowsFor(spend: Record<string, ModelSpend>, provider: ModelProvider): [string, ModelSpend][] {
  return sortedSpend(spend).filter(([id]) => !id.startsWith('wiro:') && providerForModel(id) === provider);
}

/**
 * Plan usage: one trigger for every connected provider, and one card behind it.
 *
 * Each plan renders only what its provider actually reports. One with no reading
 * yet (first fetch pending, failed, or a rejected token) shows an empty bar and
 * says so in the card, rather than vanishing. A logged-out provider still gets no
 * place: this is not a "connect OpenAI" affordance — Settings → Account owns that.
 * The one exception is Claude while a session here is stopped by the sign-out: the
 * plan stays, empty, to say so and offer the sign-in.
 *
 * A machine guest sees the host's plan windows read only — their turns spend
 * them — with no spend, credits, account or Disconnect. They are never told the
 * host's login, so a provider with no reading is left out rather than shown empty.
 */
export function UsageIndicator({
  placement = 'rail',
}: {
  /**
   * `rail` (the default, as a desktop shows usage nowhere else): the machine
   * rail, the plans one above the other, the card opening beside the rail.
   * `header`: the documentation's header, the plans side by side, the card below.
   * `cards`: under a phone's machines, a card each, details in a sheet.
   */
  placement?: 'header' | 'rail' | 'cards';
} = {}) {
  const usage = useStore((s) => s.usage);
  const openaiUsage = useStore((s) => s.openaiUsage);
  const auth = useStore((s) => s.auth);
  const openaiAuth = useStore((s) => s.openaiAuth);
  const sessions = useStore((s) => s.sessions);
  const models = useStore((s) => s.models);
  const selectedSessionId = useStore((s) => s.selectedSessionId);
  const spendHistory = useStore((s) => s.spendHistory);
  // Lifted, so the period survives the card closing. Above the early return on
  // purpose: a hook placed after it would break hook order.
  const [period, setPeriod] = useState<Period>({ g: 'all', anchor: dayKey(Date.now()) });
  const isGuest = useIsGuest();
  const loginNeeded = useClaudeLoginNeeded();
  const sessionMachine = useStore((s) => s.sessionMachine);
  const primaryDeviceId = useStore((s) => s.primaryDeviceId);
  const hostName = useStore((s) => s.access?.ownerProfile?.name);

  // Login alone decides whether a plan shows, independent of usage-message timing (no login
  // also covers API-key users). A missing or windowless snapshot renders empty.
  const claudeData = usage && usage.windows.length > 0 ? usage : null;
  const openaiData = openaiUsage && openaiUsage.windows.length > 0 ? openaiUsage : null;
  const connection = claudeConnection({ sessions, sessionMachine, primaryDeviceId, isGuest, loginNeeded });
  const signedOut = connection?.state === 'signed-out';
  const showClaude = isGuest ? claudeData !== null : Boolean(auth?.loggedIn) || !!connection;
  const showOpenai = isGuest ? openaiData !== null : Boolean(openaiAuth?.loggedIn);
  const agy = useStore(s => s.agyQuota);
  const status = useStore(s => s.antigravity);
  const [setup, setSetup] = useState<{ machine: string | null } | null>(null);
  const [details, setDetails] = useState(false);
  const showAgy = !isGuest && status?.reason === '';
  const missing = isGuest ? [] : disconnectedProviders(auth, openaiAuth, status, !!connection);
  if (!showClaude && !showOpenai && !showAgy && !missing.length) return null;

  // Rollup over the sessions the store already holds — deleting a session drops
  // its spend, and a session that hasn't had a turn since `costByModel` existed
  // contributes nothing.
  const globalSpend = mergeSpend(Object.values(sessions).map((s) => s.costByModel));
  const selected = selectedSessionId ? sessions[selectedSessionId] : undefined;
  const sessionSpend = selected?.costByModel ?? {};

  // The period total comes from this machine's ledger instead, folded over the
  // day keys the selected period spans. `all` never reads it: the rollup above
  // is the only cross-machine figure and stays the default for that reason.
  const bounds = periodBounds(period.anchor, period.g);
  const periodSpend = foldDays(spendHistory?.days ?? {}, bounds.from, bounds.to);
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tzNote = spendHistory?.tz && spendHistory.tz !== browserTz ? spendHistory.tz : null;

  // A guest's plan: the windows alone. No account menu, no reset redeem, and
  // empty spend rows so neither the spend section nor the period picker renders.
  const guest = {
    accountLabel: undefined,
    canResetLimit: false,
    allTimeRows: [],
    periodRows: [],
    sessionRows: [],
  };
  const plans: Plan[] = [];
  if (showClaude) {
    plans.push({
      provider: 'anthropic',
      usage: claudeData,
      status: connection ?? undefined,
      accountLabel: signedOut ? undefined : (auth?.account?.email ?? 'Connected to Claude'),
      signOut: { type: 'authLogout' },
      manageUrl: 'https://claude.ai/settings/usage',
      allTimeRows: rowsFor(globalSpend, 'anthropic'),
      periodRows: rowsFor(periodSpend, 'anthropic'),
      sessionRows: rowsFor(sessionSpend, 'anthropic'),
      ...(isGuest ? guest : {}),
    });
  }
  if (showOpenai) {
    plans.push({
      provider: 'openai',
      ...openaiDisplay(openaiData),
      accountLabel: openaiAuth?.account?.email ?? 'Connected to OpenAI',
      signOut: { type: 'openaiLogout' },
      manageUrl: 'https://chatgpt.com/codex/settings/usage',
      canResetLimit: true,
      allTimeRows: rowsFor(globalSpend, 'openai'),
      periodRows: rowsFor(periodSpend, 'openai'),
      sessionRows: rowsFor(sessionSpend, 'openai'),
      ...(isGuest ? guest : {}),
    });
  }

  if (showAgy) plans.push({
    provider:'antigravity',usage:agy ?? null,accountLabel:'Antigravity',manageUrl:'https://antigravity.google/',
    allTimeRows:[],periodRows:[],sessionRows:[],
  });
  const heading = isGuest ? (hostName ? `${hostName}’s plan` : 'Host’s plan') : 'Plan usage';
  const connections = missing.map(provider => (
    <div key={provider} className={styles.row}>
      <span className={styles.group}>
        <ProviderMark provider={provider} size={14} />
        <span className={styles.name}>{PLAN_NAMES[provider]}</span>
      </span>
      <Button className={styles.compact} variant="default" size="compact-xs" onClick={() => {
        setDetails(false);
        if (provider === 'anthropic') useStore.getState().openLoginModal();
        else if (provider === 'openai') useStore.getState().openOpenaiLoginModal();
        else setSetup({ machine: primaryDeviceId });
      }}>{provider === 'antigravity' ? 'Set up' : 'Sign in'}</Button>
    </div>
  ));
  const dialog = setup && setup.machine === primaryDeviceId && !isGuest && status &&
    <AntigravitySetup status={status} onClose={() => {
      setSetup(null);
      if (showAgy && placement !== 'cards') setDetails(true);
    }} />;
  const card: UsageCardProps = { connections, plans, heading, period, onPeriod: setPeriod, tzNote, models };
  if (placement === 'cards') return <><UsageCards {...card} />{dialog}</>;

  const rail = placement === 'rail';
  return (
    <>
    <HoverCard
      width="min(360px, calc(100vw - 2rem))"
      position={rail ? 'right-end' : 'bottom-end'}
      offset={rail ? 22 : 10}
      openDelay={100}
      // Longer than the way in: the pointer crosses a gap to reach the card.
      closeDelay={200}
      classNames={{ dropdown: styles.popover }}
    >
      <HoverCard.Target>
        <UsageTrigger onClick={() => setDetails(true)} plans={plans} placement={placement} />
      </HoverCard.Target>
      <HoverCard.Dropdown>
        <UsageCard {...card} />
      </HoverCard.Dropdown>
    </HoverCard>
    <Modal opened={details} onClose={() => setDetails(false)} title={heading} size={360}>
      <UsageCard {...card} hideHeading />
    </Modal>
    {dialog}
    </>
  );
}

/**
 * A phone's plan usage: what is used up of each plan at a glance, and a tap for
 * the rest. The sheet follows the numbers while it is open, so it names a provider
 * rather than holding on to its card.
 */
function UsageCards(card: UsageCardProps) {
  const [opened, setOpened] = useState(false);
  const [provider, setProvider] = useState<ModelProvider | null>(null);
  const open = card.plans.find((plan) => plan.provider === provider);
  return (
    <>
      <div className={phone.label}>Plan usage</div>
      <div className={phone.usages}>
        {card.plans.map(({ provider: id, usage }) => (
          <UnstyledButton
            key={id}
            className={phone.usage}
            onClick={() => {
              setProvider(id);
              setOpened(true);
            }}
          >
            <span className={phone.usageName}>
              {PLAN_NAMES[id]} {usage?.plan}
            </span>
            {usage ? (
              bindingWindows(usage)
                .slice(0, 2)
                .map((w) => (
                  <span key={w.id} className={phone.usageWindow}>
                    <span>{shortWindowLabel(w)}</span>
                    <span>{Math.round(w.utilization)}%</span>
                    <span className={phone.usageTrack}>
                      <span
                        style={{ width: `${Math.min(100, w.utilization)}%` }}
                        data-tone={windowTone(w, id, usage) ?? undefined}
                      />
                    </span>
                  </span>
                ))
            ) : (
              <span className={phone.usageWindow}>Not available yet</span>
            )}
          </UnstyledButton>
        ))}
      </div>
      {card.connections}
      <Drawer
        opened={opened && !!open}
        onClose={() => setOpened(false)}
        position="bottom"
        size="auto"
        padding="md"
        title={card.heading}
        classNames={{ content: 'lines-mobile-sheet', inner: 'lines-mobile-sheet-inner' }}
      >
        <Box className={`lines-safe-bottom ${styles.sheet}`}>
          {open && <UsageCard {...card} plans={[open]} connections={null} hideHeading />}
        </Box>
      </Drawer>
    </>
  );
}
