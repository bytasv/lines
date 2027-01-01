import test from 'node:test';
import assert from 'node:assert/strict';
import { acpServers } from './antigravityAcp.ts';

test('session MCP configuration preserves arguments and rejects unsupported transport', () => {
  assert.deepEqual(acpServers({ example: { command: 'node', args: ['script'], env: { MODE: 'test' } } }), [
    { name: 'example', command: 'node', args: ['script'], env: [{ name: 'MODE', value: 'test' }] },
  ]);
  assert.throws(() => acpServers({ example: { type: 'sse' } }));
});
