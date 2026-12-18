// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import type { StepContent, WorkflowDef, WorkflowState } from './types.ts';

export const VIDEO_FORMATS = ['landscape', 'vertical', 'square'] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];
export type PackageRuntime = 'js' | 'wasm' | 'native' | 'node';
export interface PackageTool {
  name: string;
  entry: string;
  runtime: PackageRuntime;
  /** Optional alternative executables keyed by Node platform-arch. */
  platforms?: Record<string, string>;
}
export interface PackageInput {
  name: string;
  label: string;
  options?: string[];
  initial?: string[];
}
export interface PackageManifest {
  id: string;
  version: string;
  tools: PackageTool[];
  inputs?: PackageInput[];
}
export interface WorkflowPackage extends PackageManifest {
  digest: string;
  ownerId: string;
  /** SHA-256 per relative file. File contents stay out of transcripts and workflow snapshots. */
  files: Record<string, string>;
}
export type PackageFiles = Record<string, string>; // relative name -> base64
export interface PackageAction {
  packageId: string;
  tool: string;
  /** A transform consumes the current assistant response. A run replaces that turn. */
  mode: 'transform' | 'run';
}
export interface RunArtifact {
  name: string;
  id: string;
  kind: 'preview' | 'master' | 'source' | 'file' | 'bundle';
  size: number;
  revision: number;
  step: number;
  /** What changed in this revision, computed from the rendered scene. */
  changes?: string;
}
export interface StudioRevision {
  /** Last successful local scene. Never usable as approval for the next preview. */
  base?: string;
  /** New stock previews use directed timelines. Legacy encoding retries keep their original contract. */
  directed?: boolean;
  /** Default for newly directed previews. Omitted on older saved responses. */
  finish?: 'paper';
  needs: ('action' | 'structure' | 'timing' | 'sound' | 'robot' | 'pickup')[];
}
export interface StudioOutline {
  shots: string[];
  pacing: string;
  sound: string;
  motifs?: string[];
}
export interface PackageRun {
  executing?: 'transform' | 'run';
  result?: { step: number; text: string };
  inputs?: Record<string, string[]>;
  pitch?: 'A' | 'B' | 'C';
  artifacts?: RunArtifact[];
  /** A preview id is a reference to a frozen, locally stored scene document. */
  preview?: string;
  approved?: string;
  source?: string;
  sceneHash?: string;
  studioRevision?: StudioRevision;
  /** Recent local staging only. No project names, captions, prompts or artifact references. */
  studioHistory?: StudioOutline[];
  status?: string;
  nativeRequest?: { digest: string; tool: string; token: string; entry: string };
}
export const TOOL_ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/;
export const HASH = /^[a-f0-9]{64}$/;
export const KEY_OK = (value: string) =>
  typeof value === 'string' && TOOL_ID.test(value) && !Object.hasOwn(Object.prototype, value);
export function packagePathOk(name: string) {
  return (
    typeof name === 'string' &&
    name.length <= 240 &&
    name
      .split('/')
      .every(
        (part) =>
          /^[a-zA-Z0-9_@+-][a-zA-Z0-9_@+. -]*$/.test(part) &&
          !/[. ]$/.test(part) &&
          !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part) &&
          !Object.hasOwn(Object.prototype, part),
      )
  );
}

export function checkManifest(m: PackageManifest, files: Record<string, string>): void {
  if (
    !m ||
    typeof m.id !== 'string' ||
    !KEY_OK(m.id) ||
    typeof m.version !== 'string' ||
    !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(m.version)
  )
    throw Error('Use a package id and semantic version.');
  if (
    !files ||
    !Object.keys(files).length ||
    Object.keys(files).length > 256 ||
    new Set(Object.keys(files).map((k) => k.toLowerCase())).size !== Object.keys(files).length ||
    !Object.keys(files).every(packagePathOk)
  )
    throw Error('Invalid, duplicate or unsafe package paths.');
  if (
    !Array.isArray(m.tools) ||
    !m.tools.length ||
    m.tools.length > 32 ||
    new Set(m.tools.map((t) => t.name)).size !== m.tools.length
  )
    throw Error('Declare 1–32 uniquely named tools.');
  for (const t of m.tools) {
    if (
      !KEY_OK(t.name) ||
      !['js', 'wasm', 'native', 'node'].includes(t.runtime) ||
      (t.platforms !== undefined &&
        (!t.platforms ||
          typeof t.platforms !== 'object' ||
          Array.isArray(t.platforms) ||
          !Object.keys(t.platforms).every((key) => /^[a-z0-9]+-[a-z0-9]+$/.test(key)))) ||
      [t.entry, ...Object.values(t.platforms ?? {})].some(
        (p) => !packagePathOk(p) || !Object.hasOwn(files, p),
      )
    ) {
      throw Error('Invalid package tool or missing entry file.');
    }
  }
  const inputs = m.inputs ?? [];
  if (
    !Array.isArray(inputs) ||
    inputs.length > 12 ||
    new Set(inputs.map((i) => i.name)).size !== inputs.length ||
    inputs.some(
      (i) =>
        !KEY_OK(i.name) ||
        typeof i.label !== 'string' ||
        !i.label.trim() ||
        i.label.length > 100 ||
        (i.options &&
          (!Array.isArray(i.options) ||
            !i.options.length ||
            i.options.length > 24 ||
            !i.options.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 80))) ||
        (i.initial &&
          (!Array.isArray(i.initial) ||
            i.initial.some((x) => typeof x !== 'string' || (i.options && !i.options.includes(x))))),
    )
  ) {
    throw Error('Invalid package inputs.');
  }
}
export function checkPins(packages: WorkflowPackage[] = []) {
  if (
    !Array.isArray(packages) ||
    packages.length > 16 ||
    new Set(packages.map((p) => p.id)).size !== packages.length
  ) {
    throw Error('Package ids must be unique within a workflow or step.');
  }
  for (const p of packages) {
    checkManifest(p, p.files);
    if (
      typeof p.digest !== 'string' ||
      !HASH.test(p.digest) ||
      !Object.values(p.files).every((v) => typeof v === 'string' && HASH.test(v)) ||
      typeof p.ownerId !== 'string' ||
      !p.ownerId
    )
      throw Error('Invalid package pin.');
  }
}

