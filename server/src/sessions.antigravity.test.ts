import test from 'node:test';
import assert from 'node:assert/strict';
import { providerForModel, capabilitiesFor, equivalentModel } from '@lines/shared';

test('a Gemini session can do what the other engines can, and reports no cost', () => {
  const provider = providerForModel('agy:gemini-helium');
  assert.equal(provider, 'antigravity');
  const caps = capabilitiesFor(provider);
  for (const can of ['planMode', 'approvals', 'interject', 'compact', 'rewind', 'contextWindow'] as const) assert.equal(caps[can], true, can);
  assert.equal(caps.cost, false);
  assert.equal(equivalentModel('claude-opus-5-6', provider), 'agy:gemini-helium');
});

import { mkdtempSync, realpathSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { SessionManager } from './sessions.ts';
import { createStore } from './store.ts';
import { GuardAllowlist } from './autoGuard.ts';
import type { WorkerClient } from './workerClient.ts';

test('Gemini Design uses the same safe proposal boundary as Claude', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'agy-design-')));
  const cwd = join(root, 'project');
  const folder = join(cwd, '.kubi/proposals/demo');
  mkdirSync(folder, { recursive: true });
  symlinkSync(root, join(folder, 'outside'));
  writeFileSync(
    join(root, 'sessions.json'),
    JSON.stringify([
      {
        id: 'design',
        cwd,
        name: 'test',
        status: 'idle',
        model: 'agy:gemini-4-hydrogen',
        permissionMode: 'plan',
        planDesign: true,
        createdAt: 1,
      },
    ])
  );
  const store = createStore(root);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  assert.equal(sessions.setModel('design', 'agy:gemini-4-hydrogen', 'claude-opus-5-5').ok, false);
  assert.equal(sessions.get('design')?.modelVersion, undefined);
  let answer = '';
  sessions.attachWorker({
    rpcResult: (_id: string, result: { behavior: string }) => {
      answer = result.behavior;
    },
  } as unknown as WorkerClient);
  /** What the bridge answers a call with, or 'card' while the user is being asked. */
  async function check(toolName: string, input: Record<string, unknown>) {
    answer = '';
    void sessions.handleWorkerRpc({ id: randomUUID(), sessionId: 'design', kind: 'canUseTool', resend: false, payload: { toolName, input, toolUseId: 'agy_1' } });
    for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 1));
    return answer || 'card';
  }
  const write = (file_path: string, content = 'export const Demo = 1') => check('Write', { file_path, content });
  assert.equal(await write(join(folder, 'Test.tsx')), 'allow');
  assert.equal(await write(join(cwd, 'App.tsx')), 'deny');
  assert.equal(await write(join(folder, 'outside/Bad.tsx')), 'deny');
  assert.equal(await write(join(folder, 'Test.tsx'), 'export const x = process.env.HOME'), 'card', 'the user is told why, as on Claude');
  sessions.get('design')!.planDesign = false;
  assert.equal(await write(join(cwd, 'App.tsx')), 'deny', 'and planning changes no file either');
  const snaps = store.loadTranscript('design').filter((e) => e.kind === 'file-snapshot');
  assert.equal(snaps.length, 5, 'what each file held is kept for its diff');
});
