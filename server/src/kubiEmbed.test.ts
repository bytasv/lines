import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { capsForPreset, type SharePreset } from '@lines/shared';
import {
  KUBI_EMBED_PROTOCOL,
  designPaneAvailable,
  designPreviewAvailable,
  MAX_PAGES,
  isFromKubi,
  kubiEmbedSrc,
  kubiFrame,
  kubiNewDocumentSrc,
  kubiOrigin,
  kubiProjectUrl,
  parseKubiFrames,
  parseKubiMessage,
  kubiAnnotations,
  parseKubiProjectUrl,
  parseShownFrame,
  showsDesignToggle,
  themeTokensFrom,
  isKubiChromeShortcut,
} from '../../web/src/lib/kubiEmbed.ts';

/**
 * `kubi-embed/1` as Lines reads it: every inbound frame is validated before it
 * reaches state, and the iframe's URL is built only from configured origin plus
 * a validated id.
 */

const ID = '3f0c8a52-9d1e-4b6a-8f3c-2a7d5e1b9c04';
const KUBI = 'http://localhost:3001';
const LINES = 'http://localhost:5173';
const frame = (m: Record<string, unknown>) => ({ protocol: KUBI_EMBED_PROTOCOL, ...m });
const ready = (over: Record<string, unknown> = {}) =>
  frame({
    type: 'ready',
    projectId: ID,
    projectName: 'Onboarding',
    pageId: 'page-1',
    pages: [{ id: 'page-1', name: 'Welcome' }],
    mode: 'design',
    ...over,
  });

describe('parseKubiMessage', () => {
  test('accepts every well-formed type', () => {
    assert.deepEqual(parseKubiMessage(ready()), {
      type: 'ready',
      projectId: ID,
      projectName: 'Onboarding',
      pageId: 'page-1',
      pages: [{ id: 'page-1', name: 'Welcome' }],
      mode: 'design',
    });
    assert.deepEqual(parseKubiMessage(frame({ type: 'page', pageId: 'page-2' })), { type: 'page', pageId: 'page-2' });
    assert.deepEqual(parseKubiMessage(frame({ type: 'mode', mode: 'preview' })), { type: 'mode', mode: 'preview' });
    assert.deepEqual(parseKubiMessage(frame({ type: 'saveState', state: 'saved', savedAt: 5 })), {
      type: 'saveState',
      state: 'saved',
      savedAt: 5,
    });
    assert.deepEqual(parseKubiMessage(frame({ type: 'signedOut' })), { type: 'signedOut' });
    assert.deepEqual(parseKubiMessage(frame({ type: 'error', code: 'forbidden' })), { type: 'error', code: 'forbidden' });
  });

  test('an error carries its reason only when it is one of the known forms', () => {
    for (const reason of ['timeout', 'network', 'http-401', 'http-500']) {
      assert.deepEqual(parseKubiMessage(frame({ type: 'error', code: 'load-failed', reason })), { type: 'error', code: 'load-failed', reason });
    }
    // The error itself still counts: an older Kubi sends no reason, and a malformed one is dropped alone.
    for (const reason of [undefined, null, 500, '', 'http-', 'http-99', 'http-5000', 'timeout\n', 'https://kubi.example/projects/1']) {
      assert.deepEqual(parseKubiMessage(frame({ type: 'error', code: 'load-failed', reason })), { type: 'error', code: 'load-failed' }, String(reason));
    }
  });

  test('a shortcut is one of the two Lines has, or nothing', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'shortcut', name: 'panels' })), { type: 'shortcut', name: 'panels' });
    assert.deepEqual(parseKubiMessage(frame({ type: 'shortcut', name: 'projects' })), { type: 'shortcut', name: 'projects' });
    for (const name of ['toString', 'close', '', 1, null, undefined]) {
      assert.equal(parseKubiMessage(frame({ type: 'shortcut', name })), null, String(name));
    }
  });

  test('drops the wrong protocol, unknown types and non-objects', () => {
    assert.equal(parseKubiMessage({ ...ready(), protocol: 'kubi-embed/2' }), null);
    assert.equal(parseKubiMessage(frame({ type: 'navigate', url: 'https://evil.example' })), null);
    assert.equal(parseKubiMessage('ready'), null);
    assert.equal(parseKubiMessage(null), null);
  });

  test('rejects bad ids', () => {
    for (const projectId of ['new', '../x', 'a/b', 'x'.repeat(129), '', 7, 'https://evil.example']) {
      assert.equal(parseKubiMessage(ready({ projectId })), null, String(projectId));
    }
    assert.equal(parseKubiMessage(ready({ pageId: 'page 1' })), null);
    assert.equal(parseKubiMessage(ready({ pages: [{ id: '../p', name: 'x' }] })), null);
    assert.equal(parseKubiMessage(frame({ type: 'page', pageId: '<b>' })), null);
  });

  test('rejects bad enums and oversized lists, caps oversized strings', () => {
    assert.equal(parseKubiMessage(ready({ mode: 'code' })), null);
    assert.equal(parseKubiMessage(frame({ type: 'saveState', state: 'maybe' })), null);
    assert.equal(parseKubiMessage(frame({ type: 'error', code: 'boom' })), null);
    const many = Array.from({ length: MAX_PAGES + 1 }, (_, i) => ({ id: `page-${i}`, name: 'p' }));
    assert.equal(parseKubiMessage(ready({ pages: many })), null);
    const long = parseKubiMessage(ready({ projectName: `x\u0007${'y'.repeat(500)}` }));
    assert.equal(long?.type === 'ready' && long.projectName.length, 200);
    assert.equal(long?.type === 'ready' && long.projectName.includes('\u0007'), false);
  });

  test('a non-finite savedAt is dropped, the state kept', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'saveState', state: 'saving', savedAt: Infinity })), {
      type: 'saveState',
      state: 'saving',
    });
  });
});