export function resolveInputs(pins: WorkflowPackage[], supplied: Record<string, string[]> = {}) {
  const values: Record<string, string[]> = {};
  for (const p of pins)
    for (const field of p.inputs ?? []) {
      const key = p.id + '.' + field.name;
      const value = supplied[key] ?? field.initial ?? [];
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > (field.options?.length ?? 1) ||
        !value.every(
          (v) =>
            typeof v === 'string' &&
            v.trim() &&
            v.length <= 1000 &&
            (!field.options || field.options.includes(v)),
        )
      ) {
        throw Error('Choose a value for ' + field.label + '.');
      }
      values[key] = [...new Set(value)];
    }
  // Duration belongs to the run. Keep saved, signed Studio manifests byte-for-byte intact.
  const duration = supplied[STUDIO_DURATION_INPUT];
  if (duration !== undefined && isStudio({ packages: pins })) {
    if (!Array.isArray(duration) || duration.length !== 1 || !STUDIO_DURATIONS.includes(duration[0]))
      throw Error(`Choose a whole number of seconds from ${STUDIO_MIN_SECONDS} to ${STUDIO_MAX_SECONDS}.`);
    values[STUDIO_DURATION_INPUT] = [duration[0]];
  }
  return values;
}

export const STUDIO_ID = 'lines-video-studio';
export const STUDIO_DURATION_INPUT = STUDIO_ID + '.duration';
export const STUDIO_MIN_SECONDS = 6;
export const STUDIO_MAX_SECONDS = 30;
export const STUDIO_AUTO_MIN = 15;
export const STUDIO_AUTO_MAX = 20;
export const STUDIO_AUTO_DURATION = `${STUDIO_AUTO_MIN}–${STUDIO_AUTO_MAX}`;
export const STUDIO_DURATIONS = Array.from({ length: STUDIO_MAX_SECONDS - STUDIO_MIN_SECONDS + 1 }, (_, i) =>
  String(STUDIO_MIN_SECONDS + i),
);
export const STUDIO_DIGEST = 'f5e10e206d432d94d6460bf07a4b03a4ed1addb5f31ed709014dc2560ee63dc6';
export const studioPackage: WorkflowPackage = {
  id: STUDIO_ID,
  version: '1.2.0',
  ownerId: 'lines',
  digest: STUDIO_DIGEST,
  files: { 'studio.mjs': STUDIO_DIGEST },
  tools: ['preview', 'final'].map((name) => ({ name, entry: 'studio.mjs', runtime: 'js' })),
  inputs: [{ name: 'formats', label: 'Video formats', options: [...VIDEO_FORMATS], initial: ['landscape'] }],
};

/** Example and default values for the editable Desk Crew scene format. */
export const WEATHER_SCENE = {
  seconds: 18,
  background: '#222221',
  accent: '#aecba7',
  rhythm: 'bounce',
  transpose: 0,
  brand: 'Lines',
  partner: 'Kubi',
  intro: 'Hey, I’m',
  question: 'What should we build?',
  answer: 'A weather app.',
  motif: 'weather',
  symbol: 'W',
  design: 'You design it in Kubi.',
  designLabel: 'Layers',
  layers: ['Cloud', 'Sun', 'Sky'],
  parallel: 'I run coding agents in parallel.',
  sessions: ['Forecast', 'Location', 'Rain alerts'],
  running: 'Running',
  appName: 'Vilnius',
  result: '18°C',
  reveal: 'Your forecast is in.',
  decision: 'You decide what ships.',
  button: 'Ship it',
  done: 'Shipped!',
  outro: 'Find me at',
  url: 'heylines.com.',
  footer: 'Lines × Kubi   /   Concept preview',
};
export type StudioScene = typeof WEATHER_SCENE;

export function packagePins(groups: (WorkflowPackage[] | undefined)[]) {
  const all = new Map<string, WorkflowPackage>();
  for (const pins of groups) {
    checkPins(pins);
    for (const pin of pins ?? []) {
      const other = all.get(pin.id);
      if (other && (other.digest !== pin.digest || other.ownerId !== pin.ownerId)) {
        throw Error('Conflicting package versions for ' + pin.id);
      }
      all.set(pin.id, pin);
    }
  }
  return [...all.values()];
}
export const isStudio = (def?: { packages?: WorkflowPackage[] }) =>
  !!def?.packages?.some((p) => p.id === STUDIO_ID && p.ownerId === 'lines');

/** Skip and approve both advance a step, so both need the same package output. */
export function packageStepReady(state: WorkflowState, workflow: WorkflowDef, step?: StepContent) {
  const { stepIndex, packageRun } = state;
  if (stepIndex === 0 && isStudio(workflow) && (!packageRun?.pitch || state.stepFailure)) return false;
  return !step?.packageTool || packageRun?.result?.step === stepIndex;
}
