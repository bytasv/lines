// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { unzipSync } from 'fflate';
import {
  DEFAULT_MODEL,
  OWNER_ACCESS,
  STUDIO_DURATION_INPUT,
  STUDIO_ID,
  isStudio,
  VIDEO_FORMATS,
  type PackageFiles,
  type PackageRuntime,
  type SessionMeta,
  type WorkflowDef,
  type PackageRun,
  resolveInputs,
} from '@lines/shared';
import { pinFiles, sha256 } from '../../shared/packageIntegrity.ts';
import { recentWorkflows, workflowCards } from '../../web/src/lib/recentWorkflows.ts';
import { studioConcepts } from '../../web/src/lib/studioConcepts.ts';
import { WORKFLOW_PRESETS } from '../../web/src/lib/workflowPresets.ts';
import { studioPackage, STUDIO_PITCH_PROMPT, STUDIO_PREVIEW_PROMPT, WEATHER_SCENE } from './studioCompatibility.ts';
import { prepareInlineWorkflow } from './guestWorkflows.ts';
import { executeTool } from './packageTools.ts';
import {
  checkTool,
  registerPackage,
  runPackage,
  readArtifact,
  recentStudioFilms,
  studioDraft,
  studioPitchTemplate,
  studioPreviewTemplate,
} from './workflowPackages.ts';
import { handleFileRequest } from './fileRoutes.ts';
import { editableSource, parseScene } from './videoStudio.ts';
import {
  requestedDuration,
  reviewRevision,
  revisionNeeds,
  stageGuide,
  studioOutline,
  usesPaperTools,
  type Timeline,
} from './studioTimeline.ts';
import { mediaTarget } from './packageRuntime.ts';
import { GuardAllowlist } from './autoGuard.ts';
import { createStore } from './store.ts';
import { SessionManager } from './sessions.ts';
import { WorkflowEngine } from './workflows.ts';
import { canonicalize, runnableDigest } from './syncSignature.ts';

const sample =
  'function run(input,files){return {text: input.task+" "+typeof process+" "+typeof require, files:{"sample.txt":files["asset.txt"]}}}';
const base64 = (data: string) => Buffer.from(data).toString('base64');
const bundle = (runtime: PackageRuntime = 'js', source = sample): PackageFiles => ({
  'lines.package.json': base64(
    JSON.stringify({ id: 'demo', version: '1.0.0', tools: [{ name: 'tool', runtime, entry: 'tool.cjs' }] }),
  ),
  'asset.txt': base64('test asset'),
  'tool.cjs': base64(source),
});
function temp(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-packages-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const deny = async () => {
  throw Error('No host access');
};
const originalDigest = '183862610fcf43a85a6dc3103ba6ffff28bf64de0fc04453e4f0a6170ab0af9a';
const timelineDigest = '20e4337c6a46e91a4a51f8f4662b9f8dcb4a8b84546ba7e6b36ff76559548178';
const timelineStudio = {
  ...studioPackage,
  version: '1.1.0',
  digest: timelineDigest,
  files: { 'studio.mjs': timelineDigest },
};
const originalStudio = {
  ...studioPackage,
  version: '1.0.0',
  digest: originalDigest,
  files: { 'studio.mjs': originalDigest },
};
const job = () => ({
  input: { task: 'Hello', inputs: {}, previous: '', outputs: {}, response: '' },
  step: 0,
  action: { packageId: 'demo', tool: 'tool', mode: 'run' as const },
  run: {} as PackageRun,
  signal: new AbortController().signal,
  status: () => {},
  approve: deny,
});

test('manifest paths, pins, formats and signature coverage', () => {
  const files = bundle();
  const pin = pinFiles('u', files);
  assert.throws(() => pinFiles('u', { ...files, '../escape': base64('x') }));
  assert.throws(() => pinFiles('u', { ...files, 'aux.txt': '' }));
  assert.throws(() => pinFiles('u', { ...files, 'ASSET.txt': '' }));
  assert.throws(() => checkTool([{ ...studioPackage, digest: pin.digest }]));
  checkTool([originalStudio]);
  checkTool([timelineStudio]);
  const soloDigest = '3be484dc1a2276b8a441fa9443b8ca39760effd95f67ea448231855c9c99fafb';
  checkTool([
    { ...studioPackage, version: '1.0.1', digest: soloDigest, files: { 'studio.mjs': soloDigest } },
  ]);
  assert.throws(() => checkTool([{ ...originalStudio, ownerId: 'other' }]), /Incorrect Video Studio pin/);
  assert.throws(
    () => checkTool([{ ...originalStudio, files: studioPackage.files }]),
    /Incorrect Video Studio pin/,
  );
  assert.throws(() => resolveInputs([studioPackage], { [STUDIO_ID + '.formats']: ['bad'] }));
  const preset = savedStudio();
  assert.notEqual(
    runnableDigest('workflow', preset),
    runnableDigest('workflow', { ...preset, packages: [pin] }),
  );
  assert.deepEqual(resolveInputs([studioPackage]), { [STUDIO_ID + '.formats']: ['landscape'] });
  for (const bad of [[], [''], ['4'], ['31'], ['09'], ['8.5'], ['12', '13']])
    assert.throws(() => resolveInputs([studioPackage], { [STUDIO_DURATION_INPUT]: bad }), /whole number/);
  for (const pin of [originalStudio, studioPackage]) {
    const selection = { [STUDIO_DURATION_INPUT]: ['30'], [STUDIO_ID + '.formats']: ['vertical'] };
    assert.deepEqual(resolveInputs([pin], selection), selection);
    assert.deepEqual(resolveInputs([], selection), {});
  }
  assert.equal(mediaTarget('darwin', 'arm64'), 'darwin-arm64');
  assert.equal(mediaTarget('win32', 'arm64'), 'win32-x64');
  assert.equal(mediaTarget('linux', 'x64'), 'linux-x64');
  assert.equal(mediaTarget('freebsd', 'arm64'), 'wasm');
});

test('isolated JavaScript uses pinned assets on a second bridge and rejects changed content', async (t) => {
  let stored: PackageFiles = {};
  const sync = {
    putPackage: async (_: string, files: PackageFiles) => {
      stored = files;
    },
    getPackage: async () => stored,
  };
  const pin = await registerPackage({ root: temp(t), owner: 'u', sync }, bundle());
  const ctx = { root: temp(t), owner: 'u', sync };
  const result = await runPackage(ctx, { ...job(), pin });
  assert.equal(result.text, 'Hello undefined undefined');
  const rel = result.artifacts[0].id;
  assert.deepEqual((await readArtifact(ctx.root, { rel, offset: 5 })).body, {
    size: 10,
    data: base64('asset'),
  });
  assert.equal((await readArtifact(ctx.root, { rel: '../sessions.json' })).status, 404);
  assert.equal((await readArtifact(ctx.root, { rel, offset: -1 })).status, 400);
  stored = { ...stored, 'asset.txt': base64('wrong') };
  await assert.rejects(runPackage({ ...ctx, root: temp(t) }, { ...job(), pin }), /integrity/);
  const spoof = { ...pin, tools: [{ ...pin.tools[0], runtime: 'node' as const }] };
  await assert.rejects(runPackage(ctx, { ...job(), pin: spoof }), /manifest/);
  for (const kind of ['workflowPackage', 'workflowArtifact'] as const) {
    const response = await handleFileRequest({} as never, kind, {}, { scope: 'machine' } as never);
    assert.equal(response.status, 403);
  }
});

test('WASM runs without host imports, and a denied host command never starts', async () => {
  const { input, signal } = job();
  const bytes = Buffer.from(
    '0061736d010000000105016000017f030201000707010372756e00000a06010400412a0b',
    'hex',
  );
  const output = await executeTool(
    { name: 'tool', runtime: 'wasm', entry: 'tool.wasm' },
    { 'tool.wasm': bytes.toString('base64') },
    input,
    signal,
    deny,
  );
  assert.equal(output.text, '42');
  const files = bundle('node');
  await assert.rejects(
    executeTool(pinFiles('u', files).tools[0], files, input, signal, deny),
    /No host access/,
  );
});

test('solo scenes have one brand and no empty partner badge in any format', async () => {
  const { frame } = await import(new URL('./studio.mjs', import.meta.url).href);
  for (const partner of ['', '   ', null, undefined]) {
    const solo = parseScene(JSON.stringify({ ...WEATHER_SCENE, partner }));
    assert.equal(solo.partner, '');
    assert.doesNotMatch(JSON.stringify(solo), /Kubi|×/);
    assert.deepEqual(parseScene(JSON.stringify(solo)), solo);
  }
  const solo = parseScene(
    JSON.stringify({
      ...WEATHER_SCENE,
      partner: '',
      design: 'You talk. I type it out.',
      footer: 'Lines / Concept preview',
    }),
  );
  assert.ok('design' in solo);
  assert.equal(solo.design, 'You talk. I type it out.');
  assert.equal(solo.footer, 'Lines / Concept preview');
  for (const format of VIDEO_FORMATS) {
    for (const preview of [true, false]) {
      const end = frame(solo, format, 17 * 12, preview);
      assert.match(end, />Lines<\/text>/);
      assert.match(end, />heylines\.com\.<\/text>/);
      assert.doesNotMatch(end, /Kubi|×|><\/text>/);
      assert.doesNotMatch(frame(solo, format, 6 * 12, preview), /Kubi|><\/text>/);
      const pair = frame(WEATHER_SCENE, format, 17 * 12, preview);
      assert.match(pair, />Kubi<\/text>/);
      assert.match(pair, />×<\/text>/);
    }
  }
});

test('bad scenes, changed timing and unapproved masters fail closed', async (t) => {
  assert.throws(() => parseScene('hello'));
  assert.throws(() => parseScene(JSON.stringify({ ...WEATHER_SCENE, seconds: 99 })));
  assert.throws(() => parseScene(JSON.stringify({ ...WEATHER_SCENE, accent: '<script>' })));
  assert.throws(() => parseScene(JSON.stringify({ ...WEATHER_SCENE, brand: '', partner: '' })), /"brand"/);
  for (const partner of [false, 0, [], {}, 'bad\nname', 'x'.repeat(37)]) {
    assert.throws(() => parseScene(JSON.stringify({ ...WEATHER_SCENE, partner })), /"partner"/);
  }
  const scene = parseScene(JSON.stringify({ ...WEATHER_SCENE, footer: 'unverified' }));
  assert.equal(scene.footer, WEATHER_SCENE.footer);
  const zip = unzipSync(await editableSource(scene, [...VIDEO_FORMATS]));
  assert.deepEqual(JSON.parse(Buffer.from(zip['scene.json']).toString()), scene);
  assert.ok(zip['studio.mjs'].length > 1000 && zip['studio.woff'].length > 1000);
  const request = job();
  request.input.inputs = resolveInputs([studioPackage]);
  await assert.rejects(
    runPackage(
      { root: temp(t), owner: 'u' },
      { ...request, pin: studioPackage, action: { packageId: STUDIO_ID, tool: 'final', mode: 'run' } },
    ),
    /Approve a preview/,
  );
});

// A fixture representing an account's persisted workflow, never a production preset.
function savedStudio(): WorkflowDef {
  const step = { model: DEFAULT_MODEL, permissionMode: 'default' as const, freshStart: false, autoAdvance: false };
  return {
    id: 'my-film',
    name: 'Video Studio',
    ownerId: 'u',
    published: false,
    packages: [studioPackage],
    steps: [
      { ...step, name: 'Choose a concept', promptTemplate: STUDIO_PITCH_PROMPT, outputName: 'pitches' },
      {
        ...step, name: 'Review previews', promptTemplate: STUDIO_PREVIEW_PROMPT,
        packageTool: { packageId: STUDIO_ID, tool: 'preview', mode: 'transform' },
      },
      {
        ...step, name: 'Render masters', promptTemplate: 'Render the approved scene.', autoAdvance: true,
        packageTool: { packageId: STUDIO_ID, tool: 'final', mode: 'run' },
      },
    ],
  };
}

function studioHarness(t: TestContext) {
  const saved = savedStudio();
  const ctx = harness(t, saved);
  ctx.flows.attachPending('s', { workflowId: saved.id });
  return ctx;
}

function harness(t: TestContext, saved?: WorkflowDef, owner = 'u') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-package-engine-'));
  const initial = {
    id: 's',
    name: 's',
    cwd: root,
    status: 'idle',
    model: DEFAULT_MODEL,
    createdAt: 1,
    permissionMode: 'default',
  } as SessionMeta;
  fs.writeFileSync(path.join(root, 'sessions.json'), JSON.stringify([initial]));
  const store = createStore(root);
  if (saved) store.saveWorkflows([saved]);
  const sessions = new SessionManager(store, new GuardAllowlist(store), () => {});
  t.after(() => {
    sessions.flushPersist();
    fs.rmSync(root, { recursive: true, force: true });
  });
  sessions.attachWorker({
    push() {},
    interrupt() {},
    close() {},
    setModel() {},
    setPermissionMode() {},
    rpcResult() {},
    async contextUsage() {
      return null;
    },
  } as never);
  const flows = new WorkflowEngine(store, sessions, () => {}, owner);
  const meta = sessions.get('s')!;
  const state = () => meta.workflow!;
  const control = { type: 'workflowPackageControl' as const, sessionId: 's' };
  const finish = (text: string) => {
    sessions.handleWorkerEvent('s', {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text }] },
    });
    sessions.handleWorkerEvent('s', { type: 'result', subtype: 'success', result: text });
  };
  return { root, meta, state, flows, sessions, control, finish, store };
}
async function waitFor(condition: () => boolean, ms = 3000) {
  const limit = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > limit) throw Error('Timed out waiting for workflow state.');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
