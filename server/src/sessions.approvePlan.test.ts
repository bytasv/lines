import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  declinePlanReason,
  keepPlanningReason,
  type PermissionMode,
  type PlanComment,
  type SessionMeta,
  type SessionStatus,
  type TranscriptEvent,
  type WorkflowState,
} from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { answeredPlanOpen, PLAN_DESIGN_PROMPT, PLAN_TALK_KUBI_RULE, PLAN_TALK_PROMPT, SessionManager, withoutPlanTalk } from './sessions.ts';
import { createStore } from './store.ts';
import { WorkflowEngine } from './workflows.ts';

/** Approving a plan after a message has already answered its card ("keep planning"). */

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-approve-plan-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const NOTES: PlanComment[] = [{ id: 'a', quote: 'step 3', note: 'add a rollback' }];

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown) => ({ seq: seq++, ts: 0, kind, data }) as TranscriptEvent;
const plan = (requestId: string) =>
  ev('permission', { requestId, toolName: 'ExitPlanMode', input: { plan: `# ${requestId}` } });
const kept = (requestId: string, denyMessage = keepPlanningReason('why step 3?')) =>
  ev('permission', { requestId, toolName: '', input: {}, resolution: 'deny', resolvedBy: 'plan-reply', denyMessage });

function harness(
  opts: {
    events?: TranscriptEvent[];
    mode?: PermissionMode;
    status?: SessionStatus;
    planDesign?: boolean;
    model?: string;
    step?: Partial<WorkflowState>;
  } = {},
) {
  // Not under `tmp`: the store still saves once the last test has ended.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-approve-plan-store-'));
  const meta = {
    id: 's1',
    name: 's1',
    cwd: tmp,
    model: opts.model ?? 'claude-opus-5-5',
    permissionMode: opts.mode ?? 'plan',
    status: opts.status ?? 'idle',
    createdAt: 1,
    ...(opts.planDesign ? { planDesign: true } : {}),
    ...(opts.step
      ? {
          workflow: {
            workflowId: 'wf1',
            started: true,
            stepIndex: 0,
            stepStatuses: ['waiting-approval', 'pending'],
            stepPermissionMode: 'plan',
            ...opts.step,
          },
        }
      : {}),
  } as SessionMeta;
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta]));
  fs.writeFileSync(
    path.join(root, 'workflows.json'),
    JSON.stringify([
      {
        id: 'wf1',
        name: 'wf',
        createdAt: 1,
        steps: [0, 1].map((n) => ({
          id: `st${n}`,
          name: `Step ${n}`,
          promptTemplate: `do step ${n}`,
          permissionMode: n === 0 ? 'plan' : 'auto',
          autoAdvance: false,
        })),
      },
    ]),
  );
  fs.mkdirSync(path.join(root, 'transcripts'), { recursive: true });
  const events = opts.events ?? [plan('p1'), kept('p1')];
  fs.writeFileSync(path.join(root, 'transcripts', 's1.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const modePushes: string[] = [];
  const answered: unknown[] = [];
  const pushed: unknown[] = [];
  sessions.attachWorker({
    push: (_id: string, message: unknown) => pushed.push(message),
    interrupt: () => {},
    close: () => {},
    setModel: () => {},
    setPermissionMode: (_id: string, mode: string) => modePushes.push(mode),
    rpcResult: (_id: string, result: unknown) => answered.push(result),
    linkOpen: true,
  } as never);
  const workflows = new WorkflowEngine(store, sessions, () => {}, 'u1');
  sessions.onPlanApproved = (id, step, note) =>
    note ? workflows.approveWithNote(id, step, note.text, note.actor) : workflows.approve(id, step);
  const consolidate = sessions.consolidateStepOutput.bind(sessions);
  sessions.consolidateStepOutput = async () => 'the plan';
  const s1 = () => sessions.get('s1')!;
  // The status a load resets: this process holds the turn.
  s1().status = opts.status ?? 'idle';
  const approvals = () => store.loadTranscript('s1').filter((e) => e.kind === 'plan-approved');
  return { store, sessions, workflows, modePushes, answered, pushed, approvals, consolidate, s1 };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

test('a plan that still waits on its card is answered through the card', async () => {
  const h = harness({ events: [], status: 'running' });
  h.store.saveSettings({ quickReplies: false });
  void h.sessions.handleWorkerRpc({
    id: 'p1',
    sessionId: 's1',
    kind: 'canUseTool',
    resend: false,
    payload: { toolName: 'ExitPlanMode', input: { plan: '# p1' } },
  });
  await settle();
  assert.deepEqual(h.sessions.approvePlan('s1', 'p1', []), { ok: true });
  await settle();
  assert.equal((h.answered[0] as { behavior: string }).behavior, 'allow');
  assert.equal(h.s1().permissionMode, 'auto');
  assert.deepEqual(h.approvals(), [], 'the card has its own resolution');
});

test('the latest kept plan is approved: mode, event and a prompt with the comments', () => {
  const h = harness();
  const result = h.sessions.approvePlan('s1', 'p1', NOTES);
  assert.ok(result.ok && result.prompt);
  assert.match(result.prompt, /Proceed with the implementation now/);
  assert.match(result.prompt, /On "step 3": add a rollback/);
  assert.equal(h.s1().permissionMode, 'auto');
  assert.equal(h.modePushes.length, 1);
  assert.deepEqual(h.approvals().map((e) => e.data), [{ requestId: 'p1' }]);
});

test('the prompt names the plan file to read again', () => {
  const file = path.join(tmp, '.claude', 'plans', 'p.md');
  const h = harness({
    events: [
      ev('sdk', {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: file, content: '# p1' } }] },
      }),
      plan('p1'),
      kept('p1'),
    ],
  });
  const result = h.sessions.approvePlan('s1', 'p1', []);
  assert.ok(result.ok && result.prompt?.includes(`Re-read ${file}`), JSON.stringify(result));
});

