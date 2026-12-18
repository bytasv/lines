// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import type { WorkflowDef } from './types.ts';
import { isStudio, STUDIO_ID, studioPackage } from './workflowPackages.ts';

/** Match only the owner's private preset, never a similarly named shared workflow. */
export function privateVideoStudio(owned: readonly WorkflowDef[]) {
  return owned.find((w) => isStudio(w) && !w.published && w.name === 'Video Studio');
}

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

export function videoStudioPreset(model: string): WorkflowDef & { description: string } {
  return {
    id: 'video-studio',
    name: 'Video Studio',
    description:
      'Direct a Desk Crew film with cut-paper robots. Choose a concept, refine a preview and approve the final render.',
    packages: [studioPackage],
    steps: [
      {
        name: 'Choose a concept',
        promptTemplate: STUDIO_PITCH_PROMPT,
        model,
        permissionMode: 'default',
        autoAdvance: false,
        freshStart: false,
        outputName: 'pitches',
      },
      {
        name: 'Review previews',
        promptTemplate: STUDIO_PREVIEW_PROMPT,
        model,
        permissionMode: 'default',
        autoAdvance: false,
        freshStart: false,
        packageTool: { packageId: STUDIO_ID, tool: 'preview', mode: 'transform' },
      },
      {
        name: 'Render masters',
        promptTemplate: 'Render the approved scene and score for each reviewed format.',
        model,
        permissionMode: 'default',
        autoAdvance: true,
        freshStart: false,
        packageTool: { packageId: STUDIO_ID, tool: 'final', mode: 'run' },
      },
    ],
  };
}
