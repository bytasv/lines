import type {
  McpConnection,
  ModelOption,
  PermissionRequestData,
  SessionMeta,
  TranscriptEvent,
  WorkflowDef,
} from '@lines/shared';

// Shared fixtures for the session surfaces (composer, transcript, queue rows).
// Paths, names and ids are invented; nothing here points at a real machine.

const T0 = Date.UTC(2026, 9, 12, 9, 30);
const CWD = '/Users/dev/projects/lines';

export const FIXTURE_MODELS: ModelOption[] = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', description: 'For long-running agentic coding and knowledge work', contextWindow: 1_000_000 },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', description: 'Balanced speed and capability', contextWindow: 1_000_000 },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', description: 'Fastest and cheapest, for lightweight tasks', contextWindow: 200_000 },
  { id: 'gpt-6-sol', label: 'GPT-6 Sol', description: 'OpenAI — for complex coding and agentic work', provider: 'openai' },
];

export const ADA = { userId: 'user_fixture_ada', name: 'Ada Lovelace', imageUrl: null };

const contextSummary = {
  at: T0 + 60_000,
  model: 'claude-opus-5-5',
  totalTokens: 184_300,
  maxTokens: 1_000_000,
  percentage: 18,
  categories: [
    { name: 'System prompt', tokens: 3_100 },
    { name: 'System tools', tokens: 14_800 },
    { name: 'Memory files', tokens: 2_400 },
    { name: 'Messages', tokens: 164_000 },
  ],
  autoCompactThreshold: 900_000,
  isAutoCompactEnabled: true,
};

const base: SessionMeta = {
  id: 'kubi-session-idle',
  name: 'Fix reconnect backoff',
  cwd: CWD,
  model: 'claude-opus-5-5',
  permissionMode: 'auto',
  status: 'done',
  createdAt: T0,
  claudeSessionId: 'fixture-claude-conversation',
  totalCostUsd: 0.42,
  lastCostUsd: 0.11,
  contextSummary,
};

export const SESSION_IDLE: SessionMeta = base;

export const SESSION_RUNNING: SessionMeta = {
  ...base,
  id: 'kubi-session-running',
  name: 'Add retry to relay socket',
  status: 'running',
  turnStartedAt: T0 + 120_000,
};

export const SESSION_WAITING: SessionMeta = {
  ...base,
  id: 'kubi-session-waiting',
  name: 'Run the migration',
  status: 'waiting-permission',
  pendingPermissionTool: 'Bash',
};

export const SESSION_FAILED: SessionMeta = {
  ...base,
  id: 'kubi-session-failed',
  name: 'Bump Prisma',
  status: 'error',
  errorMessage: 'API Error: 529 Overloaded',
};

export const SESSION_EMPTY: SessionMeta = {
  ...base,
  id: 'kubi-session-empty',
  name: 'New session',
  status: 'idle',
  claudeSessionId: undefined,
  totalCostUsd: undefined,
  lastCostUsd: undefined,
  contextSummary: undefined,
};

export const SESSION_CODEX: SessionMeta = {
  ...base,
  id: 'kubi-session-codex',
  name: 'Tidy the CLI flags',
  model: 'gpt-6-sol',
  claudeSessionId: undefined,
  codexThreadId: 'fixture-codex-thread',
  contextSummary: undefined,
};

export const SESSION_QUEUED: SessionMeta = {
  ...SESSION_RUNNING,
  id: 'kubi-session-queued',
  name: 'Cover the 1008 close path',
  queued: [
    {
      id: 'q1',
      ts: T0 + 180_000,
      text: 'After this, also cover the 1008 close code in the tests.',
    },
    {
      id: 'q2',
      ts: T0 + 200_000,
      text: 'Then update docs/relay.md with the new backoff table.',
      mentions: [{ kind: 'file', id: 'docs/relay.md', label: 'relay.md' }],
      actor: ADA,
    },
  ],
};