test('a restart clears a live approval and parks the package for a deliberate retry', (t) => {
  const { root, state, sessions } = studioHarness(t);
  const workflow = state();
  workflow.started = true;
  workflow.stepIndex = 2;
  workflow.stepStatuses = ['done', 'done', 'running'];
  workflow.packageRun = {
    executing: 'run',
    nativeRequest: { tool: 'test', token: 'stale', entry: 'index.js', digest: '0'.repeat(64) },
  };
  sessions.setStatus('s', 'running');
  sessions.flushPersist();
  const store = createStore(root);
  const restored = new SessionManager(store, new GuardAllowlist(store), () => {}).get('s')!;
  assert.equal(restored.workflow?.packageRun?.nativeRequest, undefined);
  assert.equal(restored.workflow?.stepFailure, 'pre-run');
  assert.equal(restored.workflow?.stepStatuses[2], 'waiting-approval');
  assert.equal(restored.status, 'error');
});

test('Video Studio uses the same three slots as other workflows, with no reserved card', () => {
  const studio = savedStudio();
  const saved = ['a', 'b', 'c'].map((id) => ({ id, name: id, steps: [] }));
  const all = [studio, ...saved];
  const recent = saved.map((def) => ({ def }));
  assert.deepEqual(workflowCards(recent, all), saved);
  assert.deepEqual(workflowCards(recent.slice(0, 2), all), [saved[0], saved[1], studio]);
  assert.deepEqual(workflowCards(recent, all, studio), [studio, saved[0], saved[1]]);
  assert.deepEqual(workflowCards([{ def: studio }], all, studio), [studio, saved[0], saved[1]]);
});

test('no account receives a film starter through presets, the picker or an old client', (t) => {
  const { flows, meta, control, store } = harness(t);
  const initial = flows.list();
  assert.ok(initial.length > 0);
  assert.ok(!WORKFLOW_PRESETS.some(isStudio));
  assert.ok(!workflowCards([], initial).some(isStudio));
  const old = 'builtin:video-studio';
  assert.deepEqual(recentWorkflows([], initial, 3, old), []);
  const retired = { ...savedStudio(), id: old };
  flows.packageControl({ ...control, action: 'studio' } as never);
  assert.equal(meta.workflow, undefined);
  assert.deepEqual(flows.list(), initial);
  assert.equal(prepareInlineWorkflow({ workflows: flows } as never, OWNER_ACCESS, retired).ok, false);
  assert.throws(() => flows.save({ ...retired, id: '' }), /existing workflow/);
  assert.equal(store.loadWorkflows().some(isStudio), false);
});

