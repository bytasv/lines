import test from 'node:test';
import assert from 'node:assert/strict';
import { providerForModel, capabilitiesFor, equivalentModel } from '@lines/shared';

test('Gemini sessions use ACP and cannot rewind or steer', () => {
  const provider = providerForModel('agy:gemini-helium');
  assert.equal(provider, 'antigravity');
  const capabilities = capabilitiesFor(provider);
  assert.equal(capabilities.planMode, true);
  assert.equal(capabilities.approvals, true);
  assert.equal(capabilities.interject, false);
  assert.equal(capabilities.rewind, false);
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
  async function check(toolName: string, tool: string, input: Record<string, unknown>) {
    answer = '';
    await sessions.handleWorkerRpc({
      id: randomUUID(),
      sessionId: 'design',
      kind: 'canUseTool',
      resend: false,
      payload: { toolName, input: { tool, input } },
    });
    return answer;
  }
  const write = (file_path: string, content = 'export const Demo = 1') =>
    check('AntigravityDesignFile', 'Write', { file_path, content });
  assert.equal(await write(join(folder, 'Test.tsx')), 'allow');
  assert.equal(await write(join(cwd, 'App.tsx')), 'deny');
  assert.equal(await write(join(folder, 'outside/Bad.tsx')), 'deny');
  assert.equal(await write(join(folder, 'Test.tsx'), 'export const x = process.env.HOME'), 'deny');
  assert.equal(await check('AntigravityLinesTool', 'list_components', {}), 'allow');
  assert.equal(await check('AntigravityLinesTool', 'render_design', {}), 'allow');
  assert.equal(await check('AntigravityLinesTool', 'unknown', {}), 'deny');
  sessions.get('design')!.planDesign = false;
  assert.equal(await write(join(folder, 'Test.tsx')), 'deny');
  assert.equal(await check('AntigravityLinesTool', 'render_design', {}), 'deny');
});