export const SESSION_QUEUE_PAUSED: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-queue-paused',
  name: 'Safari reconnect jitter',
  queuePaused: true,
  queued: [
    { id: 'q3', ts: T0 + 240_000, text: 'Can you also check the reconnect jitter on Safari?', actor: ADA },
  ],
};

/** Enough messages for the queue card to fold itself. Not in ALL_SESSIONS: only the queue stories use it. */
export const SESSION_QUEUE_LONG: SessionMeta = {
  ...SESSION_RUNNING,
  id: 'kubi-session-queue-long',
  name: 'Plan card polish',
  queued: [
    {
      id: 'ql1',
      ts: T0 + 180_000,
      text: 'Fix the padding around plan elements, they are not balanced',
      attachments: [
        { name: 'plan-padding.png', mediaType: 'image/png', kind: 'image', url: '/attachments/kubi/plan-padding.png' },
      ],
    },
    { id: 'ql2', ts: T0 + 190_000, text: 'Remove "Select plan text to comment", it makes no sense in this context' },
    {
      id: 'ql3',
      ts: T0 + 200_000,
      text: 'The icon is too small, find a better way to communicate this. Bump the icon size? Maybe even change the copy if it makes sense, and check how it reads next to the title on a narrow window.',
      actor: ADA,
    },
    {
      id: 'ql4',
      ts: T0 + 210_000,
      text: 'Unify this look with answered questions, also fix the hover effect',
      attachments: [
        { name: 'answered.png', mediaType: 'image/png', kind: 'image', url: '/attachments/kubi/answered.png' },
        { name: 'hover.png', mediaType: 'image/png', kind: 'image', url: '/attachments/kubi/hover.png' },
      ],
    },
    {
      id: 'ql5',
      ts: T0 + 220_000,
      text: 'Then update docs/relay.md with the new backoff table.',
      mentions: [{ kind: 'file', id: 'docs/relay.md', label: 'relay.md' }],
    },
    { id: 'ql6', ts: T0 + 230_000, text: 'Check the same card in light theme' },
  ],
};

export const SESSION_STEERING: SessionMeta = {
  ...SESSION_RUNNING,
  id: 'kubi-session-steering',
  name: 'Relay heartbeat interval',
  steering: [
    { id: 's1', ts: T0 + 190_000, text: 'Keep the max delay at 30s, not 60s.' },
  ],
};

export const SESSION_OFFLINE: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-offline',
  name: 'Rename retryDelay',
};

export const ALL_SESSIONS = [
  SESSION_IDLE,
  SESSION_RUNNING,
  SESSION_WAITING,
  SESSION_FAILED,
  SESSION_EMPTY,
  SESSION_CODEX,
  SESSION_QUEUED,
  SESSION_QUEUE_PAUSED,
  SESSION_STEERING,
  SESSION_OFFLINE,
];

/** Held in this browser while the link is down — read by OfflineQueuedMessages. */
export const OFFLINE_PROMPTS = [
  {
    id: 'local-1',
    sessionId: SESSION_OFFLINE.id,
    text: 'Rename `retryDelay` to `backoffMs` everywhere.',
    queuedAt: T0 + 300_000,
  },
];

// ---------------------------------------------------------------------------
// Transcript events
// ---------------------------------------------------------------------------

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown, at = T0 + seq * 4_000): TranscriptEvent => ({
  seq: ++seq,
  ts: at,
  kind,
  data,
});

const READ_RESULT =
  "export function nextDelay(attempt: number): number {\n  return Math.min(1000 * 2 ** attempt, 60_000);\n}\n";

