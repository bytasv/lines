import { type ReactNode, useEffect, useState } from 'react';
import { Drawer, Menu, Modal, Textarea, UnstyledButton } from '@mantine/core';
import { IconArrowBackUp, IconTarget } from '@tabler/icons-react';
import type { GoalOnMet, ModelProvider, StepGoalSpec, WorkflowDef, WorkflowStepOverride } from '@lines/shared';
import {
  autoEffort,
  clampGoalMaxTurns,
  GOAL_DEFAULT_MAX_TURNS,
  GOAL_MAX_TURNS_LIMIT,
  isStudio,
  providerForModel,
} from '@lines/shared';
import { useStore } from '../../store';
import { useIsPhone } from '../../lib/layout';
import { AUTO_EFFORT, STEP_EFFORTS, effortSelectData, modelSelectData } from '../../lib/modelSelect';
import { useStepResolver } from '../../lib/useStepResolver';
import { useModelAvailability } from '../../lib/useModelAvailability';
import {
  type StepRowChoice,
  crossingRows,
  remapRows,
  sameForAll,
  switchTarget,
  seedStepRows,
  stepOverridesFromRows,
  stepRowDefaults,
  stepWas,
} from '../../lib/stepOverrides';
import composer from '../Composer.module.css';
import { ChatModelMenu } from '../ChatModelMenu';
import { EffortMenu, MENU_TRANSITION, SPRING_EASE } from '../EffortMenu';
import { PressTooltip as Tooltip } from '../PressTooltip';
import styles from './WorkflowRunModal.module.css';

/**
 * The per-step model/effort rows of a run picker, shared by this modal and the
 * sidebar's Single run window so the two cannot drift. `workflow` may be absent
 * (a bare run picks no steps). Callers decide when to `reseed`.
 */
export function useStepOverrideRows(
  workflow: WorkflowDef | null | undefined,
  initialOverrides?: (WorkflowStepOverride | null)[],
  lockedIndices?: number[],
) {
  const { resolveStepContent } = useStepResolver();
  const contents = (workflow?.steps ?? []).map((step) => resolveStepContent(step));
  const defaults = () => stepRowDefaults(contents);
  const seeded = () => seedStepRows(defaults(), initialOverrides);

  const [rows, setRows] = useState<StepRowChoice[]>(seeded);
  const locked = new Set(lockedIndices ?? []);
  // These only run their package: nothing for a model to do, so the engine sets none.
  const packageOnly = new Set(contents.flatMap((c, i) => (c?.packageTool?.mode === 'run' ? [i] : [])));
  const studio = isStudio(workflow ?? undefined);

  const patch = (i: number, next: Partial<StepRowChoice>) =>
    setRows((list) => list.map((r, n) => (n === i ? { ...r, ...next } : r)));

  const reset = () =>
    setRows((list) => {
      const base = defaults();
      return list.map((r, i) => (locked.has(i) ? r : base[i]!));
    });

  return {
    contents,
    rows,
    locked,
    packageOnly,
    /** The rows a bulk action leaves alone. */
    fixed: new Set([...locked, ...packageOnly]),
    /** Neither a package's step nor any of Video Studio's works towards a goal. */
    takesGoal: (i: number) => !!contents[i] && !contents[i]!.packageTool && !studio,
    patch,
    /** Replace every row at once (bulk remaps); callers keep locked rows as they are. */
    setAll: (next: (rows: StepRowChoice[]) => StepRowChoice[]) => setRows(next),
    reset,
    reseed: () => setRows(seeded()),
    defaults,
    overrides: () => stepOverridesFromRows(rows, defaults(), locked, initialOverrides),
  };
}

export type StepOverrideRowsState = ReturnType<typeof useStepOverrideRows>;

/** The "When met" choice shared by the run rows and the goal modal. */
export const GOAL_ON_MET_DATA: { value: GoalOnMet; label: string }[] = [
  { value: 'advance', label: 'Continue to next step' },
  { value: 'wait', label: 'Wait for approval' },
];

const TURNS_DIGITS = String(GOAL_MAX_TURNS_LIMIT).length;
const inSentence = (label: string) => label[0]!.toLowerCase() + label.slice(1);

