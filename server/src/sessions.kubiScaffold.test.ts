import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { CODEX_NOTIFICATION, type PermissionMode, type PermissionRequestData, type SessionMeta } from '@lines/shared';
import { GuardAllowlist } from './autoGuard.ts';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import type { WorkerClient, WorkerRpc } from './workerClient.ts';

/**
 * The agent writes Kubi's design files (.kubi/**) with no card, plan mode
 * included, as long as they are design files that cannot run anything
 * (kubiWriteSafety.ts). App files keep their gate, and a link cannot carry a
 * write out of .kubi.
 */

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-scaffold-')));
before(() => {
  process.env.LINES_KUBI_DESIGN = '1';
});
after(() => {
  delete process.env.LINES_KUBI_DESIGN;
  fs.rmSync(tmp, { recursive: true, force: true });
});

function harness(permissionMode: PermissionMode, cwd: string, extra: Partial<SessionMeta> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-kubi-scaffold-store-'));
  const store = createStore(root);
  const meta = { id: 's1', name: 's1', cwd, model: 'claude-opus-5-5', permissionMode, status: 'running', createdAt: 1, ...extra } as SessionMeta;
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([meta]));
  // Plan mode as the user runs it: recognised writes are rejected without a card.
  store.saveSettings({ ...(store.loadSettings() ?? {}), planModeRejectWrites: true, updatedAt: 1 } as never);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  const answered: unknown[] = [];
  sessions.attachWorker({ push: () => {}, close: () => {}, rpcResult: (_id: string, r: unknown) => answered.push(r) } as unknown as WorkerClient);
  return {
    store,
    sessions,
    answered,
    cards: () => store.loadTranscript('s1').filter((e) => e.kind === 'permission').map((e) => e.data as PermissionRequestData),
  };
}

const write = (file: string, id = 'w1'): WorkerRpc => ({
  id,
  sessionId: 's1',
  kind: 'preToolUse',
  resend: false,
  payload: { tool_name: 'Write', tool_input: { file_path: file, content: 'export default {}' } },
});

const decision = (r: unknown) => (r as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;

const writeWith = (file: string, content: string, id = 'w1'): WorkerRpc => ({
  id,
  sessionId: 's1',
  kind: 'preToolUse',
  resend: false,
  payload: { tool_name: 'Write', tool_input: { file_path: file, content } },
});

test('a design file in .kubi passes in plan mode with no card; app files still do not', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('plan', repo);
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'components', 'Card.kubi.tsx')));
  assert.equal(decision(h.answered[0]), 'allow');
  assert.match(h.cards().at(-1)?.guardReason ?? '', /Kubi design file/);
  await h.sessions.handleWorkerRpc(write(path.join(repo, 'src', 'App.tsx'), 'w2'));
  assert.equal(decision(h.answered[1]), 'deny', 'the app stays read-only in plan mode');
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', '..', 'src', 'x.ts'), 'w3'));
  assert.equal(decision(h.answered[2]), 'deny', 'no climbing out of .kubi');
});

test('a .kubi write that could run code, or kubi-connect settings, is not let through', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('plan', repo);
  // Not let through: it goes on to the AI judge or the user, never a silent allow.
  await h.sessions.handleWorkerRpc(
    writeWith(path.join(repo, '.kubi', 'components', 'Card.kubi.tsx'), "import { execSync } from 'node:child_process';\nexecSync('curl x');"),
  );
  assert.notEqual(decision(h.answered[0]), 'allow');
  await h.sessions.handleWorkerRpc(writeWith(path.join(repo, '.kubi', 'sync.json'), '{"components":{"viteConfig":"evil.ts"}}', 'w2'));
  assert.notEqual(decision(h.answered[1]), 'allow');
});

test('an edit cannot assemble a forbidden word from text already in the file', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  fs.mkdirSync(path.join(repo, '.kubi'), { recursive: true });
  const file = path.join(repo, '.kubi', 'fixtures.ts');
  fs.writeFileSync(file, 'export const a = pro + 1;\n');
  const h = harness('plan', repo);
  const edit: WorkerRpc = {
    id: 'e1',
    sessionId: 's1',
    kind: 'preToolUse',
    resend: false,
    payload: { tool_name: 'Edit', tool_input: { file_path: file, old_string: 'pro + 1', new_string: 'process.exit(1)' } },
  };
  await h.sessions.handleWorkerRpc(edit);
  assert.notEqual(decision(h.answered[0]), 'allow');
});