describe('isFromKubi', () => {
  const win = {};
  test('needs the exact origin and the pane frame itself', () => {
    assert.equal(isFromKubi({ origin: KUBI, source: win }, KUBI, win), true);
    assert.equal(isFromKubi({ origin: 'http://localhost:3002', source: win }, KUBI, win), false);
    assert.equal(isFromKubi({ origin: KUBI, source: {} }, KUBI, win), false);
    assert.equal(isFromKubi({ origin: KUBI, source: null }, KUBI, null), false);
  });
});

describe('urls', () => {
  test('kubiOrigin refuses unset, malformed, non-http and same-origin', () => {
    assert.equal(kubiOrigin(undefined, LINES), null);
    assert.equal(kubiOrigin('not a url', LINES), null);
    assert.equal(kubiOrigin('javascript:alert(1)', LINES), null);
    assert.equal(kubiOrigin(`${LINES}/kubi`, LINES), null);
    assert.equal(kubiOrigin(`${KUBI}/some/path`, LINES), KUBI);
  });

  test('kubiEmbedSrc builds the embed URL only for a valid id', () => {
    const src = new URL(kubiEmbedSrc(KUBI, ID, LINES)!);
    assert.equal(src.origin, KUBI);
    assert.equal(src.pathname, `/projects/${ID}`);
    assert.equal(src.searchParams.get('embed'), 'lines');
    assert.equal(src.searchParams.get('parent'), LINES);
    assert.equal(kubiEmbedSrc(KUBI, '../admin', LINES), null);
    assert.equal(kubiProjectUrl(KUBI, 'new'), null);
  });

  test('parseKubiProjectUrl takes only the configured origin and a project path', () => {
    assert.equal(parseKubiProjectUrl(`${KUBI}/projects/${ID}`, KUBI), ID);
    assert.equal(parseKubiProjectUrl(` ${KUBI}/projects/${ID}/page-3?x=1 `, KUBI), ID);
    assert.equal(parseKubiProjectUrl(`https://evil.example/projects/${ID}`, KUBI), null);
    assert.equal(parseKubiProjectUrl(`${KUBI}/projects/new`, KUBI), null);
    assert.equal(parseKubiProjectUrl(`${KUBI}/settings`, KUBI), null);
    assert.equal(parseKubiProjectUrl(`${KUBI}/projects/%2e%2e`, KUBI), null);
    assert.equal(parseKubiProjectUrl('nonsense', KUBI), null);
  });
});