/** A goal being written: what has to be true, how long to try, and what follows. */
function GoalEditor({
  index,
  goal,
  touch,
  onChange,
  onRemove,
}: {
  index: number;
  goal: StepGoalSpec;
  touch: boolean;
  onChange: (goal: StepGoalSpec) => void;
  onRemove: () => void;
}) {
  return (
    <div className={styles.goal}>
      <Textarea
        variant="unstyled"
        autosize
        autoFocus
        minRows={1}
        maxRows={5}
        aria-label={`Goal for step ${index + 1}`}
        placeholder="Done when… e.g. the feature works end to end and its tests pass"
        classNames={{ input: styles.field }}
        value={goal.condition}
        onChange={(e) => onChange({ ...goal, condition: e.currentTarget.value })}
      />
      <div className={styles.terms}>
        <span>Up to</span>
        <input
          className={styles.turns}
          inputMode="numeric"
          aria-label={`Max goal turns for step ${index + 1}`}
          // Empty while a new number is typed.
          value={goal.maxTurns || ''}
          onChange={(e) =>
            onChange({ ...goal, maxTurns: Number(e.currentTarget.value.replace(/\D/g, '').slice(0, TURNS_DIGITS)) })
          }
          onBlur={() => onChange({ ...goal, maxTurns: clampGoalMaxTurns(goal.maxTurns || GOAL_DEFAULT_MAX_TURNS) })}
        />
        <span>turns. When met,</span>
        <Menu
          position="bottom-start"
          offset={4}
          width="max-content"
          transitionProps={{ transition: MENU_TRANSITION, duration: 240, timingFunction: SPRING_EASE }}
          classNames={{
            dropdown: `${composer.palette} ${composer.menu} ${touch ? composer.touchMenu : ''}`,
            item: composer.menuItem,
          }}
        >
          <Menu.Target>
            <UnstyledButton className={styles.word} aria-label={`When the goal of step ${index + 1} is met`}>
              {inSentence(GOAL_ON_MET_DATA.find((o) => o.value === goal.onMet)!.label)}
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            {GOAL_ON_MET_DATA.map((o) => (
              <Menu.Item
                key={o.value}
                data-selected={o.value === goal.onMet || undefined}
                onClick={() => onChange({ ...goal, onMet: o.value })}
              >
                <span className={composer.menuItemLabel}>{o.label}</span>
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
        <UnstyledButton className={`${styles.quiet} ${styles.end}`} onClick={onRemove}>
          Remove goal
        </UnstyledButton>
      </div>
    </div>
  );
}

const PROVIDER_LABEL: Record<ModelProvider, string> = { antigravity: 'Antigravity', anthropic: 'Claude', openai: 'OpenAI' };

/** A row per step: its model, effort and goal. Locked and unresolved steps render disabled. */
export function StepOverrideRows({ state }: { state: StepOverrideRowsState }) {
  const models = useStore((s) => s.models);
  const availability = useModelAvailability();
  const touch = useIsPhone();
  /** The step whose goal is being written. */
  const [writing, setWriting] = useState<number | null>(null);
  const { contents, rows, locked, packageOnly, fixed, patch } = state;
  const defaults = state.defaults();
  const modelName = (id: string) => models.find((m) => m.id === id)?.label ?? id;
  const effortName = (value: string) =>
    effortSelectData(STEP_EFFORTS, value).find((e) => e.value === value)?.label ?? value;

  // Over every row that has a model, locked ones included, so the first editable row is
  // compared with the step that ran before it; only editable rows get the tag.
  const crossing = crossingRows(
    rows.map((r, i) => (packageOnly.has(i) ? { ...r, model: '' } : r)),
    contents,
  ).filter((i) => !locked.has(i));
  const target = crossing.length ? switchTarget(rows, defaults, fixed, rows[crossing[0]!]!.model) : null;

  const removeGoal = (i: number) => {
    patch(i, { goal: undefined });
    setWriting(null);
  };
  /** Opens a step's goal, new or not. One left without words elsewhere is dropped. */
  const writeGoal = (i: number) => {
    state.setAll((list) =>
      list.map((r, n) => {
        if (n === i) return r.goal ? r : { ...r, goal: { condition: '', maxTurns: GOAL_DEFAULT_MAX_TURNS, onMet: 'advance' } };
        return r.goal && !r.goal.condition.trim() ? { ...r, goal: undefined } : r;
      }),
    );
    setWriting(i);
  };

  return (
    <div>
      <div className={styles.rows}>
        {contents.map((content, i) => {
          const row = rows[i] ?? { model: '', effort: AUTO_EFFORT };
          const disabled = locked.has(i) || !content;
          const was = disabled || packageOnly.has(i) ? null : stepWas(row, defaults[i]);
          const wasWords =
            was &&
            `was ${[was.model !== undefined && modelName(was.model), was.effort !== undefined && effortName(was.effort)]
              .filter(Boolean)
              .join(', ')}`;
          const goalOpen = !disabled && writing === i && !!row.goal;
          return (
            <div key={i} data-disabled={disabled || undefined}>
              <div className={styles.row}>
                <span className={styles.number}>{i + 1}</span>
                <span className={styles.name}>
                  <span className={styles.nameText} title={content?.name}>
                    {content?.name ?? 'Pinned step'}
                  </span>
                  {crossing.includes(i) && <span className={styles.fresh}>starts fresh</span>}
                </span>
                {wasWords && (
                  <UnstyledButton
                    className={styles.was}
                    aria-label={`Put step ${i + 1} back: ${wasWords}`}
                    onClick={() => patch(i, was)}
                  >
                    <span className={styles.wasText}>{wasWords}</span>
                    <IconArrowBackUp size={12} />
                  </UnstyledButton>
                )}
                {packageOnly.has(i) ? (
                  <span className={styles.package}>Runs a package</span>
                ) : (
                  <>
                    <span className={styles.model}>
                      <ChatModelMenu
                        label={`Model for step ${i + 1}`}
                        // Either provider: a step that crosses providers starts fresh
                        // (tagged), and its Claude routing rule is skipped.
                        options={modelSelectData(models, row.model || undefined, availability)}
                        value={row.model}
                        text={row.model ? modelName(row.model) : '–'}
                        disabled={disabled}
                        position="bottom-start"
                        onChange={(model) => patch(i, { model })}
                      />
                    </span>
                    <span className={styles.effort}>
                      <EffortMenu
                        label={`Reasoning effort for step ${i + 1}`}
                        options={effortSelectData(STEP_EFFORTS, row.effort, autoEffort(row.model))}
                        value={row.effort}
                        disabled={disabled}
                        position="bottom-start"
                        touch={touch}
                        tooltip="How hard the model thinks."
                        onChange={(effort) => patch(i, { effort })}
                      />
                    </span>
                  </>
                )}
                {state.takesGoal(i) && (
                  <Tooltip
                    label={row.goal ? 'Edit goal' : 'Set a goal: the step works until it is met'}
                    withArrow
                    openDelay={300}
                  >
                    <UnstyledButton
                      className={styles.target}
                      data-on={row.goal ? true : undefined}
                      aria-label={`Goal for step ${i + 1}`}
                      aria-expanded={goalOpen}
                      disabled={disabled}
                      onClick={() => {
                        if (!goalOpen) writeGoal(i);
                        else if (row.goal!.condition.trim()) setWriting(null);
                        else removeGoal(i);
                      }}
                    >
                      <IconTarget size={touch ? 17 : 14} />
                    </UnstyledButton>
                  </Tooltip>
                )}
              </div>
              {goalOpen && (
                <GoalEditor
                  index={i}
                  goal={row.goal!}
                  touch={touch}
                  onChange={(goal) => patch(i, { goal })}
                  onRemove={() => removeGoal(i)}
                />
              )}
              {!goalOpen && row.goal?.condition.trim() && state.takesGoal(i) && (
                <UnstyledButton className={styles.goalLine} disabled={disabled} onClick={() => writeGoal(i)}>
                  <span className={styles.goalText}>{row.goal.condition}</span>
                  <span className={styles.goalTurns}>
                    up to {row.goal.maxTurns} turn{row.goal.maxTurns === 1 ? '' : 's'}
                  </span>
                </UnstyledButton>
              )}
            </div>
          );
        })}
      </div>
      {target && (
        <div className={styles.switch}>
          <span>A step that switches provider starts fresh, with a short summary of the steps before it.</span>
          <span className={styles.switchActions}>
            <UnstyledButton
              className={styles.quiet}
              onClick={() => state.setAll((list) => remapRows(list, providerForModel(target), fixed))}
            >
              Move all steps to {PROVIDER_LABEL[providerForModel(target)]}
            </UnstyledButton>
            <UnstyledButton className={styles.quiet} onClick={() => state.setAll((list) => sameForAll(list, target, fixed))}>
              Use {modelName(target)} for all
            </UnstyledButton>
          </span>
        </div>
      )}
    </div>
  );
}

/** The window of one run's settings, in the composer menus' look: a dialog, on a phone a sheet from the bottom. */
export function RunDialog({
  opened,
  title,
  note,
  confirmLabel,
  onConfirm,
  onReset,
  onClose,
  children,
}: {
  opened: boolean;
  title: string;
  /** What the settings count for, beside the title. */
  note: string;
  confirmLabel: string;
  onConfirm: () => void;
  /** Absent: nothing to reset. */
  onReset?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const phone = useIsPhone();
  const heading = (
    <span className={styles.heading}>
      <span className={styles.title}>{title}</span> <span className={styles.note}>{note}</span>
    </span>
  );
  const content = (
    <>
      {children}
      <div className={styles.foot}>
        {onReset && (
          <UnstyledButton className={styles.quiet} onClick={onReset}>
            Reset
          </UnstyledButton>
        )}
        <UnstyledButton className={`${composer.ghostButton} ${styles.button} ${styles.end}`} onClick={onClose}>
          Cancel
        </UnstyledButton>
        <UnstyledButton className={`${composer.primaryButton} ${styles.button}`} onClick={onConfirm}>
          {confirmLabel}
        </UnstyledButton>
      </div>
    </>
  );
  if (phone) {
    return (
      <Drawer
        opened={opened}
        onClose={onClose}
        position="bottom"
        size="auto"
        padding="md"
        title={heading}
        classNames={{ content: `${composer.palette} lines-mobile-sheet`, inner: 'lines-mobile-sheet-inner' }}
      >
        <div className={`${styles.body} lines-safe-bottom`} data-phone>
          {content}
        </div>
      </Drawer>
    );
  }
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={heading}
      size={520}
      centered
      transitionProps={{ transition: 'fade' }}
      classNames={{
        content: `${composer.palette} ${styles.dialog}`,
        header: styles.header,
        title: styles.headerTitle,
        close: styles.close,
        body: styles.dialogBody,
      }}
    >
      <div className={styles.body}>{content}</div>
    </Modal>
  );
}

/**
 * Pick the model, reasoning effort and goal each step of one run uses, without
 * touching the workflow itself. Opened from a workflow's card before the run, and
 * from the stepper, also mid-run: steps that already ran or are running are shown
 * but locked. (The sidebar's Single run window shares the rows.)
 *
 * Every row defaults to the step's own values; only rows that differ come back
 * as overrides, so an untouched modal changes nothing.
 */
export function WorkflowRunModal({
  opened,
  workflow,
  initialOverrides,
  lockedIndices,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  opened: boolean;
  workflow: WorkflowDef;
  initialOverrides?: (WorkflowStepOverride | null)[];
  /** Steps shown but not editable — anything no longer pending mid-run. */
  lockedIndices?: number[];
  confirmLabel: string;
  onConfirm: (overrides: (WorkflowStepOverride | null)[]) => void;
  onClose: () => void;
}) {
  const rows = useStepOverrideRows(workflow, initialOverrides, lockedIndices);

  // Re-seed on each open: the run (and its overrides) may have moved since.
  useEffect(() => {
    if (opened) rows.reseed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const changed = rows.overrides().some((o, i) => o && !rows.locked.has(i));
  return (
    <RunDialog
      opened={opened}
      title={workflow.name}
      note="for this run only"
      confirmLabel={confirmLabel}
      onConfirm={() => {
        onConfirm(rows.overrides());
        onClose();
      }}
      onReset={changed ? rows.reset : undefined}
      onClose={onClose}
    >
      <StepOverrideRows state={rows} />
    </RunDialog>
  );
}