/** One settled exchange: prompt, a few tool calls, an edit, an answer, a result. */
export const CONVERSATION_EVENTS: TranscriptEvent[] = [
  ev('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  ev('user', {
    text: 'The relay reconnect backs off forever after a 1008 close. Can you cap it and add jitter?',
    mentions: [{ kind: 'file', id: 'web/src/ws.ts', label: 'ws.ts' }],
  }),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: "Let me look at how the delay is computed first." },
        { type: 'tool_use', id: 'toolu_fx_read', name: 'Read', input: { file_path: 'web/src/lib/backoff.ts' } },
        { type: 'tool_use', id: 'toolu_fx_grep', name: 'Grep', input: { pattern: 'nextDelay', path: 'web/src' } },
      ],
    },
  }),
  ev('sdk', {
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: 'toolu_fx_read', content: READ_RESULT },
        { type: 'tool_result', tool_use_id: 'toolu_fx_grep', content: 'web/src/ws.ts:912\nweb/src/lib/backoff.ts:1' },
      ],
    },
  }),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'tool_use',
          id: 'toolu_fx_edit',
          name: 'Edit',
          input: {
            file_path: 'web/src/lib/backoff.ts',
            old_string: '  return Math.min(1000 * 2 ** attempt, 60_000);',
            new_string:
              '  const capped = Math.min(1000 * 2 ** attempt, 30_000);\n  return capped / 2 + Math.random() * (capped / 2);',
          },
        },
        { type: 'tool_use', id: 'toolu_fx_test', name: 'Bash', input: { command: 'npm test -w web -- backoff', description: 'Run the backoff tests' } },
      ],
    },
  }),
  ev('sdk', {
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: 'toolu_fx_edit', content: 'The file web/src/lib/backoff.ts has been updated.' },
        { type: 'tool_result', tool_use_id: 'toolu_fx_test', content: ' ✓ backoff caps at 30s (2 ms)\n ✓ backoff adds jitter (1 ms)\n\nTests  2 passed' },
      ],
    },
  }),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text:
            'Done. The reconnect delay now:\n\n- caps at **30 s** instead of 60 s\n- uses *equal jitter*, so a fleet of tabs does not reconnect in lockstep\n\n```ts\nconst capped = Math.min(1000 * 2 ** attempt, 30_000);\nreturn capped / 2 + Math.random() * (capped / 2);\n```\n\nBoth backoff tests pass.',
        },
      ],
    },
  }),
  ev('sdk', { type: 'result', subtype: 'success', is_error: false, duration_ms: 48_200, total_cost_usd: 0.11 }),
];

/** The same conversation with a second turn still running. */
export const RUNNING_EVENTS: TranscriptEvent[] = [
  ...CONVERSATION_EVENTS,
  ev('user', { text: 'Nice. Now add a test for the 1008 close path.', actor: ADA }),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: 'Looking at the existing socket tests.' },
        { type: 'tool_use', id: 'toolu_fx_glob', name: 'Glob', input: { pattern: 'web/src/**/*.test.ts' } },
      ],
    },
  }),
  ev('interject', { text: 'Use the fake timers helper, not real sleeps.' }),
];

export const PENDING_BASH: PermissionRequestData = {
  requestId: 'perm_fx_migrate',
  toolName: 'Bash',
  input: { command: 'npx prisma migrate deploy', description: 'Apply pending database migrations' },
  guardReason: 'Writes to the database',
};

/** A turn stopped on a permission card. */
export const WAITING_EVENTS: TranscriptEvent[] = [
  ev('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  ev('user', { text: 'Apply the new migration to my local database.' }),
  ev('sdk', {
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'I will run the Prisma migration against your local database.' }] },
  }),
  ev('permission', PENDING_BASH),
];

/** A turn that failed, with the trailing Retry. */
export const FAILED_EVENTS: TranscriptEvent[] = [
  ev('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  ev('user', { text: 'Bump Prisma to the latest minor and regenerate the client.' }),
  ev('sdk', {
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    duration_ms: 3_400,
    result: 'API Error: 529 Overloaded',
  }),
];

/** A session that called MCP tools: for the readable tool names and the context popover's connections. */
export const SESSION_MCP: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-mcp',
  name: 'File the deploy regression',
};