describe('theme', () => {
  test('maps Mantine vars and drops values that could escape a declaration', () => {
    const t = themeTokensFrom({
      '--mantine-color-body': '#1a1b1e',
      '--mantine-color-text': 'rgb(200, 200, 200)',
      '--mantine-color-default-border': 'red;}body{display:none',
      '--mantine-primary-color-filled': 'url(https://evil.example/x)',
      '--mantine-color-white': '#fff',
    });
    assert.equal(t.bg, '#1a1b1e');
    assert.equal(t.text, 'rgb(200, 200, 200)');
    assert.equal(t.border, '');
    assert.equal(t.accent, '');
    assert.equal(t.accentText, '#fff', 'falls back to the next source');
    assert.deepEqual(kubiFrame({ type: 'flush' }), { protocol: KUBI_EMBED_PROTOCOL, type: 'flush' });
  });
});

describe('designPaneAvailable', () => {
  // `canManage` is the session's `manageSessions` cap (and not read-only): true
  // for the owner, and for a guest only with the Full preset.
  const caps = (preset: SharePreset) => capsForPreset(preset, 'machine').manageSessions;
  const open = { kubiOrigin: KUBI, isPhone: false, canManage: true };
  test('offered to the owner and to a Full-access guest, with Kubi configured', () => {
    assert.equal(designPaneAvailable(open), true, 'owner');
    assert.equal(designPaneAvailable({ ...open, canManage: caps('full') }), true, 'Full guest');
  });
  test('hidden for unset env, phones, guests short of Full and read-only sessions', () => {
    assert.equal(designPaneAvailable({ ...open, kubiOrigin: null }), false);
    assert.equal(designPaneAvailable({ ...open, kubiOrigin: kubiOrigin(LINES, LINES) }), false, 'same origin');
    assert.equal(designPaneAvailable({ ...open, isPhone: true }), false);
    assert.equal(designPaneAvailable({ ...open, isPhone: true, canManage: caps('full') }), false, 'Full guest on a phone');
    for (const preset of ['view', 'prompt', 'collaborator'] as const) {
      assert.equal(designPaneAvailable({ ...open, canManage: caps(preset) }), false, preset);
    }
    assert.equal(designPaneAvailable({ ...open, canManage: false }), false, 'read-only');
  });
});

describe('designPreviewAvailable', () => {
  const phone = { kubiOrigin: KUBI, isPhone: true, coarse: true, linked: true, owner: true };
  test('offered on a phone, held either way up', () => {
    assert.equal(designPreviewAvailable(phone), true);
    // Turned, a phone is wider than the phone layout goes: only the finger gives it away.
    assert.equal(designPreviewAvailable({ ...phone, isPhone: false }), true);
    assert.equal(designPreviewAvailable({ ...phone, coarse: false }), true, 'a narrow window');
  });
  test('not on a desktop, to a guest, without a document or without Kubi', () => {
    assert.equal(designPreviewAvailable({ ...phone, isPhone: false, coarse: false }), false);
    assert.equal(designPreviewAvailable({ ...phone, owner: false }), false);
    assert.equal(designPreviewAvailable({ ...phone, linked: false }), false);
    assert.equal(designPreviewAvailable({ ...phone, kubiOrigin: null }), false);
  });
  test('the pane itself stays off phones', () => {
    assert.equal(designPaneAvailable({ kubiOrigin: KUBI, isPhone: true, canManage: true }), false);
  });
});

