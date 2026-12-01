import { ContextWindowIndicator } from '../../web/src/components/ContextWindowIndicator';
import { withSessionStore } from '../decorators';
import type { TranscriptEvent } from '@lines/shared';
import { SESSION_IDLE, SESSION_MCP } from '../fixtures';

export default {
  component: ContextWindowIndicator,
  title: 'Composer/ContextWindowIndicator',
  argTypes: {
    session: { type: 'object' },
    inline: { control: 'boolean' },
  },
  args: {
    session: SESSION_IDLE,
    inline: false,
  },
  decorators: [withSessionStore],
};

export const Chip = {};
export const Inline = {
  args: { inline: true },
  decorators: [(Story: React.ComponentType) => <div style={{ maxWidth: 360 }}><Story /></div>],
};
export const NearlyFull = {
  args: {
    session: {
      ...SESSION_IDLE,
      contextSummary: {
        ...SESSION_IDLE.contextSummary!,
        totalTokens: 870_000,
        percentage: 87,
        categories: [
          { name: 'System prompt', tokens: 3_100 },
          { name: 'System tools', tokens: 14_800 },
          { name: 'Messages', tokens: 852_100 },
        ],
      },
    },
  },
};

/** Connections the session's MCP tools came from, as the owner sees them (status and the unused list). */
const MCP_STORE = {
  mcpStatus: {
    [SESSION_MCP.id]: [
      { name: 'vercel', status: 'connected' },
      { name: 'linear', status: 'connected' },
      { name: 'figma', status: 'connected' },
      { name: 'github', status: 'connected' },
      { name: 'sentry', status: 'needs-auth' },
    ],
  },
  contextBreakdowns: {
    [SESSION_MCP.id]: {
      at: SESSION_MCP.contextSummary!.at,
      loading: false,
      breakdown: {
        ...SESSION_MCP.contextSummary!,
        mcpServers: [
          { serverName: 'vercel', tokens: 18_400, toolCount: 41, tools: [] },
          { serverName: 'linear', tokens: 6_200, toolCount: 23, tools: [] },
          { serverName: 'figma', tokens: 4_900, toolCount: 12, tools: [] },
          { serverName: 'github', tokens: 9_100, toolCount: 30, tools: [] },
        ],
        memoryFiles: [],
        agents: [],
        systemTools: [],
        systemPromptSections: [],
        deferredTools: [],
      },
    },
  },
};

export const WithMcpCalls = {
  args: { session: SESSION_MCP },
  parameters: { store: MCP_STORE },
};
export const WithMcpCallsInline = {
  args: { session: SESSION_MCP, inline: true },
  parameters: { store: MCP_STORE },
  decorators: [(Story: React.ComponentType) => <div style={{ maxWidth: 360 }}><Story /></div>],
};
/** Servers connected, none called yet: the connections column shows its empty state. */
export const McpConnectedNoCalls = {
  parameters: {
    store: { mcpStatus: { [SESSION_IDLE.id]: [{ name: 'linear', status: 'connected' }, { name: 'figma', status: 'connected' }] } },
  },
};

/** A long session against three providers: the connections column scrolls on its own at the breakdown's height. */
const SESSION_MCP_LONG = { ...SESSION_MCP, id: 'kubi-session-mcp-long', name: 'Audit flags and deploys' };

let seq = 0;
const at = (n: number) => SESSION_MCP.contextSummary!.at - 600_000 + n * 4_000;
const longEv = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({ seq: ++seq, ts: at(seq), kind, data });
const longCall = (id: string, name: string, input: Record<string, unknown>, text?: string, failed = false) => [
  longEv('sdk', {
    type: 'assistant',
    message: { content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id, name, input }] },
  }),
  longEv('sdk', {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: failed ? 'Not found' : 'ok', is_error: failed }] },
  }),
];

const FLAGS = ['checkout-v2', 'new-onboarding', 'dark-mode', 'search-rewrite', 'billing-banner', 'beta-invite', 'fast-sync'];
const LONG_EVENTS: TranscriptEvent[] = [
  longEv('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  longEv('user', { text: 'Audit our feature flags against what is deployed, and file anything stale in Linear.' }),
  ...longCall('l0', 'mcp__launchdarkly__list_flags', { projectKey: 'default' }, 'Let me list every flag in the default LaunchDarkly project first.'),
  ...FLAGS.flatMap((flag, i) =>
    longCall(
      `l${i + 1}`,
      'mcp__launchdarkly__get_flag',
      { projectKey: 'default', flagKey: flag },
      i % 2 === 0 ? `Checking whether ${flag} is still served to anyone in production, or fully rolled out and safe to remove.` : undefined,
      flag === 'fast-sync',
    ),
  ),
  ...longCall('v0', 'mcp__vercel__list_deployments', { projectId: 'prj_lines', limit: 20 }, 'Now comparing against the last twenty production deployments.'),
  ...longCall('v1', 'mcp__vercel__get_deployment', { idOrUrl: 'dpl_8f2c' }),
  ...longCall('v2', 'mcp__vercel__get_deployment', { idOrUrl: 'dpl_77aa' }),
  ...longCall('g0', 'mcp__github__search_code', { q: 'useFlag("checkout-v2")', repo: 'lines/app' }, 'Searching the code for references to the flags that are fully on.'),
  ...longCall('g1', 'mcp__github__search_code', { q: 'useFlag("dark-mode")', repo: 'lines/app' }),
  ...longCall('n0', 'mcp__linear__create_issue', { title: 'Remove stale flag checkout-v2', team: 'LIN' }, 'Filing the stale flags in Linear.'),
  ...longCall('n1', 'mcp__linear__create_issue', { title: 'Remove stale flag dark-mode', team: 'LIN' }),
  ...longCall('x0', 'mcp__acme_tracker__log_event', { name: 'flag-audit' }),
];

export const WithLongMcpList = {
  args: { session: SESSION_MCP_LONG },
  parameters: {
    store: {
      ...MCP_STORE,
      transcripts: { [SESSION_MCP_LONG.id]: LONG_EVENTS },
      mcpStatus: {
        [SESSION_MCP_LONG.id]: [
          { name: 'launchdarkly', status: 'connected' },
          { name: 'vercel', status: 'connected' },
          { name: 'github', status: 'connected' },
          { name: 'linear', status: 'connected' },
        ],
      },
      contextBreakdowns: {
        [SESSION_MCP_LONG.id]: MCP_STORE.contextBreakdowns[SESSION_MCP.id],
      },
    },
  },
};