test('a saved film launches by id only for its owner until explicitly published', (t) => {
  const saved = { ...savedStudio(), name: 'Renamed film' };
  const { flows, state, sessions, store } = harness(t, saved);
  const foreign = harness(t, undefined, 'another-account').flows;
  foreign.setShared([saved]);
  assert.deepEqual(foreign.listShared(), []);
  assert.throws(() => foreign.attachPending('s', { workflowId: saved.id }), /no longer exists/);
  const rows = flows.list();
  assert.equal(workflowCards([], rows).filter(isStudio).length, 1);
  flows.attachPending('s', { workflowId: saved.id }, [{ model: 'claude-sonnet-5-5' }]);
  assert.equal(state().stepOverrides?.[0]?.model, 'claude-sonnet-5-5');
  assert.equal(state().def?.name, saved.name);
  assert.equal(state().started, false);
  const restart = new WorkflowEngine(store, sessions, () => {}, 'u');
  assert.deepEqual(restart.list().filter(isStudio).map((w) => w.id), [saved.id]);
  const published = restart.save({ ...saved, published: true });
  foreign.setShared([published]);
  assert.equal(foreign.listShared()[0]?.id, saved.id);
  foreign.setShared([{ ...published, published: false }]);
  assert.deepEqual(foreign.listShared(), []);
  restart.delete(saved.id);
  assert.ok(!new WorkflowEngine(store, sessions, () => {}, 'u').list().some(isStudio));
  assert.equal(state().def?.name, saved.name, 'existing snapshots survive deletion');
});

test('studio options use the latest complete A/B/C headings without changing the bridge values', () => {
  const answer = (text: string) => ({
    kind: 'assistant' as const,
    key: 'a1',
    blocks: [{ type: 'text' as const, text }],
  });
  const complete = answer(
    '**A. Sunrise** — The lights come on.\n### Concept B: Rain\nHook: Listen.\n- C) Fog',
  );
  assert.deepEqual(
    studioConcepts([complete]).map(({ value, label }) => [value, label]),
    [
      ['A', 'A. Sunrise'],
      ['B', 'B. Rain'],
      ['C', 'C. Fog'],
    ],
  );
  const fallback = studioConcepts([]);
  assert.deepEqual(
    fallback.map((option) => option.label),
    ['Concept A', 'Concept B', 'Concept C'],
  );
  for (const text of ['A. One\nC. Three', 'B. Two\nA. One\nC. Three', 'A. One\nB. Two\nC. Three\nC. Four']) {
    assert.deepEqual(studioConcepts([complete, answer(text)]), fallback);
  }
  assert.deepEqual(
    studioConcepts([complete, { kind: 'user', key: 'u2', ts: 2, text: 'Revise', source: 'workflow' }]),
    fallback,
  );
  const long = studioConcepts([answer('A. ' + 'x'.repeat(500) + '\nB. Rain\nC. Fog')]);
  assert.equal(long[0].description.length, 120);
});