test('anything but the newest kept plan of a planning session is refused', () => {
  const refused = (opts: Parameters<typeof harness>[0], why: RegExp, mayPrompt = true) => {
    const h = harness(opts);
    const result = h.sessions.approvePlan('s1', 'p1', [], undefined, mayPrompt);
    assert.ok(!result.ok, String(why));
    assert.match(result.reason, why);
    assert.deepEqual(h.modePushes, []);
  };
  refused({ events: [plan('p1'), kept('p1'), plan('p2')] }, /newer plan/);
  refused({ mode: 'auto' }, /left plan mode/);
  refused({ planDesign: true }, /Settle the design/);
  refused({ events: [plan('p1'), kept('p1'), ev('plan-approved', { requestId: 'p1' })] }, /already approved/);
  refused({ events: [plan('p1'), kept('p1', declinePlanReason('do X'))] }, /declined/);
  refused({ events: [plan('p1'), kept('p1'), ev('workflow', { stepIndex: 0, stepName: 'a', event: 'approved' })] }, /moved past/);
  refused({ events: [] }, /no longer there/);
  refused({}, /cannot approve/, false);
});

test('approving twice prompts once', () => {
  const h = harness();
  assert.equal(h.sessions.approvePlan('s1', 'p1', []).ok, true);
  assert.equal(h.sessions.approvePlan('s1', 'p1', []).ok, false);
  assert.equal(h.approvals().length, 1);
});

test('a parked plan step advances instead of implementing', async () => {
  const h = harness({ step: {}, status: 'waiting-approval' });
  assert.deepEqual(h.sessions.approvePlan('s1', 'p1', []), { ok: true });
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
});

test('comments on a parked plan step go into its conversation first, then it advances', async () => {
  const h = harness({ step: {}, status: 'waiting-approval' });
  assert.deepEqual(h.sessions.approvePlan('s1', 'p1', NOTES), { ok: true });
  assert.equal(h.s1().workflow?.stepStatuses[0], 'running');
  assert.equal(h.s1().workflow?.advanceOnComplete, true);
  const said = h.store.loadTranscript('s1').filter((e) => e.kind === 'user').at(-1)!.data as { text: string };
  assert.match(said.text, /Do not implement anything now/);
  assert.match(said.text, /add a rollback/);
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
});

test('a plan step still answering advances once its turn ends', async () => {
  const h = harness({ step: { stepStatuses: ['running', 'pending'] }, status: 'running' });
  h.s1().turnSource = 'workflow';
  assert.deepEqual(h.sessions.approvePlan('s1', 'p1', []), { ok: true });
  assert.equal(h.s1().workflow?.stepIndex, 0);
  assert.equal(h.s1().permissionMode, 'plan', 'the step stays read-only');
  h.sessions.handleWorkerEvent('s1', { type: 'result', subtype: 'success' });
  await settle();
  assert.equal(h.s1().workflow?.stepIndex, 1);
});

// Talking about a plan that is still open

const session = (extra: Partial<SessionMeta> = {}) => ({ id: 's1', permissionMode: 'plan', ...extra }) as SessionMeta;

