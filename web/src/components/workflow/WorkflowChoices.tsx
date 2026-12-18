import { useId, useRef, useState } from 'react';
import { Badge, Button, Group, SimpleGrid, Stack, Text } from '@mantine/core';
import type { SessionMeta } from '@lines/shared';
import { studioConcepts } from '../../lib/studioConcepts';
import type { TranscriptItem } from '../../lib/transcript';
import { useStore } from '../../store';
import { send } from '../../ws';
import { OptionCard, QuestionCard } from '../QuestionCard';

/** Package inputs accept only declared values. Free-form feedback goes to the composer. */
export function WorkflowChoices<T extends string>({
  header,
  question,
  options,
  selected,
  onPick,
  multi = false,
  disabled,
}: {
  header?: string;
  question: string;
  options: { value: T; label: string; description?: string }[];
  selected: readonly T[];
  onPick: (value: T) => void;
  multi?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const [focused, setFocused] = useState<number | null>(null);
  const active = focused ?? Math.max(0, options.findIndex((option) => selected.includes(option.value)));
  return (
    <div>
      <Group gap={6} mb={6}>
        {header && <Badge variant="light">{header}</Badge>}
        <Text size="sm" fw={500} id={id} style={{ overflowWrap: 'anywhere' }}>
          {question}
        </Text>
      </Group>
      <SimpleGrid
        role={multi ? 'group' : 'radiogroup'}
        aria-labelledby={id}
        type="container"
        cols={multi ? { base: 1, '560px': Math.min(3, options.length) } : 1}
        spacing={6}
      >
        {options.map(({ value, label, description }, i) => (
          <OptionCard
            key={value}
            label={label}
            description={description}
            checked={selected.includes(value)}
            multi={multi}
            disabled={disabled}
            ref={(el) => {
              cards.current[i] = el;
            }}
            tabIndex={active === i ? 0 : -1}
            focused={focused === i}
            onFocus={() => setFocused(i)}
            onBlur={() => setFocused(null)}
            onToggle={() => {
              cards.current[i]?.focus({ preventScroll: true });
              onPick(value);
            }}
            onKeyDown={(e) => {
              if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
              const next = e.key === 'ArrowDown' || e.key === 'ArrowRight';
              if (!next && e.key !== 'ArrowUp' && e.key !== 'ArrowLeft') return;
              e.preventDefault();
              cards.current[i + (next ? 1 : -1)]?.focus();
            }}
          />
        ))}
      </SimpleGrid>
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
  return (
    <QuestionCard title={session.workflow?.def?.name || 'Choose a concept'} testId="studio-concept-question">
      <Stack gap="md">
        <WorkflowChoices
          header="Concept"
          question="Which concept should I preview?"
          options={studioConcepts(items)}
          selected={pitch ? [pitch] : []}
          disabled={!connected}
          onPick={(value) =>
            send({ type: 'workflowPackageControl', action: 'pitch', sessionId: session.id, pitch: value })
          }
        />
        <Group justify="space-between" gap={6}>
          {inConversation ? (
            <Text size="xs" c="dimmed">Reply to request changes.</Text>
          ) : (
            <Button variant="subtle" color="gray" onClick={() => requestFocus(session.id)}>
              Request changes
            </Button>
          )}
          {approvalInQuestion ? (
            <Button
              disabled={!connected || !pitch}
              onClick={() => send({ type: 'workflowApprove', sessionId: session.id, stepIndex: 0 })}
            >
              Approve concept
            </Button>
          ) : (
            <Text size="xs" c="dimmed">Confirm with Approve above.</Text>
          )}
        </Group>
      </Stack>
    </QuestionCard>
  );
}