describe('taking pictures', () => {
  test('ready says whether this Kubi can', () => {
    const m = parseKubiMessage(ready({ features: ['preview', 'members'] }));
    assert.deepEqual(m?.type === 'ready' && m.features, ['members', 'preview']);
  });

  test('the requests go out stamped like every other frame', () => {
    assert.deepEqual(kubiFrame({ type: 'listFrames', requestId: 'r1', nodeIds: ['a'] }), {
      protocol: KUBI_EMBED_PROTOCOL,
      type: 'listFrames',
      requestId: 'r1',
      nodeIds: ['a'],
    });
    assert.deepEqual(kubiFrame({ type: 'showFrame', requestId: 'r2', nodeId: null, offset: 0 }), {
      protocol: KUBI_EMBED_PROTOCOL,
      type: 'showFrame',
      requestId: 'r2',
      nodeId: null,
      offset: 0,
    });
  });

  test('the frames listed keep what is well-formed', () => {
    const listed = parseKubiFrames({
      pageId: 'page-1',
      pageName: 'Home',
      total: 3,
      frames: [
        { id: 'fa', name: 'Option A', width: 390.4, height: 844, live: true, layers: ['fa', 7, 'deep'] },
        { id: 'fb', name: '', width: null },
        { id: 'bad\u0000id', name: 'x' },
        null,
      ],
    });
    assert.deepEqual(listed, {
      pageId: 'page-1',
      pageName: 'Home',
      total: 3,
      frames: [
        { id: 'fa', name: 'Option A', width: 390, live: true, layers: ['fa', 'deep'] },
        { id: 'fb', name: 'Frame', width: 0, live: false, layers: [] },
      ],
    });
    assert.equal(parseKubiFrames({ pageId: 'page-1' }), null);
    assert.equal(parseKubiFrames({ pageId: '../x', frames: [] }), null);
    assert.equal(parseKubiFrames(undefined), null);
  });

  test('a shown frame needs a place and a size', () => {
    assert.deepEqual(parseShownFrame({ nodeId: 'fa', x: 0, y: -900, width: 390, height: 2000, settled: true, failed: ['Composer', 3] }), {
      x: 0,
      width: 390,
      height: 2000,
      failed: ['Composer'],
    });
    for (const bad of [{ x: 0, width: 390 }, { x: -1, width: 390, height: 10 }, { x: 0, width: 0, height: 10 }, null]) {
      assert.equal(parseShownFrame(bad), null, JSON.stringify(bad));
    }
  });
});

describe('showsDesignToggle', () => {
  test('with a linked document, or while designing in Plan mode', () => {
    assert.equal(showsDesignToggle({ permissionMode: 'default', design: { projectId: ID, name: 'Onboarding' } }), true);
    assert.equal(showsDesignToggle({ permissionMode: 'plan', planDesign: true }), true);
  });
  test('not otherwise: Design mode counts only inside Plan mode', () => {
    assert.equal(showsDesignToggle({ permissionMode: 'default' }), false);
    assert.equal(showsDesignToggle({ permissionMode: 'plan' }), false);
    assert.equal(showsDesignToggle({ permissionMode: 'plan', planDesign: false }), false);
    assert.equal(showsDesignToggle({ permissionMode: 'default', planDesign: true }), false);
  });
});

describe('members', () => {
  test('ready says which additions Kubi handles; an older Kubi says none', () => {
    const withMembers = parseKubiMessage(ready({ features: ['members', 'somethingNew', 3] }));
    assert.deepEqual(withMembers?.type === 'ready' && withMembers.features, ['members']);
    const old = parseKubiMessage(ready());
    assert.equal(old?.type === 'ready' && 'features' in old, false);
    const junk = parseKubiMessage(ready({ features: 'members' }));
    assert.equal(junk?.type === 'ready' && 'features' in junk, false);
  });
  test('membersResult parses its failures and drops anything malformed', () => {
    assert.deepEqual(
      parseKubiMessage(frame({ type: 'membersResult', ok: false, failed: [{ email: 'a@x.io', code: 'no-account' }] })),
      { type: 'membersResult', ok: false, failed: [{ email: 'a@x.io', code: 'no-account' }] },
    );
    assert.deepEqual(parseKubiMessage(frame({ type: 'membersResult', ok: true, failed: [] })), {
      type: 'membersResult',
      ok: true,
      failed: [],
    });
    assert.equal(parseKubiMessage(frame({ type: 'membersResult', ok: 'yes', failed: [] })), null);
    assert.equal(parseKubiMessage(frame({ type: 'membersResult', ok: true })), null);
    assert.equal(parseKubiMessage(frame({ type: 'membersResult', ok: false, failed: [{ email: 'a@x.io', code: 'odd' }] })), null);
    assert.equal(parseKubiMessage(frame({ type: 'membersResult', ok: false, failed: [{ code: 'failed' }] })), null);
  });
  test('members goes out stamped like every other frame', () => {
    assert.deepEqual(kubiFrame({ type: 'members', projectId: ID, add: ['a@x.io'], remove: [] }), {
      protocol: KUBI_EMBED_PROTOCOL,
      type: 'members',
      projectId: ID,
      add: ['a@x.io'],
      remove: [],
    });
  });
});