const mcpCall = (id: string, name: string, input: Record<string, unknown>, text?: string) =>
  ev('sdk', {
    type: 'assistant',
    message: { content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool_use', id, name, input }] },
  });
const mcpResult = (id: string, content: string, isError = false) =>
  ev('sdk', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
const mcpAsk = (requestId: string, toolName: string, resolution?: 'allow' | 'deny', resolvedBy?: 'user' | 'auto') =>
  ev('permission', { requestId, toolName, input: {}, ...(resolution ? { resolution } : {}), ...(resolvedBy ? { resolvedBy } : {}) });

/** One turn calling Vercel, Linear and Figma over MCP: allowed, allowlisted, denied and unprompted calls. */
export const MCP_EVENTS: TranscriptEvent[] = [
  ev('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  ev('user', { text: 'The last deploy is timing out. Find out why and file it in Linear with the design link.' }),
  mcpCall('toolu_mcp_logs', 'mcp__vercel__get_runtime_logs', { projectId: 'prj_lines', query: 'timeout' }, 'Let me pull the runtime logs for the timing-out deploy.'),
  mcpResult('toolu_mcp_logs', '12 log lines: FUNCTION_INVOCATION_TIMEOUT on /api/sessions'),
  mcpCall('toolu_mcp_deploy', 'mcp__vercel__get_deployment', { idOrUrl: 'dpl_8f2c' }),
  mcpResult('toolu_mcp_deploy', '{ "state": "READY", "regions": ["fra1"] }'),
  mcpCall('toolu_mcp_figma', 'mcp__figma__get_screenshot', { nodeId: '12:345' }, 'Grabbing the session list design so the issue can link it.'),
  mcpAsk('perm_mcp_figma', 'mcp__figma__get_screenshot'),
  mcpAsk('perm_mcp_figma', 'mcp__figma__get_screenshot', 'deny', 'user'),
  mcpResult('toolu_mcp_figma', 'The user denied this tool call.', true),
  mcpAsk('perm_mcp_issue', 'mcp__linear__create_issue'),
  mcpAsk('perm_mcp_issue', 'mcp__linear__create_issue', 'allow', 'user'),
  mcpCall('toolu_mcp_issue', 'mcp__linear__create_issue', { title: 'Session list times out on fra1', team: 'LIN' }, 'Filing the regression in Linear.'),
  mcpResult('toolu_mcp_issue', 'Created LIN-482'),
  mcpAsk('perm_mcp_comment', 'mcp__linear__create_comment'),
  mcpAsk('perm_mcp_comment', 'mcp__linear__create_comment', 'allow', 'auto'),
  mcpCall('toolu_mcp_comment', 'mcp__linear__create_comment', { issueId: 'LIN-482', body: 'Logs attached.' }),
  mcpResult('toolu_mcp_comment', 'Comment added'),
  ev('sdk', {
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'Filed **LIN-482**: `/api/sessions` hits the function timeout on fra1.' }] },
  }),
  ev('sdk', { type: 'result', subtype: 'success', is_error: false, duration_ms: 31_400, total_cost_usd: 0.07 }),
];

const TASK_MAP = { id: 'bg_fx_map', type: 'local_agent', description: 'Map composer column code' };
const TASK_DEV = { id: 'bg_fx_dev', type: 'local_bash', description: 'Start the web dev server' };
const TASK_REVIEW = { id: 'bg_fx_review', type: 'local_agent', description: 'Review ask card diff' };

/** A settled session with work still running. Not in ALL_SESSIONS: only the composer's stories use it. */
export const SESSION_TASKS: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-tasks',
  name: 'Background task UI in Composer',
  backgroundTasks: [TASK_MAP, TASK_DEV, TASK_REVIEW],
};

/** One task beside a running turn. */
export const SESSION_TASK_RUNNING: SessionMeta = {
  ...SESSION_RUNNING,
  id: 'kubi-session-task-running',
  name: 'Background task UI in Composer',
  backgroundTasks: [TASK_MAP],
};

