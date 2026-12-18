import { Checkbox, Group, Paper, Radio, Text, UnstyledButton } from '@mantine/core';
import { IconHelpCircle } from '@tabler/icons-react';

export function OptionCard({
  label,
  description,
  checked,
  multi,
  onToggle,
  readOnly,
  disabled,
  onKeyDown,
  onFocus,
  onBlur,
  focused,
  tabIndex,
  ref,
}: {
  label: string;
  description?: string;
  checked: boolean;
  multi: boolean;
  onToggle?: () => void;
  /** Settled transcript view: the same card, without a click target. */
  readOnly?: boolean;
  disabled?: boolean;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** Drawn from tracked focus, not `:focus-visible` — a click must show it too. */
  focused?: boolean;
  tabIndex?: number;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  const card = (
    <Paper
      withBorder
      radius="md"
      px="sm"
      py={8}
      style={{
        // No accent hue in the palette, so "picked" is a heavier primary border.
        borderColor: checked ? 'var(--mantine-primary-color-filled)' : undefined,
        borderWidth: checked ? 1.5 : undefined,
        background: checked ? 'var(--mantine-primary-color-light)' : undefined,
        // Unpicked options are context, not choices, once the question is answered.
        opacity: readOnly && !checked ? 0.55 : undefined,
        outline: focused ? '2px solid var(--mantine-primary-color-filled)' : undefined,
        outlineOffset: 2,
      }}
    >
      <Group gap="sm" wrap="nowrap" align="flex-start">
        {/*
          `.Indicator` is a plain div with no underlying `<input>` — the wrapping
          button is the sole click target. Plain `Checkbox`/`Radio` render a real
          (if visually hidden) input that keeps its own pointer-events via Mantine's
          CSS, so a click landing on it never reached the wrapper button.

          Outline, in the picked card's own border colour. Filled, the monochrome
          primary is a light-gray disc, and the indicators' auto-contrast cannot
          read the virtual primary colour, so the dot or tick came out white on
          it. The checkbox needs `iconColor` too: auto-contrast sets its icon
          colour inline, which overrides the outline variant's own.
        */}
        {multi ? (
          <Checkbox.Indicator
            checked={checked}
            size="xs"
            mt={2}
            variant="outline"
            color="var(--mantine-primary-color-filled)"
            iconColor="var(--mantine-primary-color-filled)"
          />
        ) : (
          <Radio.Indicator
            checked={checked}
            size="xs"
            mt={2}
            variant="outline"
            color="var(--mantine-primary-color-filled)"
          />
        )}
        {/* Labels and descriptions are tool-supplied free text, and the Group above is
            `nowrap` — without minWidth: 0 an unbroken token sizes this child by its
            min-content width and widens the transcript column. */}
        <div style={{ minWidth: 0 }}>
          <Text size="sm" fw={checked ? 600 : 500} style={{ overflowWrap: 'anywhere' }}>
            {label}
          </Text>
          {description && (
            <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
              {description}
            </Text>
          )}
        </div>
      </Group>
    </Paper>
  );
  if (readOnly) return card;
  return (
    <UnstyledButton
      ref={ref}
      disabled={disabled}
      onClick={onToggle}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      tabIndex={tabIndex}
      w="100%"
      role={multi ? 'checkbox' : 'radio'}
      aria-checked={checked}
    >
      {card}
    </UnstyledButton>
  );
}

/** Workflow choices share the question surface without creating a tool permission request. */
export function QuestionCard({
  title,
  children,
  testId,
}: {
  title: string;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <Paper
      withBorder
      radius="md"
      p="sm"
      style={{ borderColor: 'var(--mantine-primary-color-filled)' }}
      data-testid={testId}
    >
      <Group gap="xs" mb="xs">
        <IconHelpCircle size={16} color="var(--mantine-primary-color-filled)" />
        <Text size="sm" fw={600}>
          {title}
        </Text>
      </Group>
      {children}
    </Paper>
  );
}