describe('live components on another computer', () => {
  const status = { type: 'runnerStatus', linked: true, online: true, serving: false, trusted: true, components: 72 };
  test('the runner status says so only when Kubi does', () => {
    assert.deepEqual(parseKubiMessage(frame({ ...status, elsewhere: true })), { ...status, elsewhere: true });
    for (const elsewhere of [undefined, false, 'yes', 1]) {
      assert.deepEqual(parseKubiMessage(frame({ ...status, elsewhere })), status, String(elsewhere));
    }
  });
  test('Kubi says which page lacks a look', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'looksWanted', pageId: 'page-2' })), { type: 'looksWanted', pageId: 'page-2' });
    assert.equal(parseKubiMessage(frame({ type: 'looksWanted', pageId: '../x' })), null);
    assert.equal(parseKubiMessage(frame({ type: 'looksWanted' })), null);
  });
  test('a Kubi that saves their looks announces it, and is asked for a page', () => {
    const marks = parseKubiMessage(ready({ features: ['working', 'unseen'] }));
    assert.deepEqual(marks?.type === 'ready' && marks.features, ['unseen', 'working']);
    const msg = parseKubiMessage(ready({ features: ['looks', 'members', 'flying'] }));
    assert.deepEqual(msg?.type === 'ready' && msg.features, ['members', 'looks']);
    assert.deepEqual(kubiFrame({ type: 'saveLooks', requestId: 'r1', pageId: 'page-2' }), {
      protocol: KUBI_EMBED_PROTOCOL,
      type: 'saveLooks',
      requestId: 'r1',
      pageId: 'page-2',
    });
  });
});

describe('unseen designs', () => {
  test('ready says whether this Kubi can tell what was seen, and whether it has 3D', () => {
    const msg = parseKubiMessage(ready({ features: ['members', 'preview', 'unseen', 'scene3d'] }));
    assert.deepEqual(msg?.type === 'ready' && msg.features, ['members', 'preview', 'unseen', 'scene3d']);
  });
  test('the list goes out stamped like every other frame', () => {
    assert.deepEqual(kubiFrame({ type: 'unseen', nodeIds: ['Frame-1'], watching: true }), {
      protocol: KUBI_EMBED_PROTOCOL,
      type: 'unseen',
      nodeIds: ['Frame-1'],
      watching: true,
    });
  });
  test('seen parses, ids inside instances too, and drops anything malformed', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'seen', nodeIds: ['Frame-1', 'inst~a~b'] })), {
      type: 'seen',
      nodeIds: ['Frame-1', 'inst~a~b'],
    });
    for (const nodeIds of [undefined, 'Frame-1', [''], [7], ['a\u0000b'], Array.from({ length: 51 }, (_, i) => `n${i}`)]) {
      assert.equal(parseKubiMessage(frame({ type: 'seen', nodeIds })), null, JSON.stringify(nodeIds)?.slice(0, 40));
    }
  });
});

describe('create and draw', () => {
  test('needsProject and reply parse; a reply needs a well-formed id and an ok flag', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'needsProject' })), { type: 'needsProject' });
    assert.deepEqual(parseKubiMessage(frame({ type: 'reply', requestId: 'abc-1', ok: true, data: { rootId: 'n1' } })), {
      type: 'reply',
      requestId: 'abc-1',
      ok: true,
      data: { rootId: 'n1' },
    });
    assert.deepEqual(parseKubiMessage(frame({ type: 'reply', requestId: 'abc-1', ok: false, error: `bad\u0000${'x'.repeat(3000)}` })), {
      type: 'reply',
      requestId: 'abc-1',
      ok: false,
      error: `bad${'x'.repeat(1997)}`,
    });
    // A failed reply carries no data; a successful one no error.
    const failed = parseKubiMessage(frame({ type: 'reply', requestId: 'abc-1', ok: false, data: { x: 1 } }));
    assert.equal(failed?.type === 'reply' && 'data' in failed, false);
    assert.equal(parseKubiMessage(frame({ type: 'reply', requestId: 'a b', ok: true })), null);
    assert.equal(parseKubiMessage(frame({ type: 'reply', requestId: 'x'.repeat(65), ok: true })), null);
    assert.equal(parseKubiMessage(frame({ type: 'reply', requestId: 'abc', ok: 'yes' })), null);
  });

  test("the new-document URL is Kubi's empty editor in embed mode", () => {
    const src = new URL(kubiNewDocumentSrc(KUBI, LINES));
    assert.equal(src.origin, KUBI);
    assert.equal(src.pathname, '/projects/new');
    assert.equal(src.searchParams.get('embed'), 'lines');
    assert.equal(src.searchParams.get('parent'), LINES);
  });
});