/** A task's launch and start, `minutes` before now: the rows show how long it has been running. */
const taskLaunch = (
  task: { id: string; type: string },
  name: string,
  input: Record<string, unknown>,
  text: string,
  minutes: number,
): TranscriptEvent[] => {
  const at = Date.now() - minutes * 60_000;
  const toolUseId = `toolu_${task.id}`;
  return [
    ev('sdk', { type: 'assistant', message: { content: [{ type: 'text', text }, { type: 'tool_use', id: toolUseId, name, input }] } }, at),
    ev(
      'sdk',
      {
        type: 'system',
        subtype: 'task_started',
        task_id: task.id,
        task_type: task.type,
        tool_use_id: toolUseId,
        ...(input.subagent_type ? { subagent_type: input.subagent_type, prompt: input.prompt } : {}),
      },
      at,
    ),
  ];
};

const TASK_MAP_EVENTS = taskLaunch(
  TASK_MAP,
  'Agent',
  { subagent_type: 'Explore', description: TASK_MAP.description, prompt: 'Find what renders between the transcript and the composer, and in which order.' },
  'Mapping the composer column first, so the new row lands in the right place.',
  12,
);

export const TASKS_EVENTS: TranscriptEvent[] = [
  ev('user', { text: 'Background tasks should feel like part of the composer.' }),
  ...TASK_MAP_EVENTS,
  ...taskLaunch(TASK_DEV, 'Bash', { command: 'npm run dev -w web', description: TASK_DEV.description }, 'Starting the dev server to look at it live.', 4),
  ...taskLaunch(
    TASK_REVIEW,
    'Agent',
    { subagent_type: 'caveman:cavecrew-reviewer', description: TASK_REVIEW.description, prompt: 'Review the ask card diff for regressions.' },
    'A second pair of eyes on the ask cards meanwhile.',
    1,
  ),
];

export const ALL_TRANSCRIPTS: Record<string, TranscriptEvent[]> = {
  [SESSION_IDLE.id]: CONVERSATION_EVENTS,
  [SESSION_RUNNING.id]: RUNNING_EVENTS,
  [SESSION_WAITING.id]: WAITING_EVENTS,
  [SESSION_FAILED.id]: FAILED_EVENTS,
  [SESSION_MCP.id]: MCP_EVENTS,
  [SESSION_TASKS.id]: TASKS_EVENTS,
  [SESSION_TASK_RUNNING.id]: TASK_MAP_EVENTS,
};

// ---------------------------------------------------------------------------
// The shell: a connected machine, its projects, the header's account and usage
// ---------------------------------------------------------------------------

/** The signed-in user — not Ada, who stays the collaborator in the transcripts above. */
export const OWNER = { userId: 'user_fixture_owner', name: 'Sam Okafor', email: 'sam@example.com', imageUrl: null };

export const GRACE = { userId: 'user_fixture_grace', email: 'grace@example.com', name: 'Grace Hopper', imageUrl: null };
export const LINUS = { userId: 'user_fixture_linus', email: 'linus@example.com', name: 'Linus Park', imageUrl: null };

export const DEVICE_ID = 'device-fixture-studio';
export const DEVICE_MINI = 'device-fixture-mini';
const DEVICE_SHARED = 'device-fixture-grace';

const KUBI_CWD = '/Users/dev/projects/kubi';
const SITE_CWD = '/Users/dev/projects/marketing-site';

/** Ahead, so the report stays fresh while a canvas is open: the app believes `online` from a fresh one only. */
const SEEN_NOW = new Date(Date.now() + 30 * 86_400_000).toISOString();

/**
 * Paired machines, as storage lists them (read by MachineSwitcher and SessionView's share title).
 * Last seen counts from now rather than from T0: the app says how long ago it was.
 */
