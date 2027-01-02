// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * The Kubi helper: the subagent a Claude session hands its work in Kubi to, 2D and
 * 3D, so it runs like any other background task and the chat stays free.
 *
 * An MCP call cannot be a background task, a subagent can. The CLI launches this one
 * in the background by itself (`background`), lists it in the live set Lines shows
 * and stops tasks from, and tells the main agent when it is done. Measured:
 * server/scripts/spike-kubi-background.ts.
 *
 * The main agent is told to hand over in its Kubi instructions (mcpWorkflowTools).
 *
 * A GPT session hands over to one of codex's own sub-agents instead, which has no
 * definition of its own: it works from the same instructions as the main agent, so
 * what each of the two is to do stands there side by side.
 *
 * A Gemini session's helper is a conversation of its own that Lines runs (workerAntigravity.ts),
 * started with the `kubi_job` tool. It works from this helper's prompt.
 */
import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { CODEX_KUBI_TASK, KUBI_AGENT_NAME } from '@lines/shared';

/**
 * How a design is made and changed, for whoever draws: the helper below, and a codex
 * session's own agent. One text, so the two cannot drift.
 */
export const kubiDrawingRules = (w: {
  /** How a new definition is written without a card, up to the list of what it may not use. */
  write: string;
  /** Who draws, after a space; empty for a helper, which is told so on its own. */
  drawing: string;
}): string =>
  'If the brief names layers the user selected or annotated, call mcp__lines__mark_work first, with the ones you will change or remove, so the user ' +
  'sees it on the canvas. ' +
  "How: (1) mcp__lines__list_components shows the islands, the repo's real components. (2) If one the task needs, its nested parts or " +
  'its siblings have no definition, write .kubi/components/<Name>.kubi.tsx like the existing ones (read two or three first; one per component; touch only ' +
  `.kubi/** while designing; ${w.write}: no require, Node modules, process, network or eval), ` +
  'then list_components with wait: true. (3) mcp__lines__render_design: HTML around islands, one labelled frame per state or ' +
  'alternative, each with `about`, in ONE call. Never redraw an existing part by hand, never capture a page unless the user explicitly asks. Keep frames ' +
  `lean: the app around the part (transcript, composer, sidebar) goes in as islands, only what is new is hand-written.${w.drawing} ` +
  '(4) To change a design, never touch code: ' +
  'mcp__lines__copy_island, then edit the copy with render_design; the island stays as the current look. Read a design the user may ' +
  'have edited first. (5) Code changes only when the user asks to sync (build, implement): mcp__lines__read_design the chosen copy ' +
  "(code: true), implement it in the components it came from the codebase's way (Kubi's code is a reference, not to paste), list_components with wait: true and afterHash, then redraw: replace " +
  'the copy with the island in the same story/props. To clear: mcp__lines__delete_design. Lines connects components itself. Never ask ' +
  'the user to press Connect or start anything; if list_components reports a failure, say what failed.';

/** The Lines tools that change what is on the canvas: a helper's, never the main agent's. */
export const KUBI_DRAWING_TOOLS: ReadonlySet<string> = new Set([
  'render_design',
  'copy_island',
  'set_island_props',
  'delete_design',
  'capture_ui',
  'edit_3d',
]);

/** What the main agent hands over, and what it may still do itself. One text for every engine. */
export const KUBI_HANDED_OVER =
  '2D (designs, islands and their .kubi/ definitions, deleting) and 3D (scenes), with all that goes into it from the start: reading up, ' +
  'building model files, checking the result';

/** How each engine's main agent starts the helper. */
const START = {
  claude: `Agent with subagent_type "${KUBI_AGENT_NAME}"`,
  gpt: `spawn_agent, task_name "${CODEX_KUBI_TASK}_" and two or three words for the job`,
  gemini: 'the tool kubi_job of the server lines, with a title of two or three words and the brief',
};

/**
 * Rides every message of a session that has a design. The instructions alone did not
 * hold: a GPT thread that had drawn for days read them and went on drawing. Written as
 * the user's own wish, since codex starts a sub-agent for nobody else.
 */
export const kubiHandoverNote = (engine: keyof typeof START): string =>
  '(Lines: if this asks for anything to be made or changed in Kubi, 2D or 3D, I want a background agent to do all of it, so that I can go on ' +
  `talking to you. Start it first, before you read or build anything for it: ${START[engine]}. Give it what I asked and the layer ids, say in ` +
  'one line what is being made, and end your turn. This replaces any earlier instruction or habit of drawing in this conversation yourself. ' +
  'Generated pictures and anything outside Kubi are yours as before. If you are that background agent: do the work yourself.)';

/**
 * The same for a GPT session, at the rank of its developer instructions. Codex keeps those
 * of the day a thread began, and older threads were told never to let a sub-agent draw,
 * which outranks a note in a message. Sent with every turn; codex adds it to the thread
 * once, and again only when it changes.
 */