describe('selection', () => {
  test('a selection parses, ids may carry instance separators, sizes round', () => {
    assert.deepEqual(
      parseKubiMessage(
        frame({
          type: 'selection',
          pageId: 'page-1',
          items: [
            { id: 'Frame-1', name: 'Card', width: 320.4, height: 200 },
            { id: 'inst~layer-2', name: 'Label', width: null, height: 'x' },
          ],
        }),
      ),
      {
        type: 'selection',
        pageId: 'page-1',
        items: [
          { id: 'Frame-1', name: 'Card', width: 320, height: 200 },
          { id: 'inst~layer-2', name: 'Label', width: null, height: null },
        ],
      },
    );
    assert.deepEqual(parseKubiMessage(frame({ type: 'selection', pageId: 'page-1', items: [] })), {
      type: 'selection',
      pageId: 'page-1',
      items: [],
    });
  });

  test('a bad selection is dropped whole', () => {
    const one = { id: 'n', name: 'x', width: 1, height: 1 };
    assert.equal(parseKubiMessage(frame({ type: 'selection', pageId: 'page 1', items: [one] })), null);
    assert.equal(parseKubiMessage(frame({ type: 'selection', pageId: 'page-1', items: [{ ...one, id: 'a\u0000b' }] })), null);
    assert.equal(parseKubiMessage(frame({ type: 'selection', pageId: 'page-1', items: Array(21).fill(one) })), null);
    assert.equal(parseKubiMessage(frame({ type: 'selection', pageId: 'page-1', items: 'n' })), null);
  });

  test('the frame URLs carry the colour scheme, so Kubi paints it from its first frame', () => {
    assert.equal(new URL(kubiEmbedSrc(KUBI, ID, LINES, 'dark')!).searchParams.get('scheme'), 'dark');
    assert.equal(new URL(kubiNewDocumentSrc(KUBI, LINES, 'light')).searchParams.get('scheme'), 'light');
    assert.equal(new URL(kubiEmbedSrc(KUBI, ID, LINES)!).searchParams.has('scheme'), false);
  });

  test("Kubi's panels start hidden; the URL asks for them only when the user left them shown", () => {
    assert.equal(new URL(kubiEmbedSrc(KUBI, ID, LINES, 'dark')!).searchParams.has('chrome'), false);
    assert.equal(new URL(kubiEmbedSrc(KUBI, ID, LINES, 'dark', true)!).searchParams.get('chrome'), '1');
    assert.equal(new URL(kubiNewDocumentSrc(KUBI, LINES, 'dark', true)).searchParams.get('chrome'), '1');
    assert.equal(new URL(kubiNewDocumentSrc(KUBI, LINES, 'dark', false)).searchParams.has('chrome'), false);
  });

  test('Kubi asks for a sign-in token with `needsAuth`', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'needsAuth' })), { type: 'needsAuth' });
    assert.deepEqual(kubiFrame({ type: 'auth', token: 'abc' }), { protocol: KUBI_EMBED_PROTOCOL, type: 'auth', token: 'abc' });
  });

  test('the panels state comes back as `chrome`, a boolean or nothing', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'chrome', visible: true })), { type: 'chrome', visible: true });
    assert.deepEqual(parseKubiMessage(frame({ type: 'chrome', visible: false })), { type: 'chrome', visible: false });
    assert.equal(parseKubiMessage(frame({ type: 'chrome', visible: 'yes' })), null);
    assert.equal(parseKubiMessage(frame({ type: 'chrome' })), null);
  });

  test('Cmd+. on a Mac, Ctrl+. elsewhere, toggles the panels', () => {
    const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
      key: k,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...mods,
    });
    assert.equal(isKubiChromeShortcut(key('.', { metaKey: true }), true), true);
    assert.equal(isKubiChromeShortcut(key('.', { ctrlKey: true }), true), false);
    assert.equal(isKubiChromeShortcut(key('.', { ctrlKey: true }), false), true);
    assert.equal(isKubiChromeShortcut(key('.', { metaKey: true, shiftKey: true }), true), false);
    assert.equal(isKubiChromeShortcut(key(',', { metaKey: true }), true), false);
    assert.equal(isKubiChromeShortcut(key('.'), true), false);
  });
});