export const FIXTURE_DEVICES = [
  {
    id: DEVICE_ID,
    name: 'Sam’s MacBook Pro',
    platform: 'darwin',
    lastSeenAt: SEEN_NOW,
    online: true,
  },
  {
    id: DEVICE_MINI,
    name: 'Build Mac mini',
    platform: 'darwin',
    lastSeenAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    online: false,
  },
  {
    id: DEVICE_SHARED,
    name: 'Grace’s iMac',
    platform: 'darwin',
    lastSeenAt: SEEN_NOW,
    online: true,
    shared: true,
    scope: 'machine' as const,
    ownerProfile: GRACE,
  },
];

export const FIXTURE_PROJECTS = [
  {
    path: CWD,
    worktrees: [{ path: `${CWD}-wt/relay-retry`, branch: 'relay-retry', baseRef: 'main', createdByLines: true as const }],
  },
  { path: KUBI_CWD },
  { path: SITE_CWD },
];

export const RECENT_DIRS = [CWD, KUBI_CWD, SITE_CWD, '/Users/dev/projects/dotfiles', '/Users/dev/scratch/prisma-repro'];

/** A session in another tab that needs the user, so that tab carries a status dot. */
export const SESSION_OTHER_PROJECT: SessionMeta = {
  ...SESSION_WAITING,
  id: 'kubi-session-other-project',
  name: 'Fix grid track resize',
  cwd: KUBI_CWD,
};

export const SESSION_ARCHIVED: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-archived',
  name: 'Spike: SSE instead of WebSocket',
  createdAt: T0 - 86_400_000,
  archived: true,
};

/** A run of the three-step "Plan, build, review" workflow, on its second step. */
export const SESSION_WORKFLOW: SessionMeta = {
  ...SESSION_RUNNING,
  id: 'kubi-session-workflow',
  name: 'Offline queue for prompts',
  workflow: {
    workflowId: 'wf_fixture_pbr',
    stepIndex: 1,
    stepStatuses: ['done', 'running', 'pending'],
    started: true,
    task: 'Hold prompts typed while the link is down and send them on reconnect.',
    stepCostsUsd: [0.38],
    stepDurationsMs: [212_000],
    def: {
      id: 'wf_fixture_pbr',
      name: 'Plan, build, review',
      steps: [
        {
          name: 'Plan',
          promptTemplate: 'Read the code involved and write a plan for: {{task}}',
          model: 'claude-opus-5-5',
          permissionMode: 'plan',
          autoAdvance: false,
          freshStart: false,
          outputName: 'plan',
        },
        {
          name: 'Build',
          promptTemplate: 'Implement the approved plan:\n\n{{plan}}',
          model: 'claude-sonnet-5-5',
          permissionMode: 'acceptEdits',
          autoAdvance: true,
          freshStart: false,
        },
        {
          name: 'Review',
          promptTemplate: 'Review the diff for bugs and missing tests.',
          model: 'gpt-6-sol',
          permissionMode: 'default',
          autoAdvance: false,
          freshStart: true,
        },
      ],
    },
  },
};

/** Six steps on three models, the shape of a workflow run every day. */
export const WORKFLOW_IMPLEMENT: WorkflowDef = {
  id: 'wf_fixture_implement',
  name: 'Implement',
  steps: (
    [
      ['Context Agent', 'claude-sonnet-5-5', true],
      ['Planning Agent', 'claude-opus-5-5', false],
      ['Implementation Agent', 'claude-opus-5-5', false],
      ['Documentation Agent', 'claude-haiku-5-5', true],
      ['Changelog Agent', 'claude-opus-5-5', false],
      ['Commit Agent', 'claude-haiku-5-5', true],
    ] as const
  ).map(([name, model, autoAdvance]) => ({
    name,
    promptTemplate: `${name}: {{task}}`,
    model,
    permissionMode: 'default' as const,
    autoAdvance,
    freshStart: false,
  })),
};