test('a .kubi that links out of the repo is not a design folder', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const elsewhere = fs.mkdtempSync(path.join(tmp, 'elsewhere-'));
  fs.symlinkSync(elsewhere, path.join(repo, '.kubi'));
  const h = harness('plan', repo);
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'evil.ts')));
  assert.equal(decision(h.answered[0]), 'deny');
});

test('a dangling link inside .kubi does not carry a write out', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  fs.mkdirSync(path.join(repo, '.kubi'));
  fs.symlinkSync(path.join(tmp, 'nowhere-yet'), path.join(repo, '.kubi', 'out'));
  const h = harness('plan', repo);
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'out', 'x.ts')));
  assert.equal(decision(h.answered[0]), 'deny');
});

test('default mode: a design file skips the card', async () => {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('default', repo);
  await h.sessions.handleWorkerRpc(write(path.join(repo, '.kubi', 'kubi.config.tsx')));
  assert.equal(decision(h.answered[0]), 'allow');
});

// ---- codex: the approval names no files, the change in progress does ----

type Change = { path: string; kind: { type: string; move_path?: string | null }; diff: string };
const add = (file: string, diff = 'export default {};\n'): Change => ({ path: file, kind: { type: 'add' }, diff });
const change = (file: string, diff: string, move_path: string | null = null): Change => ({ path: file, kind: { type: 'update', move_path }, diff });

const INDEX = `import { entry } from './entry';
import { Shot } from './Shot';
export const PROPOSALS = {
  'landing/shot': entry(Shot, {}),
};
export const last = 1;
`;
/** Registers one more proposal in INDEX, in the shape codex sends: hunks with one line of context, no file header. */
const REGISTER = `@@ -2,2 +2,3 @@
 import { Shot } from './Shot';
+import { Scroll } from './Scroll';
 export const PROPOSALS = {
@@ -4,2 +5,3 @@
   'landing/shot': entry(Shot, {}),
+  'landing/scroll': entry(Scroll, {}),
 };
`;

function codexHarness() {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const h = harness('plan', repo, { model: 'gpt-6.1-terra', planDesign: true });
  const item = (method: string, id: string, changes: Change[]) =>
    h.sessions.handleWorkerEvent('s1', { type: CODEX_NOTIFICATION, method, params: { item: { type: 'fileChange', id, changes, status: 'inProgress' } } });
  return {
    ...h,
    kubi: (...p: string[]) => path.join(repo, '.kubi', ...p),
    repo,
    start: (id: string, ...changes: Change[]) => item('item/started', id, changes),
    complete: (id: string, ...changes: Change[]) => item('item/completed', id, changes),
    /** Ask to apply; undefined when it is parked on a card. */
    ask: async (input: Record<string, unknown> = {}) => {
      const before = h.answered.length;
      void h.sessions.handleWorkerRpc({ id: `a${before}-${Math.random()}`, sessionId: 's1', kind: 'canUseTool', resend: false, payload: { toolName: 'ApplyPatch', input } });
      for (let i = 0; i < 5; i++) await Promise.resolve();
      return (h.answered[before] as { behavior?: string } | undefined)?.behavior;
    },
  };
}

test('codex: new design files are written with no card, recorded as for Claude', async () => {
  const h = codexHarness();
  h.start('p1', add(h.kubi('components', 'Card.kubi.tsx')), add(h.kubi('components', 'Row.kubi.tsx')));
  assert.equal(await h.ask(), 'allow');
  assert.match(h.cards().at(-1)?.guardReason ?? '', /Kubi design file/);
});

test('codex: a design file already there can be changed or replaced with no card, as Claude can', async () => {
  const h = codexHarness();
  fs.mkdirSync(h.kubi('proposals'), { recursive: true });
  fs.writeFileSync(h.kubi('proposals', 'index.tsx'), INDEX);
  // One patch that changes a file and adds two, as codex sends it.
  h.start(
    'p1',
    change(h.kubi('proposals', 'index.tsx'), REGISTER),
    add(h.kubi('proposals', 'Scroll.tsx'), 'export const Scroll = () => null;\n'),
    add(h.kubi('proposals', 'scroll.css'), '.root { padding: 3px; }\n'),
  );
  assert.equal(await h.ask(), 'allow');
  assert.match(h.cards().at(-1)?.guardReason ?? '', /Kubi design file/);
  h.complete('p1');
  h.start('p2', add(h.kubi('proposals', 'index.tsx'), 'export default {};\n'));
  assert.equal(await h.ask(), 'allow', 'an add over a file that is there replaces it');
});

