/** The example both notes below show. */
const EXAMPLE = `\`\`\`quick
{"title":"The project list is fixed","text":"It now refreshes every time you open it. Before, it waited to be told, so new projects went missing.","facts":[{"title":"Not checked","text":"Your real browser. The new tests pass.","state":"unchecked"},{"title":"For you","text":"Reload the extension.","state":"you"}]}
\`\`\``;

/** What a plan's block says, on top of a reply's. */
const PLAN_RULES = `Before proposing a plan, write the block too, about the plan and not about your work on it. It is what the user approves from, so it says more than a reply's:
- title: what the user will have once it is built, in a few words.
- text: why, in one to three short sentences: what is wrong or missing today, and what this plan does about it.
- facts: 3 to 6, the plan told to somebody who does not read code, each text one to three short sentences. Those that apply, in this order, each with its state: "What changes" (state "change": how it will look and work, with an example), "What stays the same" (state "same": who or what is not affected), "Decided for you" (state "decided": the choices you made for them and why, and any question still open with what you will do unless they say otherwise; never the look of a bigger visual change, which is asked before you plan), "Risk" (state "risk": the one real risk and what you do about it), "How I check it" (state "check"). No other states. Never files, functions, libraries or other implementation details.
- Nothing else: no ask, options or steps.`;

/** How the block is filled in, whoever asks for it. */
const RULES = `- title: the answer in a few words, like a headline that makes sense alone.
- text: one or two short sentences below it with what else matters about the answer: what is different now, the reason, how you know. It does not repeat the title.
- Then the one list that fits:
  - The user asked what or which things there are (not for your ideas, advice or findings: those are facts): list, an array with every one of them by its name, each a short string, with its number if it has one ("Lavender, 24"). No explanations. More than 20: the first 20, and more.
  - The user has to choose: options, all of them, each {title, text?, pick?}. title is the choice by its name in a few words, which is also what the user answers with; text is what happens then; pick: true on the one you recommend, without saying so in its text.
  - The user has to do something in order: steps, each {do, run?, sub?}. run is an exact command.
  - You wrote words for the user to use as they are, such as a post or a message: copy, their title ("Your post"). The words themselves go in your reply below, as its first quote or code block.
  - You measured something: numbers, up to 3, each {title, now, was?}.
  - Anything else the user has to know or do on top of that: facts, up to 3, each {title, text, state?}, and none that repeats or pads. title says in 1 to 3 words what the fact is about: "For you", "Risk", or the thing's own name, such as "Website". text is the fact itself in one short sentence. state when it is true: "checked", "unchecked" (you did not verify it), "you" (for the user to do), "risk". A long list of your own ideas or findings: the top 3, each under its name, and more.
- Only when true: ask (the question the user can answer now, in one sentence. Anything you offer to do is one too ("I can … if you want", "say if …"), wherever it stands in your reply. It makes sense alone and names the thing: "Should I also remove the two old drafts?". Two or three offers go in one question. Never invent an offer to fill it. options and a question card ask by themselves: beside them, ask is only for an offer separate from that choice), more (a number: how many further items the full reply lists), wait: true (work still runs by itself and you will report back when it is done).
Skip the block when the whole reply is one or two plain sentences. When the user asked a question, the block holds the answer itself, never only that there is one or how many things it names. Never leave out something the user must decide, something you offer to do, or something you did not check. An offer goes in ask, never in facts, and does not count towards their three. Inside the block, titles too, write plain words and complete sentences in the user's language, without code names, paths or jargon, whatever style the reply uses.`;

/**
 * Quick view's note: rides with a prompt as an extra text block while
 * `UserUiSettings.quickReplies` is on, so the agent writes the short version itself
 * (`takeQuick` in shared/quickReply.ts takes it out). Tuned with
 * server/scripts/spike-quick.ts.
 */
export const QUICK_PROMPT = `(Lines Quick view: the user reads a short version of your reply first and opens the full one when needed. They may be in a hurry or not technical.) Begin the last message of this turn with a fenced block tagged quick that holds one JSON object, then write your normal reply below it, complete as always:
${EXAMPLE}
${RULES}`;

/** The same in Plan mode, where the turn may end on a plan. */
export const QUICK_PLAN_PROMPT = `${QUICK_PROMPT}
${PLAN_RULES}`;

/** The same block for a spoken prompt, whose reply is read aloud from it. */
export const quickVoicePrompt = (mark: string): string => `(This message was spoken in Lines conversation mode; your replies are read aloud.)
Begin the last message of this turn with a fenced block tagged quick that holds one JSON object, then write your normal full answer below it; only the block is read aloud:
${EXAMPLE}
${RULES}
${PLAN_RULES}
While you work, you may add a separate line starting with "${mark} " only for something the user must hear now: a blocker, or a decision you need from them. Use this sparingly.`;

/** Turns a plan back once when it comes without its short version: a plan revised within a turn is easily sent without. */
export const PLAN_QUICK_MISSING = `(Lines Quick view) Your plan has not reached the user yet: its short version is missing or says too little, and that is what they read and approve. Keep the plan file as it is. Write a message that begins with a fenced block tagged quick holding one JSON object about the plan as it now stands, shaped like {"title":"…","text":"…","facts":[{"title":"What changes","text":"…","state":"change"},{"title":"What stays the same","text":"…","state":"same"},{"title":"Risk","text":"…","state":"risk"}]}, then call ExitPlanMode again. Do not mention this note.
${PLAN_RULES}`;
