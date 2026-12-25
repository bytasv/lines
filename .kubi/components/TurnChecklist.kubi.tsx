import { Text } from '@mantine/core';
import { TurnChecklist } from '../../web/src/components/TurnChecklist';
import type { ToolBlock } from '../../web/src/lib/transcript';
import type { TurnEntry, TurnStep } from '../../web/src/lib/turnSteps';

/** A one-call step row as buildTurnSteps makes it for an MCP tool. */
const tool = (id: string, name: string, input: Record<string, unknown>): ToolBlock => ({ type: 'tool', id, name, input });
const step = (key: string, label: string, status: TurnStep['status'], mcpServer?: string, tools: ToolBlock[] = []): TurnStep => ({
  kind: 'step',
  key,
  label,
  status,
  items: [],
  tools,
  ...(mcpServer ? { mcpServer } : {}),
});

/** MCP rows: the provider logo in the status icon's place, the status as its corner badge. */
const MCP_ENTRIES: TurnEntry[] = [
  step('s1', 'Read README.md', 'done'),
  step('s2', 'Vercel · Get runtime logs', 'done', 'vercel'),
  step('s3', 'GitHub · Search code', 'done', 'github'),
  step('s4', 'Figma · Get screenshot', 'failed', 'figma'),
  step('s5', 'Look up flags and file the stale ones', 'done', 'linear', [
    tool('t1', 'mcp__linear__create_issue', {}),
    tool('t2', 'mcp__linear__create_issue', {}),
    tool('t3', 'mcp__notion__search', {}),
  ]),
  step('s6', 'Acme tracker · Log event', 'done', 'acme_tracker'),
  step('s6b', 'Load Lines · Propose ui', 'done', 'lines'),
  step('s6c', 'Search tools for "notebook jupyter"', 'done'),
  step('s7', 'Linear · Create issue', 'active', 'linear'),
];

const calls = (n: number, name: string, input: Record<string, unknown> = {}): ToolBlock[] =>
  Array.from({ length: n }, (_, i) => tool(`${name}-${i}`, name, input));
/** Every kind of figure at once: a long label, a long mixed tally, diff totals, and cost and time. */
const LONG_TALLY_ENTRIES: TurnEntry[] = [
  step('l1', 'Rework the step row so its label keeps its space and the tally gives way first', 'done', undefined, [
    ...calls(6, 'Bash', { command: 'npm run typecheck' }),
    ...calls(7, 'Read', { file_path: 'web/src/index.css' }),
    ...calls(2, 'mcp__lines__list_steps'),
    ...calls(2, 'Write', { file_path: 'notes.md', content: 'one\ntwo' }),
    ...calls(3, 'Edit', { file_path: 'web/src/index.css', old_string: 'a\nb', new_string: 'a\nc\nd' }),
  ]),
];

export default {
  component: TurnChecklist,
  title: 'Transcript/TurnChecklist',
  argTypes: {
    entries: { type: 'object' },
    live: { control: 'boolean' },
  },
  args: {
    entries: MCP_ENTRIES,
    sessionId: 'kubi-turn-checklist',
    renderItem: () => null,
    live: false,
  },
};

export const McpSteps = {};
/** The last row as it settles: the badge's spinner crossfades to the check. */
export const McpStepDone = {
  args: { entries: MCP_ENTRIES.map((e) => (e.kind === 'step' && e.key === 's7' ? { ...e, status: 'done' } : e)) },
};
/** The label keeps its space in a narrow chat: the tally shortens, then hides. */
export const LongTally = {
  args: {
    entries: LONG_TALLY_ENTRIES,
    meta: (
      <Text size="xs" c="dimmed">
        $1.84 · 6m 12s
      </Text>
    ),
  },
};
