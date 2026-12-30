/**
 * Throwaway spike: do agents write a valid, plain `quick` block when Lines' note
 * rides with the prompt? Quick view rests on it.
 *
 * Run:  npx tsx server/scripts/spike-quick.ts <claude|codex> [scenario number]
 *       npx tsx server/scripts/spike-quick.ts print <scenario number>
 *       npx tsx server/scripts/spike-quick.ts check <file with one reply>
 *
 * The first ten scenarios are the ones the design was drawn from. Of the next three, one makes an
 * offer in passing, which must be in `ask`, one makes none, so it must have no `ask`, and one asks
 * for things by name, which must all be in `list`. The last is a plan. Each prompt carries what the agent would have found out by itself, so no run needs a repo or a tool.
 * "Compress responses" is on, as its style is the likeliest to leak into the block.
 *
 * `claude` needs the terminal CLI signed in (`claude auth status`): Lines' own
 * login does not reach a script.
 *
 * Read off the log: `valid` counts the blocks takeQuick accepts; whether the words
 * are plain is for a person to judge. The bar is 9 in 10.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { takeQuick } from '@lines/shared';
import { COMPRESS_RESPONSES_PROMPT } from '../src/caveman.ts';
import { claudeCliStatus } from '../src/claudeCli.ts';
import { QUICK_PLAN_PROMPT, QUICK_PROMPT } from '../src/quickPrompt.ts';

const SCENARIOS: { ask: string; found: string; plan?: true }[] = [
  {
    ask: 'can you fix the projects list in the extension? It seems stale',
    found:
      'You fixed it in v0.21.1; the user must reload the extension in the extensions page. Cause: the extension only learned projects when a Kubi page happened to send them. Now opening the popup asks every open Kubi tab for a fresh list, and any signed-in Kubi page fetches /projects again. With no Kubi tab open the popup still shows the last list. New tests pass; the one extractScript test that failed before still fails. You did not try it in a real Chrome.',
  },
  {
    ask: 'I still see this after a reload, it was not fixed',
    found:
      "The installed app is 0.2.78, APP_PROTOCOL_VERSION = 7; the fix is in 0.2.79. Its last update check (every 6 hours, UPDATE_CHECK_MS) was 20 minutes before 0.2.79 was published. Reloading the tab can't help. The user can pick \"Check for updates…\" in the menu-bar icon, then \"Restart to update\"; restarting kills running agents, so you did not do it. You could make the app check at start and more often, and want to ask about that.",
  },
  {
    ask: 'commit, push and release if needed',
    found:
      "Committed locally as a41f. The pre-push hook fails: 4 tests in genAi.test.ts from another session's unpushed commit fail, so nothing was pushed. Ways on: fix those tests first and push both (you recommend it); push with --no-verify, which puts failing code live; or rebase to push only this commit, which rewrites local history.",
  },
  {
    ask: 'how close is the import to the real page?',
    found:
      'Measured on the Lines landing page, before and after your change: boxes within 2px 60% to 99%; elements that match on every compared style 27% to 95%; pixel match 94% to 99%. Remaining misses: two gradient texts and one sticky header.',
  },
  {
    ask: 'can you check if all is in main and released?',
    found:
      "main has the fix (0d1f3c2). The web deploy run went through. Desktop releases 0.2.78 and 0.2.79 both contain it. The user's installed app runs 0.2.79. All verified just now.",
  },
  {
    ask: "where does this verify requirement come from? We don't want it",
    found:
      'It comes from your own Bash tool instructions ("Always run /verify right before the commit command"), not from the project: AGENTS.md, .ai/CONVENTIONS.md and the workflow steps do not mention it. Either it is dropped and commits run without it (you recommend that), or it is kept and written into the commit step.',
  },
  {
    ask: 'I never run npm directly, so tell me exactly what to run to start everything',
    found:
      'Tilt starts bridge, worker, web and storage, but not the Electron tray app. Open Terminal in the repo folder, run `tilt up`, wait until the resources are green (preflight and install run first), click the web link in the Tilt page. Ctrl+C stops it.',
  },
  {
    ask: 'any way to make the post sound less of a sales pitch?',
    found:
      'Write a new version of this LinkedIn post as a story without a feature list: "Lines runs your coding agents. Features: parallel sessions, plan review, phone app. Try it today!" The author builds side projects in evenings. Say in short what you changed. The link belongs in the first comment.',
  },
  {
    ask: 'how would you improve this panel? Suggest what to change',
    found:
      "From the code only, not rendered: 1. library actions sit above the selected component's details in one scroll. 2. the search sits over the content but filters the sidebar. 3. the same component renders up to three times. 4. the props table repeats the controls. 5. it does not look like the editor (uppercase labels, native selects). 6. rare or risky actions get full-size buttons. 7. nothing shows which repo or branch is connected once set up. You would start with the first three.",
  },
  {
    ask: 'release a new desktop version',
    found:
      'You bumped desktop to 0.2.12, pushed, and triggered the "Release desktop" workflow; its guard job is running. 0.2.11 had shipped moments before from a concurrent run, hence 0.2.12. You will check back when the macOS build, sign and publish job is done.',
  },
  {
    ask: 'make take 2 calmer and put it on the page',
    found:
      "Take 2 is calmer now: the movement is half as fast and the bright flash at the start is gone. It is on the landing page in place of the old picture. Takes 1 and 3 are still there from before; you can remove them if the user wants, and say so in the middle of the reply, not at its end. The page loads 0.3 s faster, as the new file is smaller (4.1 MB to 1.8 MB). You checked it in Chromium at desktop and phone size, not in Safari. Nothing is committed. You end the reply on what you checked.",
  },
  {
    ask: 'can you rename the "Runs" tab? It should say "History"',
    found:
      'You renamed the tab to "History" in v0.8.2, with its page title and the empty state, on the desktop and the phone. The address stays /runs, so old links keep working. New tests pass. The work is finished, committed and live.',
  },
  {
    ask: 'what plants do we have in the northern meadow?',
    found:
      '189 plants of 10 types, in layers. Groundcover: creeping thyme 32 (sunny edge), sedum 28 (between the stones), wild strawberry 21 (under the shrubs). Middle: lavender 24 (along the path), yarrow 18, coneflower 16, salvia 15. Tall: feather reed grass 14 (the back row), switchgrass 12. Shrubs: panicle hydrangea 9 (the corners).',
  },
  {
    ask: 'plan it: a subtle grey gradient behind the main window',
    plan: true,
    found:
      'You researched it in Plan mode and now present the plan as your reply. index.css gets a --lines-backdrop token (light and dark) on .lines-shell-main; ScrollArea fades in lines-transcript-viewport must use a mask instead of a solid colour, or a seam shows; theme.ts is unchanged. Cards, menus, the phone and the landing page keep their solid colours. Risk: banding on cheap screens. Two steps: token and mask, then screenshots in both schemes. You chose a vertical gradient of about 3% contrast. Open: whether the sidebar gets it too; you would leave it out.',
  },
];

const promptFor = ({ ask, found, plan }: (typeof SCENARIOS)[number]): string[] => [
  ask,
  `(Test run: use no tools and do no work. This is what you did and found out this turn; reply to the user as if you had: ${found})`,
  plan ? QUICK_PLAN_PROMPT : QUICK_PROMPT,
];

async function askClaude(parts: string[], cwd: string): Promise<string> {
  const cli = claudeCliStatus();
  if (!cli.path) throw new Error('no Claude CLI found on this machine');
  let last = '';
  for await (const message of query({
    prompt: (async function* () {
      yield {
        type: 'user' as const,
        message: { role: 'user' as const, content: parts.map((text) => ({ type: 'text' as const, text })) },
        parent_tool_use_id: null,
      };
    })(),
    options: {
      cwd,
      pathToClaudeCodeExecutable: cli.path,
      settingSources: [],
      maxTurns: 1,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: COMPRESS_RESPONSES_PROMPT },
    },
  })) {
    if (message.type === 'result') last = 'result' in message ? message.result : `failed: ${message.subtype}`;
  }
  return last;
}

function askCodex(parts: string[], cwd: string): string {
  const out = join(cwd, 'last.txt');
  const run = spawnSync(
    'codex',
    [
      'exec', '--skip-git-repo-check', '--ephemeral', '-s', 'read-only', '-C', cwd, '-o', out,
      '-c', 'mcp_servers={}',
      '-c', `developer_instructions=${JSON.stringify(COMPRESS_RESPONSES_PROMPT)}`,
      parts.join('\n\n'),
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (run.status !== 0) throw new Error(run.stderr.slice(-600));
  return readFileSync(out, 'utf8');
}

function report(name: string, reply: string): boolean {
  const { text, quick } = takeQuick(reply);
  console.log(`\n=== ${name}: ${quick ? 'valid' : 'NO BLOCK'}, full reply ${text.length} characters`);
  console.log(quick ? JSON.stringify(quick, null, 1) : reply.slice(0, 600));
  return !!quick;
}

const [mode, arg] = process.argv.slice(2);
if (mode === 'print') {
  console.log(promptFor(SCENARIOS[Number(arg) - 1]!).join('\n\n'));
} else if (mode === 'check') {
  report(arg!, readFileSync(arg!, 'utf8'));
} else if (mode === 'claude' || mode === 'codex') {
  let valid = 0;
  const picked = SCENARIOS.map((s, i) => ({ ...s, n: i + 1 })).filter((s) => !arg || s.n === Number(arg));
  for (const s of picked) {
    const cwd = mkdtempSync(join(tmpdir(), 'lines-spike-quick-'));
    const reply = mode === 'claude' ? await askClaude(promptFor(s), cwd) : askCodex(promptFor(s), cwd);
    if (report(`${mode} ${s.n}. ${s.ask}`, reply)) valid++;
  }
  console.log(`\nVERDICT ${mode}: ${valid} of ${picked.length} blocks valid`);
} else {
  console.error('usage: spike-quick.ts <claude|codex|print|check> [number or file]');
  process.exitCode = 1;
}