test('Desk Crew is an art direction, with no stock dialogue, story beats or mandatory UI', () => {
  const prompts = [STUDIO_PITCH_PROMPT, STUDIO_PREVIEW_PROMPT, stageGuide].join('\n');
  assert.match(prompts, /Desk Crew.*cut-paper robots/);
  assert.match(STUDIO_PREVIEW_PROMPT, /finish:"paper"/);
  assert.match(STUDIO_PITCH_PROMPT, /#212121.*#f4eddc.*#a9c5a5/);
  assert.doesNotMatch(
    prompts,
    /Hey, I|heylines\.com|three simultaneous|three session|what ships|control over shipping/i,
  );
  const customPitch = 'Pitch three very similar ads for this series. {task}';
  const customPreview = 'Show three simultaneous cards. {outputs.pitches}';
  assert.equal(studioPitchTemplate(customPitch), customPitch);
  assert.equal(studioPreviewTemplate(customPreview), customPreview);
  const legacy = { ...WEATHER_SCENE, intro: 'Ready?', outro: 'Again!', url: 'End.' };
  assert.deepEqual(parseScene(JSON.stringify(legacy)), legacy);
});

test('private launch, multi-format inputs, pitch selection, failed preview and retry gates', async (t) => {
  const { flows, state, control, meta, finish, store } = studioHarness(t);
  assert.equal(state().def?.published, false);
  flows.packageControl({
    ...control,
    action: 'inputs',
    inputs: { [STUDIO_ID + '.formats']: [...VIDEO_FORMATS] },
  });
  assert.ok(flows.startIfPending('s', 'Build a weather app.'));
  await waitFor(() => meta.turnSource === 'workflow');
  const pitch = store
    .loadTranscript('s')
    .filter((e) => e.kind === 'user')
    .at(-1)!.data as { text: string };
  assert.match(pitch.text, /Film duration: 15–20 seconds/);
  finish('A. Sun\nB. Rain\nC. Fog');
  assert.equal(state().stepStatuses[0], 'waiting-approval');
  flows.approve('s', 0);
  assert.equal(state().stepIndex, 0);
  flows.packageControl({ ...control, action: 'pitch', pitch: 'A' });
  flows.approve('s', 0);
  await waitFor(() => state().stepIndex === 1 && meta.turnSource === 'workflow');
  assert.deepEqual(state().packageRun?.inputs?.[STUDIO_ID + '.formats'], VIDEO_FORMATS);
  assert.match(
    JSON.stringify(
      store
        .loadTranscript('s')
        .filter((e) => e.kind === 'user')
        .at(-1),
    ),
    /timeline v2/,
  );
  finish('not JSON');
  await waitFor(() => meta.status === 'error');
  flows.forceAdvance('s', 1);
  assert.equal(state().stepIndex, 1);
  assert.equal(state().packageRun?.preview, undefined);
  assert.match(state().packageRun?.status ?? '', /JSON scene/);
  assert.ok(flows.retryIfFailed('s'));
  await waitFor(() => meta.turnSource === 'workflow');
  assert.equal(state().packageRun?.executing, undefined, 'invalid scene needs a revised agent response');
});

const talkingFilm = (): Timeline => ({
  seconds: 16,
  background: '#202120',
  accent: '#a5be9a',
  brand: 'Lines',
  partner: '',
  shots: [
    { at: 0, layers: [{ kind: 'ticket', x: 50, y: 50, size: 60, text: 'Hey, I’m Lines,' }] },
    {
      at: 2,
      transition: 'push',
      layers: [
        { kind: 'robot', x: 19, y: 50, size: 28, pose: 'talk', move: [[1.5, 23, 55, 32, 6]] },
        { kind: 'wave', x: 50, y: 45, size: 24 },
        { kind: 'mic', x: 78, y: 45, size: 21 },
        { kind: 'composer', x: 50, y: 82, size: 74, text: 'Rename the API field.', start: 0.4, end: 4 },
      ],
      sounds: [{ kind: 'robot', at: 0.5, duration: 2, notes: [208, 153, 279, 196] }],
    },
    {
      at: 6,
      layers: [{ kind: 'text', x: 50, y: 55, size: 70, text: 'You decide what ships.' }],
      sounds: [{ kind: 'tone', at: 0.2, duration: 0.5, wave: 'triangle', hz: 523 }],
    },
    { at: 13, layers: [{ kind: 'text', x: 50, y: 50, size: 67, text: 'Find me at heylines.com.' }] },
  ],
});

test('whole-film durations exclude individual holds, timestamps, offsets and ranges', () => {
  for (const text of [
    'Make it 12 seconds.',
    '12s',
    'Try a 12-second version',
    '12 sec total',
    'Cut to 12s',
    'Duration: 12s',
    'Can we do 12s?',
    'Shorten it to 12s.',
  ])
    assert.equal(requestedDuration(text), '12', text);
  for (const text of [
    'Hold the last shot for 8 seconds',
    'Cut at 12s',
    'Try 12s longer',
    '15–20 second film',
    '15 to 20 seconds',
    'Make it 12.5s',
    'Start music at 10s',
    'Try 10–12 seconds',
    'Shorten it by 6 seconds',
  ])
    assert.equal(requestedDuration(text), undefined, text);
  assert.equal(requestedDuration('Go back to the default duration'), '');
  assert.equal(requestedDuration('Let’s go back to 15–20s'), '');
});

test('automatic and exact durations, directed shots and long cues validate before encoding', (t) => {
  const root = temp(t);
  const run: PackageRun = { studioRevision: { directed: true, needs: [] } };
  const draft = (scene: unknown) => studioDraft(root, run, JSON.stringify(scene));
  assert.throws(() => draft(WEATHER_SCENE), /Desk Crew timeline/);
  assert.throws(() => draft({ ...talkingFilm(), shots: [talkingFilm().shots[0]] }), /cut-paper robot/);
  const extended = talkingFilm();
  extended.seconds = 30;
  extended.shots[3].at = 26;
  extended.track = [
    { kind: 'tone', at: 1, duration: 29 },
    { kind: 'click', at: 29, duration: 1 },
  ];
  assert.throws(() => draft(extended), /15–20/);
  run.inputs = { [STUDIO_DURATION_INPUT]: ['30'] };
  assert.deepEqual(draft(extended).scene, extended);
  assert.throws(() => draft(talkingFilm()), /exactly 30 seconds/);
  assert.throws(() => draft({ ...extended, seconds: 31 }), /seconds/);
  run.inputs[STUDIO_DURATION_INPUT] = ['6'];
  assert.equal(
    draft({ ...talkingFilm(), seconds: 6, shots: talkingFilm().shots.slice(0, 2) }).scene.seconds,
    6,
  );
});

test('pitch and preview edits retime the same run and invalid retries retain the latest length', async (t) => {
  const { flows, state, meta, control, store, finish } = studioHarness(t);
  const last = () =>
    store
      .loadTranscript('s')
      .filter((e) => e.kind === 'user')
      .at(-1)!.data as {
      text: string;
      step: { userText: string };
    };
  flows.packageControl({
    ...control,
    action: 'inputs',
    inputs: { [STUDIO_DURATION_INPUT]: ['25'], [STUDIO_ID + '.formats']: ['square'] },
  });
  assert.ok(flows.startIfPending('s', 'A 16-second ad about debugging.'));
  await waitFor(() => meta.turnSource === 'workflow');
  assert.match(last().text, /exactly 25 seconds/);
  finish('A. Sun\nB. Rain\nC. Fog');
  assert.ok(flows.iterateIfWaiting('s', 'Make it 12 seconds.'));
  assert.match(last().text, /exactly 12 seconds/);
  assert.equal(last().step.userText, 'Make it 12 seconds.');
  finish('A. Cat\nB. Mug\nC. Book');
  flows.packageControl({ ...control, action: 'pitch', pitch: 'B' });
  flows.approve('s', 0);
  await waitFor(() => state().stepIndex === 1 && meta.turnSource === 'workflow');
  assert.match(last().text, /exactly 12 seconds/);
  assert.equal(state().packageRun?.studioRevision?.finish, 'paper');
  finish(JSON.stringify(talkingFilm()));
  await waitFor(() => meta.status === 'error');
  assert.match(meta.errorMessage!, /exactly 12 seconds/);
  assert.ok(flows.retryIfFailed('s'));
  await waitFor(() => meta.turnSource === 'workflow');
  assert.match(last().text, /Retime the shots/);
  finish('bad JSON');
  await waitFor(() => meta.status === 'error');
  assert.ok(flows.iterateIfWaiting('s', 'Try a 22-second cut.'));
  assert.match(last().text, /exactly 22 seconds/);
  assert.deepEqual(state().packageRun?.inputs, {
    [STUDIO_DURATION_INPUT]: ['22'],
    [STUDIO_ID + '.formats']: ['square'],
  });
});

test('recent staging is local, scoped, deduplicated and free of private text at both creative steps', async (t) => {
  const { flows, sessions, meta, root, control, store, state, finish } = studioHarness(t);
  const dir = path.join(root, 'workflow-artifacts');
  fs.mkdirSync(dir);
  const past = (data: string): SessionMeta => {
    const preview = randomUUID();
    fs.writeFileSync(path.join(dir, preview), data);
    return {
      ...meta,
      id: randomUUID(),
      workflow: { ...state(), task: 'Private task', packageRun: { preview } },
    };
  };
  const film = talkingFilm();
  film.brand = 'Private company';
  const old = past(JSON.stringify(film));
  const foreign = past(JSON.stringify(WEATHER_SCENE));
  const list = [
    { ...foreign, cwd: root + '/other' },
    { ...foreign, readOnly: true },
    { ...foreign, id: meta.id },
    past('corrupted'),
    past('x'.repeat(200000)),
    old,
    past(JSON.stringify(film)),
  ];
  assert.deepEqual(recentStudioFilms(root, meta, list), [studioOutline(film)]);
  const second = talkingFilm();
  second.shots[1].layers = [{ kind: 'robot', x: 50, y: 50, size: 60, pose: 'talk' }];
  second.shots[2].layers = [{ kind: 'book', x: 50, y: 50, size: 38 }];
  list.push(past(JSON.stringify(second)));
  sessions.list = () => [meta, ...list];
  assert.ok(flows.startIfPending('s', 'Make a new 16-second film.'));
  await waitFor(() => meta.turnSource === 'workflow');
  const checkPrompt = () => {
    const { text } = store
      .loadTranscript('s')
      .filter((e) => e.kind === 'user')
      .at(-1)!.data as { text: string };
    assert.match(text, /Recent films in this project/);
    assert.match(
      text,
      /Recurring choices worth rethinking: opens with ticket, ends with text, predominant sound: robot/,
    );
    assert.match(text, /robot\(talk\)/);
    assert.match(text, /robot\+tone/);
    assert.match(text, /exactly 16 seconds/);
    assert.doesNotMatch(text, /Private|Rename the API|heylines|3 sessions/);
    assert.ok(!text.includes(old.id) && !text.includes(root));
  };
  checkPrompt();
  finish('A. Paper\nB. Ink\nC. Stamp');
  flows.packageControl({ ...control, action: 'pitch', pitch: 'C' });
  flows.approve('s', 0);
  await waitFor(() => state().stepIndex === 1 && meta.turnSource === 'workflow');
  checkPrompt();
  assert.match(
    studioDraft(root, state().packageRun!, JSON.stringify(talkingFilm())).changes!,
    /Similar staging/,
  );
});

// A scored 18-second film with 89 beats on the track and 32 local effects.
function scoredFilm() {
  const film = talkingFilm();
  film.seconds = 18;
  film.track = Array.from({ length: 89 }, (_, i) => ({
    kind: 'tone' as const,
    at: i / 5,
    duration: 0.15,
    hz: 220 + i,
    wave: 'triangle' as const,
  }));
  film.shots[0].sounds = Array.from({ length: 30 }, (_, i) => ({
    kind: 'click' as const,
    at: i / 20,
    duration: 0.04,
  }));
  return film;
}

test('a dense score retains every cue, including audio past the old track and shot limits', async () => {
  const film = scoredFilm();
  const parsed = parseScene(JSON.stringify(film));
  assert.deepEqual(parsed, film);
  const { score } = await import(new URL('./studio.mjs', import.meta.url).href);
  const audio: Float32Array = score(parsed);
  assert.ok(audio.subarray(17.6 * 96000).some((v) => Math.abs(v) > 0.05));
  film.track![88].duration = 1;
  assert.throws(() => parseScene(JSON.stringify(film)), /Track sound 89 extends past the cut/);
  film.track![88].duration = 0.15;
  film.shots[0].sounds![29].notes = new Array(65).fill(440);
  assert.throws(() => parseScene(JSON.stringify(film)), /shots.0.sounds.29.notes/);
});

test('track and shot sounds share one bounded cue and duration budget, including source round trips', async () => {
  const film = talkingFilm();
  const click = { kind: 'click' as const, at: 0, duration: 0.1, gain: 0.08 };
  film.track = new Array(638).fill(click); // The shots contain two more cues.
  assert.ok(JSON.stringify(film, null, 2).length > 48000);
  const accepted = parseScene(JSON.stringify(film));
  const source = unzipSync(await editableSource(accepted, ['landscape']));
  assert.deepEqual(parseScene(Buffer.from(source['scene.json']).toString()), film);
  film.shots[0].sounds = [click];
  assert.throws(() => parseScene(JSON.stringify(film)), /641 sound cues.*640/);
  film.track = new Array(8).fill({ kind: 'noise', at: 0, duration: 15 });
  assert.throws(() => parseScene(JSON.stringify(film)), /120 seconds of combined audio/);
});

test('a written size in a draft is recoverable without changing captions or accepting it in stored scenes', (t) => {
  const root = temp(t);
  const run: PackageRun = { studioRevision: { directed: true, needs: [] } };
  const film = talkingFilm();
  film.shots[0].layers[0].text = 'Keep "size": eighty, [one, two] and \\ unchanged.';
  film.shots[3].layers.unshift({ kind: 'rect', x: 50.5, y: 51.5, size: 80, height: 84 });
  const json = JSON.stringify(film);
  const response = json.replace('"size":80', '"size": eighty');
  assert.throws(() => parseScene(response), /JSON scene/);
  const recovered = studioDraft(root, run, response);
  assert.deepEqual(recovered.scene, film);
  assert.match(recovered.changes!, /written numbers/);
  assert.equal(studioDraft(root, run, json).changes, undefined);
  const moves = response.replace('[1.5,23,55,32,6]', '[1.5,twenty-three,fifty five,32,six]');
  assert.deepEqual(
    studioDraft(root, run, 'Revised.\n\x60\x60\x60json\n' + moves + '\n\x60\x60\x60').scene,
    film,
  );
  for (const invalid of ['"eighty"', 'eighty-ish', 'eighty + 1', 'eighty zero', 'zero', 'undefined']) {
    assert.throws(
      () => studioDraft(root, run, json.replace('"size":80', '"size":' + invalid)),
      /JSON scene|Invalid timeline/,
    );
  }
  assert.throws(() => studioDraft(root, run, response + '\n' + json), /JSON scene/);
  assert.throws(() => studioDraft(root, run, response.slice(0, -1)), /JSON scene/);
  assert.throws(() => studioDraft(root, run, response.replace('"seconds":16', '"seconds":forty')), /seconds/);
  assert.throws(() => studioDraft(root, run, response.replace('"brand":"Lines"', '"brand":eighty')), /brand/);
});

test('one timeline may follow an explanation, without silently dropping unsupported instructions', () => {
  const film = talkingFilm();
  const data = JSON.stringify(film);
  const fence = '\x60\x60\x60';
  assert.deepEqual(parseScene('I animated the mic.\n\n' + data), film);
  assert.deepEqual(parseScene('Here is the cut.\n' + fence + 'json\n' + data + '\n' + fence), film);
  assert.deepEqual(parseScene(fence + 'json\n' + data + '\n' + fence + '\nI changed the shot timing.'), film);
  assert.throws(() => parseScene(fence + 'json\n' + data + '\n' + fence + '\n' + data), /JSON scene/);
  assert.throws(() => parseScene(data + '\n' + data), /JSON scene/);
  assert.throws(() => parseScene('{"unsupported":"No narration engine"}'), /No narration engine/);
  assert.throws(() => parseScene(JSON.stringify({ ...WEATHER_SCENE, soundEffects: [] })), /soundEffects/);
  assert.throws(() => parseScene(JSON.stringify({ ...film, code: 'run()' })), /Invalid timeline/);
  for (const edit of [
    { at: 0, layers: [{ kind: 'text', x: 0, y: 0, size: 5 }] },
    { at: 1 },
    { sounds: [{ kind: 'robot', at: 1, duration: 2 }] },
    { sounds: [{ kind: 'tone', at: 0, duration: 1, hz: -200 }] },
    {
      layers: [
        {
          kind: 'logo',
          x: 40,
          y: 10,
          size: 20,
          move: [
            [1, 10, 10, 10],
            [0.5, 20, 20, 20],
          ],
        },
      ],
    },
    { layers: [{ kind: 'mic', x: 50, y: 50, size: 22, color: 'url(file:///dev/null)' }] },
    { layers: [{ kind: 'polygon', points: [[0, 0]], x: 50, y: 50, size: 20 }] },
    { layers: new Array(33).fill(film.shots[0].layers[0]) },
  ]) {
    assert.throws(() =>
      parseScene(
        JSON.stringify({
          ...film,
          shots: [{ ...film.shots[0], ...edit }, ...film.shots.slice(1)],
        }),
      ),
    );
  }
  assert.throws(
    () =>
      parseScene(
        JSON.stringify({
          ...film,
          track: new Array(10).fill({ kind: 'noise', at: 0, duration: 16 }),
        }),
      ),
    /combined audio/,
  );
});

test('paper acting keys and props are bounded by the robot layer and the shot clock', (t) => {
  const film = talkingFilm();
  const root = temp(t);
  const directed: PackageRun = { studioRevision: { directed: true, needs: [], finish: 'paper' } };
  const draft = studioDraft(root, directed, JSON.stringify(film)).scene;
  assert.ok('shots' in draft && draft.finish === 'paper');
  assert.deepEqual(studioDraft(root, {}, JSON.stringify(film)).scene, film);
  assert.deepEqual(parseScene(JSON.stringify(film)), film);
  assert.equal(usesPaperTools(film), false);
  const actor = film.shots[1].layers[0];
  const parse = (overrides: object) => {
    film.shots[1].layers[0] = { ...actor, ...overrides };
    return parseScene(JSON.stringify(film));
  };
  for (const edit of [
    { kind: 'rect', prop: 'book' },
    { prop: 'unknown' },
    { finish: 'paper' },
    { act: [[0, 2, 0, 0, 'open']] },
    { act: [[0, 0, 0, 0, 'sad']] },
    { act: [[0, 0, 0, 46, 'blink']] },
    { start: 1, act: [[0, 0, 0, 0, 'wide']] },
    { end: 2, hand: [[3, 25, 40, 0]] },
    {
      hand: [
        [0, 35, 20, 0],
        [0, 30, 18, 0],
      ],
    },
    { hand: [[0, 90, 20, 0]] },
  ])
    assert.throws(() => parse(edit));
  assert.ok(usesPaperTools(parse({ hand: [[0, 35, 20, 0]] })));
  assert.ok(usesPaperTools(parse({ act: [[0, 0, 0, 2, 'open']] })));
  assert.ok(usesPaperTools(parse({ kind: 'scissors' })));
});

test('the paper stage follows gaze, grip and blade contact, with reproducible sound and editable source', async () => {
  const { frame, score } = await import(new URL('./studio.mjs', import.meta.url).href);
  const film = talkingFilm();
  film.finish = 'paper';
  const actor = film.shots[1].layers[0];
  actor.act = [
    [0, -1, 0, 0, 'open'],
    [1, 1, 1, 12, 'tired'],
    [2, 0, 0, 0, 'blink'],
  ];
  actor.hand = [
    [0, 33, 12, -30],
    [1, 65, 0, 0],
  ];
  actor.prop = 'scissors';
  film.track = [{ kind: 'snip', at: 3, duration: 0.17 }];
  film.shots[1].sounds = [
    { kind: 'pluck', at: 0, duration: 0.3, notes: [440, 330] },
    { kind: 'rustle', at: 0.5, duration: 0.2 },
    { kind: 'snap', at: 1.5, duration: 0.2 },
  ];
  const draw = (f: Timeline) => frame(f, 'landscape', 36) as string;
  const svg = draw(film);
  assert.ok(svg.includes('url(#grain)') && !/NaN|undefined|Infinity/.test(svg));
  assert.ok(draw(film) === svg);
  for (const key of ['act', 'hand', 'prop'] as const) {
    const changed = structuredClone(film);
    delete changed.shots[1].layers[0][key];
    assert.ok(draw(changed) !== svg, key);
  }
  const open = structuredClone(film);
  open.track = [];
  assert.ok(draw(open) !== svg);
  open.shots[1].sounds!.push({ kind: 'snip', at: 1, duration: 0.17 });
  assert.ok(draw(open) === svg, 'shot and track clocks agree on blade contact');
  const audio: Float32Array = score(film);
  assert.ok(audio.every(Number.isFinite));
  assert.ok(Buffer.from(audio.buffer).equals(Buffer.from(score(film).buffer)));
  for (const time of [2, 2.5, 3, 3.5]) {
    assert.ok(audio.subarray(time * 96000, (time + 0.1) * 96000).some((v) => Math.abs(v) > 0.02));
  }
  const files = unzipSync(await editableSource(film, ['landscape']));
  assert.deepEqual(parseScene(Buffer.from(files['scene.json']).toString()), film);
});

test('keyframes, cut order and synthesized performance affect the actual frames and audio', async () => {
  const { frame, score } = await import(new URL('./studio.mjs', import.meta.url).href);
  const film = talkingFilm();
  const silent = talkingFilm();
  silent.shots[1].sounds = [];
  const still = talkingFilm();
  still.shots[1].layers[0].move = [];
  const recut = talkingFilm();
  recut.shots[2].at = 5;
  for (const format of VIDEO_FORMATS) {
    for (const preview of [true, false]) {
      const draw = (f: Timeline, at: number) => frame(f, format, at, preview) as string;
      assert.equal(draw(film, 12), draw(silent, 12));
      const speaking = draw(film, 39);
      assert.ok(speaking !== draw(silent, 39), 'mouth, mic and waveform follow robot audio');
      assert.ok(speaking !== draw(still, 39), 'changing the path moves the actor');
      assert.ok(draw(film, 65) !== draw(recut, 65), 'moving a cut changes the sequence');
      assert.match(draw(film, 70), /Rename the API field/);
      assert.doesNotMatch(speaking, /NaN|undefined|Infinity|Kubi/);
    }
  }
  const audio: Float32Array = score(film);
  const other: Float32Array = score(silent);
  assert.equal(audio.length, film.seconds * 48000 * 2);
  assert.ok(audio.every((v) => Number.isFinite(v) && Math.abs(v) <= 1));
  assert.deepEqual(audio, score(film));
  const voice = audio.subarray(2.5 * 96000, 4.5 * 96000);
  assert.ok(voice.some((v) => Math.abs(v) > 0.05));
  assert.ok(other.subarray(2.5 * 96000, 4.5 * 96000).every((v) => !v));
  assert.deepEqual(audio.subarray(5 * 96000), other.subarray(5 * 96000));
  const source = unzipSync(await editableSource(film, ['landscape']));
  assert.deepEqual(parseScene(Buffer.from(source['scene.json']).toString()), film);
  assert.match(Buffer.from(source['studio.mjs']).toString(), /timelineScore/);
});

test('revision checks preserve targeted edits and reject stand-ins for voice, pickup or motion', () => {
  const film = talkingFilm();
  const copy = talkingFilm();
  copy.shots[0].layers[0].text = 'One small edit';
  const need = revisionNeeds(
    'Hear a robot sound while it speaks to the mic and show Lines picking up voice.',
  );
  assert.throws(() => reviewRevision(film, film, []), /repeats/);
  assert.equal(reviewRevision(film, copy, revisionNeeds('Only change the caption')), 'Changed copy.');
  assert.throws(() => reviewRevision(film, copy, revisionNeeds('I don’t see much difference')), /motion/);
  assert.throws(() => reviewRevision(film, copy, revisionNeeds('Change the music')), /sound/);
  assert.throws(() => reviewRevision(film, copy, revisionNeeds('Change the pacing')), /timing/);
  assert.deepEqual(revisionNeeds('Keep the motion, change the music.'), ['sound']);
  assert.deepEqual(revisionNeeds('Keep the music but change the staging.'), ['action']);
  assert.deepEqual(revisionNeeds('Show a mic on the desk.'), []);
  assert.deepEqual(revisionNeeds('A robot building a desk, with original sound design.'), ['sound']);
  assert.deepEqual(revisionNeeds('A totally different soundtrack'), ['sound']);
  assert.deepEqual(revisionNeeds('It still looks the same'), ['action', 'structure']);
  const retimed = talkingFilm();
  retimed.shots[1].layers[0].move![0][0] = 1;
  assert.match(reviewRevision(film, retimed, revisionNeeds('Change the pacing'))!, /timing/);
  const fake = { ...WEATHER_SCENE, question: 'BZZT!', transpose: -4 };
  assert.throws(() => reviewRevision(WEATHER_SCENE, fake, revisionNeeds('New sound effects')), /sound/);
  assert.throws(() => reviewRevision(WEATHER_SCENE, fake, need), /audible robot/);
  assert.match(reviewRevision(fake, film, need)!, /staging.*sound/);
  const bad = talkingFilm();
  bad.shots[1].layers[0].end = 0.4;
  assert.throws(() => reviewRevision(fake, bad, need), /overlapping/);
  bad.shots[1].layers = [film.shots[1].layers[0]];
  assert.throws(() => reviewRevision(fake, bad, need), /microphone/);
  bad.shots[2].layers.push(film.shots[1].layers[2]);
  bad.shots[2].sounds!.push({ kind: 'robot', at: 1, duration: 1 });
  assert.throws(() => reviewRevision(fake, bad, need), /microphone/);
  const muted = talkingFilm();
  muted.shots[1].sounds![0].gain = 0;
  assert.throws(() => reviewRevision(fake, muted, need), /audible robot/);
  const track = talkingFilm();
  track.track = [{ kind: 'robot', at: 2.5, duration: 1.5 }];
  track.shots[1].sounds = [];
  assert.match(reviewRevision(fake, track, need)!, /sound/);
});

test('fresh direction rejects superficial recuts but allows targeted edits and a new storyboard', () => {
  const previous = talkingFilm();
  const film = talkingFilm();
  film.accent = '#bbabab';
  film.shots[1].layers[0].x += 2;
  film.shots[1].layers[0].move![0][0] += 0.1;
  film.shots[2].layers[0].text = 'New title';
  film.shots[3].at += 1;
  film.shots.splice(2, 0, { at: 5, layers: [{ kind: 'logo', x: 40, y: 40, size: 15 }] });
  for (const feedback of [
    'It feels repetitive',
    'Try a fresh direction',
    'Same formula',
    'Give me a new take',
  ]) {
    assert.throws(() => reviewRevision(previous, film, revisionNeeds(feedback)), /storyboard/);
  }
  assert.match(reviewRevision(previous, film, revisionNeeds('Adjust the timing'))!, /timing/);
  film.shots[0].layers = [{ kind: 'robot', pose: 'hold', x: 50, y: 50, size: 62 }];
  film.shots[1].layers = [{ kind: 'book', x: 50, y: 50, size: 38 }];
  assert.match(reviewRevision(previous, film, revisionNeeds('A new direction'))!, /staging/);
});

test('a requested rethink gets the old staging to avoid and can retry a rejected near-copy', async (t) => {
  const { root, meta, state, flows, control, store, finish } = studioHarness(t);
  const wf = state();
  const base = randomUUID();
  fs.mkdirSync(path.join(root, 'workflow-artifacts'));
  fs.writeFileSync(path.join(root, 'workflow-artifacts', base), JSON.stringify(talkingFilm()));
  wf.started = true;
  wf.stepIndex = 1;
  wf.stepStatuses = ['done', 'waiting-approval', 'pending'];
  wf.packageRun = { preview: base, approved: base, pitch: 'A', inputs: resolveInputs([studioPackage]) };
  const prompt = () =>
    (
      store
        .loadTranscript('s')
        .filter((e) => e.kind === 'user')
        .at(-1)!.data as { text: string }
    ).text;
  assert.ok(flows.iterateIfWaiting('s', 'Feels repetitive. Try a new direction.'));
  assert.match(prompt(), /Previous staging to avoid:.*robot\(talk\)/);
  assert.doesNotMatch(prompt(), /Rename the API|"shots"|heylines/);
  const copy = talkingFilm();
  copy.shots[1].layers[0].x += 1;
  finish(JSON.stringify(copy));
  await waitFor(() => meta.status === 'error');
  assert.match(meta.errorMessage!, /storyboard/);
  assert.equal(wf.packageRun.approved, undefined);
  assert.ok(flows.retryIfFailed('s'));
  await waitFor(() => meta.turnSource === 'workflow');
  assert.match(prompt(), /Resolve this issue.*storyboard/);
  assert.doesNotMatch(prompt(), /Rename the API/);
  assert.equal(wf.packageRun.studioRevision?.base, base);
});

test('master approval is bound to the exact directed shots, score, formats and renderer', async (t) => {
  const root = temp(t);
  const film = talkingFilm();
  const preview = '466b60e7-b99d-4040-9c2c-ddd96241a1ef';
  fs.mkdirSync(path.join(root, 'workflow-artifacts'));
  const file = path.join(root, 'workflow-artifacts', preview);
  const frozen = JSON.stringify(parseScene(JSON.stringify(film)));
  const identity = (digest: string) => sha256(canonicalize({ frozen, formats: ['landscape'], digest }));
  const render = (scene: Timeline, digest = studioPackage.digest, format = 'landscape') => {
    fs.writeFileSync(file, JSON.stringify(scene));
    const request = job();
    request.input.inputs = { [STUDIO_ID + '.formats']: [format] };
    return runPackage(
      { root, owner: 'u' },
      {
        ...request,
        run: { preview, approved: preview, sceneHash: identity(digest) },
        pin: originalStudio,
        action: { packageId: STUDIO_ID, tool: 'final', mode: 'run' },
      },
    );
  };
  const altered = talkingFilm();
  altered.shots[1].layers[0].move![0][1] += 5;
  const resound = talkingFilm();
  resound.shots[1].sounds![0].notes![0] += 30;
  for (const edit of [altered, resound]) await assert.rejects(render(edit), /preview changed/);
  await assert.rejects(render(film, originalDigest), /preview changed/);
  await assert.rejects(render(film, studioPackage.digest, 'vertical'), /preview changed/);
});

test('1.1.0 approvals cover prior stage instructions only, including older saved workflows', async (t) => {
  const root = temp(t);
  const preview = randomUUID();
  fs.mkdirSync(path.join(root, 'workflow-artifacts'));
  const check = (scene: Timeline, pin: typeof studioPackage = timelineStudio) => {
    const frozen = JSON.stringify(parseScene(JSON.stringify(scene)));
    fs.writeFileSync(path.join(root, 'workflow-artifacts', preview), frozen);
    const formats = ['landscape'];
    const sceneHash = sha256(canonicalize({ frozen, formats, digest: timelineDigest }));
    const request = job();
    request.input.inputs = { [STUDIO_ID + '.formats']: formats };
    return runPackage(
      { root, owner: 'u' },
      {
        ...request,
        pin,
        run: { preview, approved: preview, sceneHash },
        action: { packageId: STUDIO_ID, tool: 'final', mode: 'run' },
        signal: AbortSignal.abort(Error('Reached encoder gate')),
      },
    );
  };
  await assert.rejects(check(talkingFilm()), /Reached encoder gate/);
  await assert.rejects(check(talkingFilm(), originalStudio), /Reached encoder gate/);
  await assert.rejects(check(talkingFilm(), studioPackage), /preview changed/);
  await assert.rejects(check({ ...talkingFilm(), finish: 'paper' }), /preview changed/);
  await assert.rejects(
    check({ ...talkingFilm(), track: [{ kind: 'pluck', at: 1, duration: 0.4 }] }),
    /preview changed/,
  );
  const held = talkingFilm();
  held.shots[1].layers[0].prop = 'mug';
  await assert.rejects(check(held), /preview changed/);
});

test('a saved preview receives the new guide and last rendered scene, including on rejected edit retries', async (t) => {
  const { flows, state, meta, control, store, root, finish } = studioHarness(t);
  const wf = state();
  wf.def!.packages = [originalStudio];
  wf.started = true;
  wf.stepIndex = 1;
  wf.stepStatuses = ['done', 'waiting-approval', 'pending'];
  const base = '466b60e7-b99d-4040-9c2c-ddd96241a1ef';
  fs.mkdirSync(path.join(root, 'workflow-artifacts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workflow-artifacts', base), JSON.stringify(WEATHER_SCENE));
  wf.packageRun = {
    pitch: 'B',
    preview: base,
    approved: base,
    inputs: resolveInputs([originalStudio]),
    result: { step: 1, text: 'Previews ready' },
  };
  const brief = 'Make the robot speak and show the microphone picking up the voice.';
  assert.ok(flows.iterateIfWaiting('s', brief));
  const last = () =>
    store
      .loadTranscript('s')
      .filter((e) => e.kind === 'user')
      .at(-1)!.data as { text: string; step: { userText: string } };
  assert.equal(last().step.userText, brief);
  assert.match(last().text, /timeline v2/);
  assert.match(last().text, /640 sound cues and 120 seconds of combined audio/);
  assert.match(last().text, /up to 64 notes/);
  assert.match(last().text, /Selected concept: B/);
  assert.ok(last().text.includes(JSON.stringify(WEATHER_SCENE)));
  assert.equal(wf.packageRun.approved, undefined);
  assert.equal(wf.packageRun.preview, undefined);
  finish('Only the pitch changed.\n\n' + JSON.stringify({ ...WEATHER_SCENE, transpose: 5 }));
  await waitFor(() => meta.status === 'error');
  assert.match(meta.errorMessage!, /audible robot/);
  flows.approve('s', 1);
  assert.equal(wf.stepIndex, 1);
  assert.ok(flows.retryIfFailed('s'));
  await waitFor(() => meta.turnSource === 'workflow');
  assert.match(last().text, /audible robot/);
  assert.equal(last().text.split('timeline v2').length, 2);
  assert.equal(last().step.userText, brief);
  assert.equal(wf.packageRun.studioRevision?.base, base);
});

test('tool-only steps do not invoke an agent, native permission is specific to one live request', async (t) => {
  const { root, flows, meta, state, control } = harness(t);
  const pin = await registerPackage(
    { root, owner: 'u' },
    bundle('node', 'process.stdout.write(JSON.stringify({text:"approved"}))'),
  );
  const def: WorkflowDef = {
    id: '',
    name: 'Host',
    steps: [
      {
        name: 'test',
        packages: [pin],
        promptTemplate: 'Run',
        model: DEFAULT_MODEL,
        autoAdvance: true,
        freshStart: false,
        permissionMode: 'default',
        packageTool: job().action,
      },
    ],
  };
  flows.attach('s', flows.save(def).id);
  flows.startIfPending('s', 'task');
  await waitFor(() => !!state().packageRun?.nativeRequest);
  const token = state().packageRun!.nativeRequest!.token;
  flows.packageControl({ ...control, action: 'native', token: 'wrong' });
  assert.equal(state().packageRun?.nativeRequest?.token, token);
  flows.packageControl({ ...control, action: 'native', token });
  await waitFor(() => meta.status === 'idle');
  assert.equal(state().lastStepOutput, 'approved');
  assert.equal(state().packageRun?.nativeRequest, undefined);
});

async function retrySavedPreview(
  t: TestContext,
  pitch: 'A' | 'B',
  text: string,
  status: string,
  expected = parseScene(text),
) {
  const ctx = studioHarness(t);
  const { flows, state, control, meta, root, sessions, store } = ctx;
  const workflow = state();
  workflow.def!.packages = [originalStudio];
  workflow.started = true;
  workflow.stepIndex = 1;
  workflow.stepStatuses = ['done', 'waiting-approval', 'pending'];
  workflow.stepFailure = 'turn';
  workflow.packageRun = { pitch, inputs: resolveInputs([originalStudio]), status };
  store.appendTranscript('s', {
    seq: 1,
    ts: 1,
    kind: 'user',
    data: { text: 'Render concept ' + pitch + '.' },
  });
  store.appendTranscript('s', {
    seq: 2,
    ts: 2,
    kind: 'sdk',
    data: { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } },
  });
  sessions.failTurn('s', status);
  assert.ok(flows.retryIfFailed('s'));
  assert.equal(workflow.packageRun.executing, 'transform');
  await waitFor(() => meta.status !== 'running', 110000);
  assert.equal(meta.status, 'waiting-approval', meta.errorMessage);
  assert.equal(store.loadTranscript('s').filter((e) => e.kind === 'user').length, 1);
  assert.equal(workflow.stepIndex, 1);
  assert.equal(workflow.packageRun.pitch, pitch);
  assert.equal(workflow.packageRun.approved, undefined);
  const first = workflow.packageRun.preview;
  assert.ok(first);
  const file = path.join(root, 'workflow-artifacts', first);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), expected);
  return { ...ctx, first, file };
}