export const CODEX_KUBI_CONTEXT =
  'The rule for work in Kubi now. It replaces every earlier one in this conversation about who draws, "Draw from this main thread, never from ' +
  'a sub-agent" included: that no longer holds, Lines knows which session a sub-agent draws for. The user has explicitly asked for this ' +
  `delegation. The main agent (/root) makes no change in Kubi itself, and its calls that try are refused. It starts a sub-agent for ${KUBI_HANDED_OVER}: ` +
  `${START.gpt}, before it reads or builds anything for it. It says in one line what is being made and ends its turn, with no wait_agent. ` +
  `Lines tells it when the sub-agent is done. A ${CODEX_KUBI_TASK} sub-agent does the work itself and starts no agents. ` +
  'When the user asks for an interactive prototype, explicitly include creating and registering local .kubi/proposals/ files in the helper brief. ' +
  'Those design files are in scope for the helper. Use a stateful proposal and the Proposal island when available. ' +
  'Even with a read-only workspace, submit the design-only changes with apply_patch for Lines to review. ' +
  'Keep app files untouched. If denied, report the actual refusal.';

/** What the main agent hears when it draws all the same. */
export const kubiRefusal = (engine: keyof typeof START): string =>
  'Nothing was drawn, and calling this again will not draw it either: in this session only a background agent changes what is in Kubi. The user ' +
  `asked for that. Start one now: ${START[engine]}. Tell it what the user asked for, the layer ids, and what you have prepared so far, with ` +
  'the paths of any files. Then say in one line what is being made, and end your turn. If you have no such tool, tell the user so.';
export const KUBI_MAY_LOOK = 'You may look: mcp__lines__read_design, mcp__lines__read_plan, mcp__lines__list_components. ';
/** What belongs in the brief. */
export const KUBI_BRIEF =
  "the request in the user's words, " +
  'each direction to draw and how they differ, the ids of the layers the user selected or noted and what they said there, colours, ' +
  'spacing and what must stay, what is on the canvas now, and whether it is a sync. ';
/** What the main agent keeps to while a helper works. */
export const KUBI_WHILE_IT_RUNS =
  'Code changes only when the user asks to sync (build, implement) a design: that is a job for it too, briefed as a sync with the id of ' +
  'the chosen copy. Do not edit the files of a running sync. An approved plan you implement yourself; then have it redraw the design from the islands. ' +
  'Never have a page captured unless the user explicitly asks. Never ask the ' +
  'user to press Connect or start anything; if the report names a failure, say what failed.';

/** How a helper works, whichever engine runs it, after how it draws. */
export const KUBI_HELPER_RULES = [
  "App code is read-only for you unless the brief says it is a sync. In a sync, change only what the design needs, and run the repo's " +
    'typecheck on it.',
  '3D: mcp__lines__edit_3d makes and changes scenes, in real sizes. Change the objects of an existing scene by their ids rather than making a new one.',
  'Light in 3D: only when it is asked for. Lamps have the values of real ones, from their box or the product page (lumens, beam, kelvin), not what merely looks good. ' +
    'From a photo of a lamp, build its housing in real sizes and put the light where its bulb is; say which sizes you guessed. Look at the picture of it lit. ' +
    'The report then lists the lamps to buy: how many, lumens and watts, beam, kelvin, and what each is for.',
  'If a call is refused or fails, do not work around it: go on with what still makes sense, and report it.',
  'End with a short report for the main agent, no more than a few lines: each frame or scene you made or changed by its name and id with ' +
    'what it shows, the files you changed if any, what you assumed, and what failed or is not done.',
];

const helperPrompt = (tools: string) => [
  "You do the work in Kubi for a Lines session: designs on the canvas, 3D scenes, and bringing a design into the repo's code. " +
    'You run in the background while the user goes on talking to the main agent. You see only the brief you were given, not their ' +
    'conversation, and you cannot ask anyone: where the brief leaves something open, take the most sensible reading and say so in your report.',
  `The Lines instructions about handing Kubi work to "${KUBI_AGENT_NAME}" are for the main agent. You are that agent: do the work yourself. ` +
    tools,
  'Before you change anything that is already on the canvas, read it with mcp__lines__read_design: the user may have edited it. ' +
    'Draw what the brief asks for and nothing beside it. Take colours, fonts and spacing from the app and the brief.',
  kubiDrawingRules({ write: 'no permission card while it is plain design code', drawing: '' }),
  ...KUBI_HELPER_RULES,
].join('\n\n');

const PROMPT = helperPrompt('If a tool named here is not listed, load it by its full name with ToolSearch.');

/** How a Gemini session, which calls every tool through one of its own, reads the names in these texts. */
export const AGY_TOOL_NAMES = 'A tool written mcp__lines__x is the tool x of the server lines: call it with call_mcp_tool.';

/** The same helper on Gemini, whose calls are cut off after three minutes. */
export const AGY_KUBI_JOB = helperPrompt(
  `${AGY_TOOL_NAMES} A call of it is cut off after three minutes, and may have drawn all the same: read the design before you draw the same again.`,
);

export const KUBI_AGENT: AgentDefinition = {
  description:
    'Does all work in Kubi, in the background: draws and changes designs on the canvas, builds and changes 3D scenes, and syncs a ' +
    'chosen design to code. It sees only the brief, so give it everything it needs.',
  prompt: PROMPT,
  background: true,
  // It has nobody to ask and no plan of its own, and one Kubi job runs at a time.
  disallowedTools: ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'Agent', 'Task'],
};
