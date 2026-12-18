// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { STUDIO_ID, VIDEO_FORMATS, type WorkflowPackage } from '@lines/shared';

// Only the bridge needs the renderer manifest, legacy scene defaults and
// replacement text for old, unedited prompts. Never construct a workflow here.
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

const artDirection =
  'Keep the Desk Crew aesthetic with expressive cut-paper robots. Make the idea clear on mute. ' +
  'Default to the original charcoal desk #212121, warm paper #f4eddc, sage #a9c5a5, pine #25503e and white logo tile. ' +
  'Give the actor a motive and a visible reaction. Keep its silhouette, face and badge recognizable across cuts. ' +
  'Favor bold, readable shapes and short torn-paper lettering. Let physical actions carry the idea. ' +
  'Let the brief determine the story, setting, cast size, copy and ending. Respect any wording the user specifies. ' +
  'Ground product claims in the brief and distinguish concepts from available features. ' +
  'For Lines, the supported providers are OpenAI and Anthropic.';

export const STUDIO_PITCH_PROMPT =
  'Pitch three original short films for this idea and any attached references: {task}\n' +
  artDirection +
  '\n' +
  'Start each pitch on its own line with “A. Short title — one-sentence hook”, using A, B and C in order. ' +
  'Make each a different answer to the brief. Describe what we see happen, how the camera and cuts feel, ' +
  'what we hear and what makes the ending land. If two pitches could share a storyboard or score, rethink one. ' +
  'Use the renderer’s paper actors, props, geometric cutouts, animated lettering and keyframes freely. ' +
  'Sound can include original music, effects, synthetic robot syllables or deliberate silence. No spoken narration. ' +
  'Lines shows the choices. End after C without a separate question, files or commands.{feedback}';

export const STUDIO_PREVIEW_PROMPT =
  'Direct the selected pitch for this brief: {task}\nPitches: {outputs.pitches}\n' +
  artDirection +
  '\n' +
  'Commit to the chosen idea. Translate its distinctive viewpoint, action, rhythm, ending and sound design ' +
  'into one complete JSON timeline with finish:"paper". Use act to direct eyes, expressions and head motion. ' +
  'Frame important gestures large enough to read on a phone. Check hand contact, text clearance and hold times. ' +
  'Time the score and tactile effects to the action. Leave room for reactions. ' +
  'On revision, honor the latest feedback and return the entire updated film.{feedback}';