test(
  'Retry repairs a saved written number locally and parks the rendered preview for approval',
  { skip: !process.env.LINES_TEST_VIDEO, timeout: 120000 },
  async (t) => {
    const film = talkingFilm();
    film.shots[3].layers.unshift({ kind: 'rect', x: 50.5, y: 51.5, size: 80, height: 84 });
    const { state, root } = await retrySavedPreview(
      t,
      'A',
      JSON.stringify(film).replace('"size":80', '"size": eighty'),
      'Expected a complete JSON scene. Ask for a corrected revision.',
      film,
    );
    const run = state().packageRun!;
    assert.deepEqual(
      run.artifacts!.map((a) => a.kind),
      ['preview', 'source', 'bundle'],
    );
    assert.match(run.artifacts![0].changes!, /written numbers/);
    const source = unzipSync(fs.readFileSync(path.join(root, 'workflow-artifacts', run.source!)));
    assert.deepEqual(parseScene(Buffer.from(source['scene.json']).toString()), film);
  },
);

test(
  'Retry recovers a score rejected by the former track limit without another model turn',
  { skip: !process.env.LINES_TEST_VIDEO, timeout: 120000 },
  async (t) => {
    const film = scoredFilm();
    const { state, root } = await retrySavedPreview(
      t,
      'A',
      JSON.stringify(film),
      'Invalid timeline track. Too big: expected array to have <=64 items',
    );
    const run = state().packageRun!;
    assert.deepEqual(
      run.artifacts!.map((a) => a.kind),
      ['preview', 'source', 'bundle'],
    );
    const source = unzipSync(fs.readFileSync(path.join(root, 'workflow-artifacts', run.source!)));
    assert.deepEqual(parseScene(Buffer.from(source['scene.json']).toString()), film);
  },
);

