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