describe('live components event', () => {
  test('components parses; a bad count is dropped', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'components', hash: 'h1', count: 55, failed: 2 })), {
      type: 'components',
      hash: 'h1',
      count: 55,
      failed: 2,
    });
    assert.equal(parseKubiMessage(frame({ type: 'components', hash: 'h1', count: -1, failed: 0 })), null);
  });
});

describe('content', () => {
  const PAGE = '7b1e2d3c-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
  test('parses the page and its root layer count', () => {
    assert.deepEqual(parseKubiMessage(frame({ type: 'content', pageId: PAGE, layers: 0 })), {
      type: 'content',
      pageId: PAGE,
      layers: 0,
    });
    assert.deepEqual(parseKubiMessage(frame({ type: 'content', pageId: PAGE, layers: 3 }))?.type, 'content');
  });
  test('rejects a bad page id and a negative or fractional count', () => {
    assert.equal(parseKubiMessage(frame({ type: 'content', pageId: '../x', layers: 1 })), null);
    assert.equal(parseKubiMessage(frame({ type: 'content', pageId: PAGE, layers: -1 })), null);
    assert.equal(parseKubiMessage(frame({ type: 'content', pageId: PAGE, layers: 1.5 })), null);
    assert.equal(parseKubiMessage(frame({ type: 'content', pageId: PAGE })), null);
  });
});

describe('annotations', () => {
  const frame = (over: object) => parseKubiMessage({ protocol: KUBI_EMBED_PROTOCOL, ...over });
  const item = { id: 'a', kind: 'number', pageId: 'p1', anchor: { space: 'canvas' }, pts: [[1, 2]], layers: [] };

  test('what Kubi says about them is checked field by field', () => {
    assert.deepEqual(frame({ type: 'annotation', op: 'add', item }), { type: 'annotation', op: 'add', item });
    assert.equal(frame({ type: 'annotation', op: 'delete', item }), null);
    assert.equal(frame({ type: 'annotation', op: 'add', item: { ...item, pts: [] } }), null);
    assert.deepEqual(frame({ type: 'annotating', on: true }), { type: 'annotating', on: true });
    assert.equal(frame({ type: 'annotating' }), null);
    assert.deepEqual(frame({ type: 'annotationPick', id: null }), { type: 'annotationPick', id: null });
    assert.deepEqual(frame({ type: 'annotationPick', id: 'a', edit: true }), { type: 'annotationPick', id: 'a', edit: true });
    assert.equal(frame({ type: 'annotationPick' }), null);
    assert.deepEqual(frame({ type: 'annotationUndo' }), { type: 'annotationUndo' });
    assert.equal(frame({ type: 'annotationPicture', id: 'a', picture: 'https://x.example/a.png' }), null);
    assert.ok(frame({ type: 'annotationPicture', id: 'a', picture: 'data:image/webp;base64,AAAA' }));
    assert.deepEqual(frame({ type: 'annotationsGone', ids: [] }), { type: 'annotationsGone', ids: [] });
    assert.equal(frame({ type: 'annotationsGone', ids: [1] }), null);
  });

  test('it is given the open document’s, numbered as in the message, without pictures', () => {
    const a = { ...item, comment: 'x', kind: 'number' as const, anchor: { space: 'canvas' as const } };
    const items = [{ ...a, projectId: 'other' }, { ...a, id: 'b', projectId: 'doc', picture: 'data:image/webp;base64,AAAA' }, { ...a, id: 'c' }];
    const waiting = kubiAnnotations({ items, picked: 'b', hot: null, peek: null }, 'doc');
    assert.deepEqual(waiting.items.map((i) => [i.id, i.n]), [['b', 2], ['c', 3]]);
    assert.ok(!JSON.stringify(waiting).includes('base64'));
    assert.deepEqual([waiting.next, waiting.picked, waiting.peek], [4, 'b', false]);
    const peek = kubiAnnotations({ items, picked: 'b', hot: null, peek: { items: [items[1]], hot: 'b' } }, 'doc');
    assert.deepEqual([peek.items.map((i) => i.n), peek.next, peek.picked, peek.hot, peek.peek], [[1], 4, null, 'b', true]);
  });
});
