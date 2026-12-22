import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storedMcpConnection } from './mcpConnectionRows.ts';

const ROW = { id: 'c1', name: 'figma', transport: 'http', enabled: true, url: 'https://mcp.figma.com/mcp' };

test('an OAuth client keeps its ID and port, and nothing else', () => {
  const oauth = { clientId: 'app', callbackPort: 3118 };
  assert.deepEqual(storedMcpConnection({ ...ROW, oauth: { ...oauth, clientSecret: 'cs-CANARY' } }), { ...ROW, oauth });
});

test('a row without a usable OAuth client gets no oauth field, so its signature still verifies', () => {
  assert.deepEqual(storedMcpConnection(ROW), ROW);
  for (const oauth of [null, 'app', {}, { clientId: 'app' }, { clientId: 1, callbackPort: 3118 }]) {
    assert.deepEqual(storedMcpConnection({ ...ROW, oauth }), ROW, JSON.stringify(oauth));
  }
});

test('credential values are dropped and env names kept', () => {
  const stored = storedMcpConnection({
    ...ROW,
    transport: 'stdio',
    env: { API_KEY: 'sk-CANARY' },
    headers: { Authorization: 'sk-CANARY' },
  });
  assert.deepEqual(stored?.envKeys, ['API_KEY']);
  assert.equal(JSON.stringify(stored).includes('CANARY'), false);
});

test('something that is not a connection is refused', () => {
  for (const raw of [null, 'x', {}, { ...ROW, id: 1 }, { ...ROW, transport: 'ws' }]) {
    assert.equal(storedMcpConnection(raw), null);
  }
});