test(
  'Retry reuses a valid 1.0.0 solo scene and its next timeline revision needs fresh approval',
  { skip: !process.env.LINES_TEST_VIDEO, timeout: 240000 },
  async (t) => {
    const status = 'Missing or invalid scene field "partner". Ask for a revised scene.';
    const text = JSON.stringify({ ...WEATHER_SCENE, seconds: 15, partner: '', appName: 'Voice mode' });
    const { flows, state, meta, root, finish, file, first } = await retrySavedPreview(t, 'B', text, status);
    assert.ok(flows.iterateIfWaiting('s', 'Show microphone pickup and let me hear the robot speak.'));
    await waitFor(() => meta.turnSource === 'workflow');
    finish('The mouth and microphone share the audio envelope.\n\n' + JSON.stringify(talkingFilm()));
    await waitFor(() => meta.status === 'waiting-approval' || meta.status === 'error', 90000);
    assert.equal(meta.status, 'waiting-approval', meta.errorMessage);
    const next = state().packageRun!;
    assert.ok(next.preview && next.preview !== first);
    assert.equal(next.approved, undefined);
    assert.equal(
      next.artifacts!.some((a) => a.kind === 'master'),
      false,
    );
    assert.match(
      next.artifacts!.find((a) => a.revision === 2 && a.kind === 'preview')!.changes!,
      /staging.*sound/,
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), parseScene(text));
    flows.approve('s', 1);
    await waitFor(() => meta.status === 'idle' || meta.status === 'error', 90000);
    assert.equal(meta.status, 'idle', meta.errorMessage);
    const bundle = unzipSync(
      fs.readFileSync(path.join(root, 'workflow-artifacts', next.artifacts!.at(-1)!.id)),
    );
    assert.ok(bundle['Desk-Crew-r2-landscape.mp4'].length > 10000);
    const source = unzipSync(bundle['Desk-Crew-r2-source.zip']);
    assert.deepEqual(parseScene(Buffer.from(source['scene.json']).toString()), talkingFilm());
  },
);

