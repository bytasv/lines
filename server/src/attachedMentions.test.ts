import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachedId, withAttachedWords } from '../../web/src/lib/attachedMentions.ts';

const png = (name: string, asset?: string) => ({ name, mediaType: 'image/png', ...(asset ? { asset } : {}) });
const range = (kind: string, id: string, label: string, expansion = '') => ({ kind, id, label, expansion });

test('attachments of one name are told apart', () => {
  const all = [png('image.png'), png('image.png'), png('x', 'as-1')];
  assert.deepEqual(all.map((_, i) => attachedId(all, i)), ['image.png#0', 'image.png#1', 'as-1']);
});

test('the agent hears which attachment a name is', () => {
  const said = withAttachedWords([range('file', 'a.ts', 'a.ts', '- File: a.ts'), range('attached', 'image.png#1', 'image.png'), range('asset', 'as-1', 'pines', '- Asset as-1')], [png('image.png'), png('image.png'), png('pines', 'as-1')]);
  assert.deepEqual(said.map((r) => r.expansion), ['- File: a.ts', '- "image.png": attachment 2 of 3 with this message (image/png)', '- "pines": attachment 3 of 3 with this message (image/png), asset as-1']);
});

test('one taken off since: an asset can still be opened, a file is gone', () => {
  const said = withAttachedWords([range('attached', 'a.png#0', 'a.png'), range('asset', 'as-1', 'pines', '- Asset as-1')], []);
  assert.deepEqual(said.map((r) => r.expansion), ['- "a.png": a file that is not attached any more', '- Asset as-1']);
});
