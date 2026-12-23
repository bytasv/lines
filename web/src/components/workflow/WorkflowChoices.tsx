import { useEffect, useId, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import type { SessionMeta } from '@lines/shared';
import { studioConcepts } from '../../lib/studioConcepts';
import type { TranscriptItem } from '../../lib/transcript';
import { claimFocus } from '../../lib/askFocus';
import { askKeyAction, isTyping } from '../../lib/askKeys';
import { useIsPhone } from '../../lib/layout';
import { useStore } from '../../store';
import { send } from '../../ws';
import { AskCard, AskFooter, AskHeader, AskRow, Indicator, KeyHints, OptionLabel, askStyles } from '../AskCard';
import cs from '../Composer.module.css';

/**
 * A package input as a question on the ask card: only the declared values can be
 * picked, free-form feedback goes to the composer. `header` is its corner label,
 * `keys` numbers the rows, `claim` lets it take the keyboard once (claimFocus).
 */
export function WorkflowChoices<T extends string>({
  header,
  question,
  options,
  selected,
  onPick,
  multi = false,
  disabled,
  keys = false,
  claim,
}: {
  header?: string;
  question: string;
  options: { value: T; label: string; description?: string }[];
  selected: readonly T[];
  onPick: (value: T) => void;
  multi?: boolean;
  disabled?: boolean;
  keys?: boolean;
  claim?: string;
}) {
  const id = useId();
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const [focused, setFocused] = useState<number | null>(null);
  const active = focused ?? Math.max(0, options.findIndex((option) => selected.includes(option.value)));
  useEffect(() => {
    if (claim) claimFocus(claim, () => rows.current[active]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={askStyles.qSection}>
      <AskHeader mark="none" wrap titleId={id} title={question} aside={header} />
      <div className={askStyles.rows} role={multi ? 'group' : 'radiogroup'} aria-labelledby={id}>
        {options.map(({ value, label, description }, i) => {
          const on = selected.includes(value);
          return (
            <AskRow
              key={value}
              rowRef={(el) => {
                rows.current[i] = el;
              }}
              disabled={disabled}
              picked={on}
              focused={focused === i}
              role={multi ? 'checkbox' : 'radio'}
              ariaChecked={on}
              tabIndex={active === i ? 0 : -1}
              indicator={<Indicator kind={multi ? 'checkbox' : 'radio'} on={on} />}
              label={<OptionLabel label={label} />}
              description={description}
              keyLabel={keys ? i + 1 : undefined}
              onFocus={() => setFocused(i)}
              onBlur={() => setFocused(null)}
              onClick={() => {
                rows.current[i]?.focus({ preventScroll: true });
                onPick(value);
              }}
              onKeyDown={(e) => {
                if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
                const action = askKeyAction(e.key, { count: options.length, multi, typing: isTyping(e.target as HTMLElement) });
                if (action?.type === 'pick') {
                  e.preventDefault();
                  rows.current[action.index]?.focus({ preventScroll: true });
                  if (!disabled) onPick(options[action.index].value);
                  return;
                }
                const next = e.key === 'ArrowDown' || e.key === 'ArrowRight';
                if (!next && e.key !== 'ArrowUp' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                rows.current[i + (next ? 1 : -1)]?.focus();
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function StudioConceptQuestion({
  session,
  items,
  approvalInQuestion,
  connected,
}: {
  session: SessionMeta;
  items: TranscriptItem[];
  approvalInQuestion: boolean;
  connected: boolean;
}) {
  const pitch = session.workflow?.packageRun?.pitch;
  const inConversation = useStore((s) => s.conversation?.sessionId === session.id);
  const requestFocus = useStore((s) => s.requestComposerFocus);
  const phone = useIsPhone();
  const concepts = studioConcepts(items);
  return (
    <AskCard phone={phone} testId="studio-concept-question" label="Choose a concept">
      <WorkflowChoices
        header={session.workflow?.def?.name}
        question="Which concept should I preview?"
        options={concepts}
        selected={pitch ? [pitch] : []}
        disabled={!connected}
        keys={!phone}
        // New pitches are a new card.
        claim={`${session.id}:${items.at(-1)?.key}`}
        onPick={(value) =>
          send({ type: 'workflowPackageControl', action: 'pitch', sessionId: session.id, pitch: value })
        }
      />
      <AskFooter hints={phone ? undefined : <KeyHints count={concepts.length} back={false} />}>
        {inConversation ? (
          <span>Reply to request changes.</span>
        ) : (
          <UnstyledButton className={cs.ghostButton} onClick={() => requestFocus(session.id)}>
            Request changes
          </UnstyledButton>
        )}
        {approvalInQuestion ? (
          <UnstyledButton
            className={cs.primaryButton}
            disabled={!connected || !pitch}
            onClick={() => send({ type: 'workflowApprove', sessionId: session.id, stepIndex: 0 })}
          >
            Approve concept
          </UnstyledButton>
        ) : (
          <span>Confirm with Approve above.</span>
        )}
      </AskFooter>
    </AskCard>
  );
}