test('answeredPlanOpen: only for the newest plan, kept, in a session still planning', () => {
  const p1 = [plan('p1'), kept('p1')];
  assert.equal(answeredPlanOpen(session(), p1), true);
  assert.equal(answeredPlanOpen(session(), [...p1, ev('user', { text: 'and why?' })]), true);
  assert.equal(answeredPlanOpen(session(), []), false);
  assert.equal(answeredPlanOpen(session(), [plan('p1')]), false, 'unanswered');
  assert.equal(answeredPlanOpen(session(), [...p1, plan('p2')]), false, 'a newer one is unanswered');
  assert.equal(answeredPlanOpen(session(), [...p1, plan('p2'), kept('p2')]), true);
  const allowed = ev('permission', { requestId: 'p1', toolName: '', input: {}, resolution: 'allow' });
  assert.equal(answeredPlanOpen(session(), [plan('p1'), allowed]), false, 'approved on its card');
  assert.equal(answeredPlanOpen(session(), [...p1, ev('plan-approved', { requestId: 'p1' })]), false, 'approved later');
  assert.equal(answeredPlanOpen(session(), [plan('p1'), kept('p1', declinePlanReason('do X'))]), false, 'declined');
  assert.equal(answeredPlanOpen(session({ permissionMode: 'auto' }), p1), false, 'left plan mode');
  assert.equal(answeredPlanOpen(session({ planDesign: true }), p1), false, 'designing');
});

const carriesNote = (message: unknown) =>
  (message as { message: { content: { text?: string }[] } }).message.content.some((b) => b.text?.startsWith(PLAN_TALK_PROMPT));

test('a prompt sent after a kept plan carries the note, and the transcript does not show it', () => {
  const h = harness();
  h.sessions.prompt('s1', 'will we keep Y?');
  assert.equal(h.pushed.length, 1);
  assert.equal(carriesNote(h.pushed[0]), true);
  assert.ok(JSON.stringify(h.pushed[0]).includes(JSON.stringify(PLAN_TALK_KUBI_RULE).slice(1, -1)), 'designing first has its card');
  const said = h.store.loadTranscript('s1').filter((e) => e.kind === 'user').at(-1)!;
  assert.equal((said.data as { text: string }).text, 'will we keep Y?');
  assert.ok(!JSON.stringify(said).includes('Lines: your latest plan'));
});

test('no note without an open plan, on a slash command, or while designing', () => {
  const push = (opts: Parameters<typeof harness>[0], text = 'hi') => {
    const h = harness(opts);
    h.sessions.prompt('s1', text);
    assert.equal(h.pushed.length, 1);
    return h.pushed[0];
  };
  assert.equal(carriesNote(push({ events: [ev('user', { text: 'x' })] })), false);
  assert.equal(carriesNote(push({ mode: 'auto' })), false);
  assert.equal(carriesNote(push({}, '/context')), false);
  assert.equal(carriesNote(push({ planDesign: true })), false);
  assert.ok(!JSON.stringify(push({})).includes(JSON.stringify(PLAN_DESIGN_PROMPT).slice(1, -1)));
});

test('answered plans remain open for discussion across providers', () => {
  assert.equal(harness().sessions.hasAnsweredPlan('s1'), true);
  assert.equal(harness({ model: 'gpt-5.6-sol' }).sessions.hasAnsweredPlan('s1'), true);
  assert.equal(harness({ model: 'agy:gemini-helium' }).sessions.hasAnsweredPlan('s1'), true);
});

test('approving a kept plan sends its prompt without the note', () => {
  const h = harness();
  const result = h.sessions.approvePlan('s1', 'p1', []);
  assert.ok(result.ok && result.prompt);
  h.sessions.prompt('s1', result.prompt);
  assert.equal(carriesNote(h.pushed.at(-1)), false);
});

test('a plan step hands on its plan, not the answer given after it', async () => {
  const says = (block: Record<string, unknown>) => ev('sdk', { type: 'assistant', message: { content: [block] } });
  const h = harness({
    step: {},
    status: 'waiting-approval',
    events: [
      ev('workflow', { stepIndex: 0, stepName: 'Step 0', event: 'started' }),
      ev('user', { text: 'plan it' }),
      says({ type: 'tool_use', id: 't1', name: 'ExitPlanMode', input: { plan: '# The plan' } }),
      plan('p1'),
      kept('p1'),
      says({ type: 'text', text: 'Step 3 is there because of X.' }),
      ev('user', { text: 'and Y?' }),
      says({ type: 'text', text: 'Y stays.' }),
    ],
  });
  const asked: string[] = [];
  h.sessions.helper = (async (request) => {
    asked.push(request.prompt);
    return null;
  }) as SessionManager['helper'];
  assert.equal(await h.consolidate('s1', 0), '# The plan');
  assert.deepEqual(asked, [], 'nothing to fold together');
});

test('withoutPlanTalk keeps the comments of an approval, and turns with no plan', () => {
  const notes = { user: 'The user approved this plan. Do not implement anything now — end your turn. The workflow will proceed to the next step.\n\n1. x' };
  const planned = { user: 'plan it', plan: true as const };
  assert.deepEqual(withoutPlanTalk([planned, { user: 'why?' }, notes]), [planned, notes]);
  assert.deepEqual(withoutPlanTalk([{ user: 'a' }, { user: 'b' }]), [{ user: 'a' }, { user: 'b' }]);
});