/** Sessions the shell adds to the session-surface fixtures above. */
export const SHELL_SESSIONS = [SESSION_OTHER_PROJECT, SESSION_ARCHIVED, SESSION_WORKFLOW];

export const SHELL_TRANSCRIPTS: Record<string, TranscriptEvent[]> = {
  [SESSION_WORKFLOW.id]: RUNNING_EVENTS,
  [SESSION_OTHER_PROJECT.id]: WAITING_EVENTS,
  [SESSION_ARCHIVED.id]: CONVERSATION_EVENTS,
};

const HOUR = 3_600_000;

/** From now, not from T0: a limit whose reset has passed is drawn as an old reading. */
const resetsIn = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

export const CLAUDE_USAGE = {
  windows: [
    { id: 'five_hour', utilization: 34, resetsAt: resetsIn(3.2) },
    { id: 'seven_day', utilization: 61, resetsAt: resetsIn(53) },
  ],
  fetchedAt: Date.now() - 60_000,
  plan: 'Max',
  credits: { enabled: true, unlimited: true },
};

export const CLAUDE_USAGE_NEAR_LIMIT = {
  ...CLAUDE_USAGE,
  windows: [
    { id: 'five_hour', utilization: 34, resetsAt: resetsIn(3.2) },
    { id: 'seven_day', utilization: 88, resetsAt: resetsIn(53) },
  ],
};

export const OPENAI_USAGE = {
  windows: [
    { id: 'primary', label: '5-hour limit', utilization: 12, resetsAt: resetsIn(4.7) },
    { id: 'secondary', label: 'Weekly limit', utilization: 27, resetsAt: resetsIn(122) },
  ],
  fetchedAt: Date.now() - 60_000,
  plan: 'Pro',
};

export const OPENAI_USAGE_AT_LIMIT = {
  ...OPENAI_USAGE,
  windows: [{ ...OPENAI_USAGE.windows[0], utilization: 100, resetsAt: resetsIn(0.7) }, OPENAI_USAGE.windows[1]],
  limitReached: true,
  resetCreditsAvailable: 1,
  resetCreditsApplicable: 1,
};

/** Spend by model id: retired models, and a dated snapshot of one that is also there undated. */
export const COST_BY_MODEL = {
  'claude-opus-5-5': { costUsd: 8412.6, tokens: 19_100_000_000, turns: 4120 },
  'claude-sonnet-5-5': { costUsd: 702.94, tokens: 1_230_000_000, turns: 812 },
  'claude-sonnet-5-5-20261001': { costUsd: 41.3, tokens: 88_000_000, turns: 52 },
  'claude-haiku-5-5': { costUsd: 231.07, tokens: 1_940_000_000, turns: 1904 },
  'gpt-6-sol': { costUsd: 171.2, tokens: 402_100_000, turns: 240 },
};

export const CLAUDE_AUTH = { loggedIn: true, account: { email: OWNER.email } };
export const OPENAI_AUTH = { loggedIn: true, account: { email: OWNER.email } };

/** The user's MCP connections: four services with their own starters, a fifth, and a local server Lines does not know. */
export const MCP_CONNECTIONS: McpConnection[] = [
  { id: 'mcp_fx_linear', name: 'linear', transport: 'http', url: 'https://mcp.linear.app/mcp', enabled: true },
  { id: 'mcp_fx_slack', name: 'slack', transport: 'http', url: 'https://mcp.slack.com/mcp', enabled: true },
  { id: 'mcp_fx_figma', name: 'figma', transport: 'http', url: 'https://mcp.figma.com/mcp', enabled: true },
  { id: 'mcp_fx_vercel', name: 'vercel', transport: 'http', url: 'https://mcp.vercel.com', enabled: true },
  { id: 'mcp_fx_clerk', name: 'clerk', transport: 'http', url: 'https://mcp.clerk.com/mcp', enabled: true },
  { id: 'mcp_fx_tracker', name: 'my_tracker', transport: 'stdio', command: 'npx', args: ['tracker-mcp'], enabled: true },
];