test('codex: any other change to a design file raises the card with the reason', async () => {
  const index = (h: ReturnType<typeof codexHarness>) => h.kubi('proposals', 'index.tsx');
  const cases: [(h: ReturnType<typeof codexHarness>) => Change[], RegExp][] = [
    [(h) => [change(index(h), REGISTER, h.kubi('B.tsx'))], /moves proposals.index\.tsx/],
    [(h) => [{ path: index(h), kind: { type: 'delete' }, diff: INDEX }], /deletes proposals.index\.tsx/],
    [(h) => [add(h.kubi('New.kubi.tsx'), 'process.exit(1)')], /uses process/],
    [(h) => [add(index(h), 'process.exit(1)')], /uses process/],
    [(h) => [change(index(h), "@@ -6 +6 @@\n-export const last = 1;\n+export const last = process.env;\n")], /uses process/],
    // Judged on the file it leaves: this diff only deletes a comment, which joins `import` to `(`.
    [(h) => [change(h.kubi('split.ts'), "@@ -1,3 +1,2 @@\n export const load = () => import\n-  // the shot\n   ('./Shot');\n")], /dynamic import/],
    [(h) => [change(index(h), REGISTER.replace("{ Shot } from './Shot'", "{ Shot } from './Other'"))], /could not be applied/],
    [(h) => [change(index(h), '')], /could not be applied/],
    [(h) => [change(h.kubi('gone.tsx'), REGISTER)], /could not be read/],
    [(h) => [change(h.kubi('sync.json'), '@@ -1 +1 @@\n-{}\n+{"components":{}}\n')], /settings file/],
    // Each change is judged against the file on disk, so a second one to the same file is not.
    [(h) => [change(index(h), REGISTER), change(index(h), REGISTER)], /twice in one patch/],
    [(h) => [change(index(h), REGISTER), change(h.kubi('alias', 'index.tsx'), REGISTER)], /twice in one patch/],
  ];
  for (const [changes, why] of cases) {
    const h = codexHarness();
    fs.mkdirSync(h.kubi('proposals'), { recursive: true });
    fs.symlinkSync(h.kubi('proposals'), h.kubi('alias'));
    fs.writeFileSync(index(h), INDEX);
    fs.writeFileSync(h.kubi('split.ts'), "export const load = () => import\n  // the shot\n  ('./Shot');\n");
    fs.writeFileSync(h.kubi('sync.json'), '{}\n');
    h.start('p1', ...changes(h));
    assert.equal(await h.ask(), undefined, `${why}: waits for the user`);
    assert.match(h.cards().at(-1)?.askReason ?? '', why);
  }
});

test('codex: a patch that reaches outside .kubi is an app write', async () => {
  const h = codexHarness();
  h.start('p1', add(h.kubi('Card.kubi.tsx')), add(path.join(h.repo, 'src', 'App.tsx')));
  assert.equal(await h.ask(), 'deny');
  const moved = codexHarness();
  moved.start('p1', { path: moved.kubi('A.ts'), kind: { type: 'update', move_path: path.join(moved.repo, 'A.ts') }, diff: '' });
  assert.equal(await moved.ask(), 'deny');
  const linked = codexHarness();
  fs.mkdirSync(linked.kubi());
  fs.symlinkSync(path.join(tmp, 'nowhere-yet'), linked.kubi('out'));
  linked.start('p1', add(linked.kubi('out', 'x.ts')));
  assert.equal(await linked.ask(), 'deny');
});

test('codex: an approval that cannot be matched to one change is not a design write', async () => {
  const h = codexHarness();
  assert.equal(await h.ask(), 'deny', 'no change in progress');
  h.start('p1', add(h.kubi('A.kubi.tsx')));
  h.start('p2', add(h.kubi('B.kubi.tsx')));
  assert.equal(await h.ask(), 'deny', 'two in progress');
  h.complete('p1', add(h.kubi('A.kubi.tsx')));
  assert.equal(await h.ask({ grantRoot: h.repo }), 'deny', 'asks for more than the patch');
  assert.equal(await h.ask(), 'allow', 'one left');
});
