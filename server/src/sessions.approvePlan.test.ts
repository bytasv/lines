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
import { SessionManager } from './sessions.ts';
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
    step?: Partial<WorkflowState>;
  } = {},
) {
  // Not under `tmp`: the store still saves once the last test has ended.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-approve-plan-store-'));
  const meta = {
    id: 's1',
    name: 's1',
    cwd: tmp,
    model: 'claude-opus-5-5',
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
  sessions.attachWorker({
    push: () => {},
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
  sessions.consolidateStepOutput = async () => 'the plan';
  const s1 = () => sessions.get('s1')!;
  // The status a load resets: this process holds the turn.
  s1().status = opts.status ?? 'idle';
  const approvals = () => store.loadTranscript('s1').filter((e) => e.kind === 'plan-approved');
  return { store, sessions, workflows, modePushes, answered, approvals, s1 };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

test('a plan that still waits on its card is answered through the card', async () => {
  const h = harness({ events: [], status: 'running' });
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