test(
  'real Video Studio render, feedback invalidation and approved masters',
  { skip: !process.env.LINES_TEST_VIDEO, timeout: 600000 },
  async (t) => {
    const { flows, state, control, meta, finish, root } = studioHarness(t);
    flows.packageControl({
      ...control,
      action: 'inputs',
      inputs: { [STUDIO_ID + '.formats']: [...VIDEO_FORMATS] },
    });
    flows.startIfPending('s', 'Turn a sketch into a weather app.');
    await waitFor(() => meta.turnSource === 'workflow');
    finish('A. Sun\nB. Rain\nC. Fog');
    flows.packageControl({ ...control, action: 'pitch', pitch: 'A' });
    flows.approve('s', 0);
    await waitFor(() => state().stepIndex === 1 && meta.turnSource === 'workflow');
    for (const result of ['17°C', '18°C']) {
      if (result === '18°C') {
        assert.ok(flows.iterateIfWaiting('s', 'Make it one degree warmer. Trim to 12 seconds.'));
        assert.equal(state().packageRun?.preview, undefined);
        assert.equal(state().packageRun?.approved, undefined);
        await waitFor(() => meta.turnSource === 'workflow');
      }
      const film = talkingFilm();
      film.shots[2].layers[0].text = result;
      if (result === '18°C') {
        film.seconds = 12;
        film.shots[3].at = 9;
      }
      finish(JSON.stringify(film));
      await waitFor(() => meta.status === 'waiting-approval' || meta.status === 'error', 120000);
      assert.equal(meta.status, 'waiting-approval', meta.errorMessage);
      assert.ok(state().packageRun?.preview);
    }
    flows.approve('s', 1);
    await waitFor(() => meta.status === 'idle' || meta.status === 'error', 360000);
    assert.equal(meta.status, 'idle', meta.errorMessage);
    assert.match(state().packageRun!.status!, /Masters ready · 12s/);
    const files = state().packageRun!.artifacts!;
    assert.equal(files.filter((a) => a.kind === 'preview').length, 6);
    assert.equal(files.filter((a) => a.kind === 'master').length, 3);
    const all = unzipSync(fs.readFileSync(path.join(root, 'workflow-artifacts', files.at(-1)!.id)));
    assert.equal(Object.keys(all).length, 4);
    for (const format of VIDEO_FORMATS) {
      const movie = Buffer.from(all['Desk-Crew-r2-' + format + '.mp4']);
      // FFmpeg uses a version 0 movie header for these short exports.
      const header = movie.indexOf('mvhd');
      assert.ok(header > 0);
      assert.equal(movie[header + 4], 0);
      const seconds = movie.readUInt32BE(header + 20) / movie.readUInt32BE(header + 16);
      assert.ok(Math.abs(seconds - 12) < 1 / 12, format + ' duration was ' + seconds);
    }
    const source = unzipSync(all['Desk-Crew-r2-source.zip']);
    const saved = JSON.parse(Buffer.from(source['scene.json']).toString());
    assert.equal(saved.shots[2].layers[0].text, '18°C');
    assert.equal(saved.finish, 'paper');
  },
);
