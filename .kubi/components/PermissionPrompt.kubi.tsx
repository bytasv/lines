import { PermissionPrompt } from '../../web/src/components/PermissionPrompt';
import { PERMISSION_CASES, PLAN_CASES, askProps, withAskCase, type AskCase } from '../askCases';
import { ASK_SURFACE_ARG_TYPES, withAskSurface, type AskSurfaceArgs } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import { PENDING_BASH, SESSION_WAITING } from '../fixtures';

const CASES: Record<string, AskCase> = { ...PERMISSION_CASES, ...PLAN_CASES };
type Props = React.ComponentProps<typeof PermissionPrompt>;

/**
 * The permission card the transcript shows when the agent asks to run a tool.
 * One component, several faces: the tool name picks the body (command, edit
 * diff, MCP connection, plan review) and `resolution` turns a pending card into
 * its collapsed, button-less record. The agent's name comes from the seeded
 * session store, so `sessionId` must be one of the fixture sessions.
 *
 * `ask` names a state in askCases.tsx, session and guest grant included; without
 * one the props below stand as they are.
 */
export default {
  component: PermissionPrompt,
  // On a phone it is the card docked above the composer: its row in the transcript is empty there.
  render: ({ ask, ...props }: Props & AskSurfaceArgs & { ask?: string }) => (
    <PermissionPrompt
      {...props}
      {...(ask && CASES[ask] ? askProps(CASES[ask]) : {})}
      docked={props.phone ? { more: 0 } : undefined}
    />
  ),
  title: 'Transcript/PermissionPrompt',
  argTypes: {
    sessionId: { type: 'string' },
    data: { type: 'object' },
    resolution: { type: 'enum', options: ['allow', 'deny', 'expired'] },
    ask: { type: 'string', description: `A state from askCases.tsx: ${Object.keys(CASES).join(', ')}` },
    ...ASK_SURFACE_ARG_TYPES,
  },
  args: {
    sessionId: SESSION_WAITING.id,
    data: { ...PENDING_BASH, alwaysAllowEntry: { tool: 'Bash', prefix: 'npx prisma' } },
  },
  decorators: [
    withSessionStore,
    (Story: React.ComponentType, context?: { args?: { ask?: string } }) => (
      <div style={{ maxWidth: context?.args?.ask ? undefined : 720 }}>
        <Story />
      </div>
    ),
    withAskCase(CASES),
    withAskSurface(16),
  ],
};

export const PendingCommand = {};

export const PendingEdit = {
  args: {
    data: {
      requestId: 'perm_fx_edit',
      toolName: 'Edit',
      input: {
        file_path: 'web/src/lib/backoff.ts',
        old_string: '  return Math.min(1000 * 2 ** attempt, 60_000);',
        new_string:
          '  const capped = Math.min(1000 * 2 ** attempt, 30_000);\n  return capped / 2 + Math.random() * (capped / 2);',
      },
    },
  },
};

export const ConnectMcpServer = {
  args: {
    data: {
      requestId: 'perm_fx_mcp',
      toolName: 'mcp__lines__add_mcp_connection',
      input: {
        name: 'linear',
        transport: 'http',
        url: 'https://mcp.linear.app/mcp',
        source: 'https://linear.app/docs/mcp',
      },
      vetting: {
        level: 'known',
        reason: 'linear.app is the vendor’s own domain and matches the cited docs.',
        source: 'https://linear.app/docs/mcp',
      },
    },
  },
};

export const PlanReview = {
  args: {
    data: {
      requestId: 'perm_fx_plan',
      toolName: 'ExitPlanMode',
      input: {
        plan:
          '## Cap relay reconnect backoff\n\n1. Cap `nextDelay` at 30 s in `web/src/lib/backoff.ts`.\n2. Add equal jitter so tabs do not reconnect in lockstep.\n3. Reset the attempt counter on a clean `hello`.\n4. Cover the 1008 close path with fake-timer tests.',
      },
    },
  },
};

export const Denied = {
  args: {
    resolution: 'deny',
    data: { ...PENDING_BASH, denyMessage: 'Not against the shared database — use the local one.' },
  },
};

// The states of the real card, one word each (askCases.tsx). `phone: true` and `scheme: 'light'` go
// with any of them.
export const Routine = { args: { ask: 'routine' } };
export const Flagged = { args: { ask: 'flagged' } };
export const FlaggedNoAlways = { args: { ask: 'noAlways' } };
export const JudgeUnsure = { args: { ask: 'judge' } };
export const DeleteStep = { args: { ask: 'deleteStep' } };
export const DeleteFiles = { args: { ask: 'deleteFiles' } };
export const PlanModeRead = { args: { ask: 'planRead' } };
export const Edit = { args: { ask: 'edit' } };
export const EditOpened = { args: { ask: 'edit', press: ['Show change'] } };
export const WebPage = { args: { ask: 'web' } };
export const McpTool = { args: { ask: 'tool' } };
export const CreateWorkflow = { args: { ask: 'workflow' } };
export const ConnectUnknownServer = { args: { ask: 'connect' } };
export const Authorize = { args: { ask: 'authorize' } };
export const StartSession = { args: { ask: 'startSession' } };
export const StartSessionBrowse = { args: { ask: 'startSession', press: ['Browse all'] } };
export const StartSessionNoWorkflows = { args: { ask: 'startSessionChat' } };
export const StartSessionGuest = { args: { ask: 'startSessionGuest' } };
export const StartSessionDocked = { args: { ask: 'startSession', phone: true } };
export const LogStartedWorkflow = { args: { ask: 'startedWorkflow' } };
export const LogStartedChat = { args: { ask: 'startedChat' } };
export const LogContinuedHere = { args: { ask: 'continuedHere' } };
export const GuestPermission = { args: { ask: 'guest' } };
export const LogAllowed = { args: { ask: 'allowed' } };
export const LogAllowedOpened = { args: { ask: 'allowed', press: ['Apply pending'] } };
export const LogAllowedEdit = { args: { ask: 'allowedEdit' } };
export const LogDenied = { args: { ask: 'denied' } };
export const LogAutomatic = { args: { ask: 'automatic' } };
export const LogExpired = { args: { ask: 'expired' } };
export const DockedFlagged = { args: { ask: 'flagged', phone: true } };

export const PlanCard = { args: { ask: 'plan' } };
export const PlanCardComments = { args: { ask: 'planComments' } };
export const PlanCardGuest = { args: { ask: 'planGuest' } };
export const PlanFullScreen = { args: { ask: 'planFull', frameHeight: 620, press: ['Full screen'] } };
export const PlanLogApproved = { args: { ask: 'planApproved' } };
export const PlanLogKept = { args: { ask: 'planKept' } };
export const PlanLogDeclined = { args: { ask: 'planDeclined' } };
export const PlanLogExpired = { args: { ask: 'planExpired' } };