/** The primary machine's slice: linked, bootstrapped, healthy, on this computer. */
export const MACHINE_SLICE = {
  deviceId: DEVICE_ID,
  scope: 'owner' as const,
  connectionStatus: 'connected' as const,
  machineOffline: false,
  bootstrapped: true,
  worker: { connected: true, version: '0.1.24' },
  storage: { available: true },
  update: null,
  bridge: { version: '0.1.24', appProtocol: 6 },
  claudeCli: null,
  codexCli: null,
  whisper: null,
  ownerProfile: null,
  local: true,
  encrypted: true,
  push: false,
  settings: null,
  view: {
    projects: FIXTURE_PROJECTS,
    projectKeys: {},
    recentDirs: RECENT_DIRS,
    workflows: [],
    sharedWorkflows: [],
    steps: [],
    sharedSteps: [],
    pinnedSteps: [],
    recipes: [],
    sharedRecipes: [],
    recipeStats: {},
    models: FIXTURE_MODELS,
    usage: CLAUDE_USAGE,
    openaiUsage: OPENAI_USAGE,
    auth: CLAUDE_AUTH,
    openaiAuth: OPENAI_AUTH,
    access: null,
    guardAllowlist: [],
    guardReview: null,
    memoryReview: null,
    mcpConnections: [],
    mcpReview: null,
  },
};

/** Who else is looking at the idle session: Grace is typing, Linus is reading. */
export const PRESENCE = {
  [SESSION_IDLE.id]: [
    { userId: GRACE.userId, connId: 'conn-grace', profile: GRACE, viewing: true, focused: true, lastSeenAt: T0 + 590_000 },
    { userId: LINUS.userId, connId: 'conn-linus', profile: LINUS, viewing: true, focused: false, lastSeenAt: T0 + 580_000 },
  ],
};

/**
 * The connected shell, as the store holds it after `hello`: one machine linked
 * and healthy, the Lines project open, the idle session selected. The banner
 * fields are the healthy defaults; stories override them per instance through
 * `parameters.store` (see kubi.config).
 */
export const SHELL_STATE = {
  primaryDeviceId: DEVICE_ID,
  machines: { [DEVICE_ID]: MACHINE_SLICE },
  // Every fixture session is stamped to this machine, as `hello` stamps them.
  sessionMachine: Object.fromEntries([...ALL_SESSIONS, ...SHELL_SESSIONS].map((s) => [s.id, DEVICE_ID])),
  machineOffline: false,
  projects: FIXTURE_PROJECTS,
  projectKeys: {},
  recentDirs: RECENT_DIRS,
  activeProject: CWD,
  selectedSessionId: SESSION_IDLE.id,
  presence: PRESENCE,
  usage: CLAUDE_USAGE,
  openaiUsage: OPENAI_USAGE,
  auth: CLAUDE_AUTH,
  openaiAuth: OPENAI_AUTH,
  workerStatus: { connected: true, version: '0.1.24' },
  storageStatus: { available: true },
  updateStatus: null,
  bridge: { version: '0.1.24', appProtocol: 6 },
  protocolSkew: false,
};

/** Search results for "backoff", as the bridge answers a sidebar search. */
export const SEARCH_RESULTS = {
  sessions: [
    {
      sessionId: SESSION_IDLE.id,
      matches: [
        { seq: 2, text: 'The relay reconnect backoff never resets after a 1008 close.', start: 20, end: 27 },
        { seq: 8, text: 'Done. The reconnect backoff now caps at 30 s; both backoff tests pass.', start: 20, end: 27 },
      ],
    },
    {
      sessionId: SESSION_RUNNING.id,
      matches: [{ seq: 3, text: 'Looking at how backoff is reset after a successful dial.', start: 15, end: 22 }],
    },
  ],
};
