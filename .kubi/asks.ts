import type { PermissionRequestData, SessionMeta, TranscriptEvent } from '@lines/shared';
import { useStore } from '../web/src/store';
import { DEVICE_ID, SESSION_IDLE } from './fixtures';

// A real exchange, for designing the question surfaces in the whole app: the
// prompt, the agent's diagnosis and tool calls, and the two-question
// AskUserQuestion it then raised, as they happened in a Lines session on
// 2026-12-16 (fixing the Parakeet speech-model install). Only the ids, times
// and the tool results are made up.

const T0 = Date.UTC(2026, 11, 16, 14, 2);

let seq = 0;
const ev = (kind: TranscriptEvent['kind'], data: unknown): TranscriptEvent => ({
  seq: ++seq,
  ts: T0 + seq * 6_000,
  kind,
  data,
});

const MODEL_REPO = 'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';

const SPEECH_QUESTIONS = [
  {
    question:
      'Making fast English listening the default means the desktop app downloads the local speech runtime plus models (about 1.3 GB, or 2 GB with a GPU) without being asked. When should that download start?',
    header: 'Auto-install',
    multiSelect: false,
    options: [
      {
        label: 'First dictation (Recommended)',
        description:
          "The first time the mic is used on a machine without it, start the download in the background. That dictation and any others until it finishes use whisper; after that English goes to Parakeet. A small 'Setting up faster listening… 42%' line shows in the dictation bar.",
      },
      {
        label: 'App start',
        description:
          'The desktop app downloads it on launch for every owner, even people who never dictate. Simplest, but 1.3 GB for everyone.',
      },
      {
        label: 'Ask once',
        description:
          "A one-time prompt by the mic: 'Faster English dictation: download 1.3 GB?' with Download / Not now. Nothing downloads without a click.",
      },
    ],
  },
  {
    question:
      'The model download fix (pinned to the model version that works) is ready. Ship it now as 0.2.81, or hold it and ship together with the auto-install change?',
    header: 'Release',
    multiSelect: false,
    options: [
      {
        label: 'Ship together (Recommended)',
        description: 'One release once auto-install is built and tested. Install stays broken until then (about an hour).',
      },
      {
        label: 'Ship now',
        description: 'Release 0.2.81 with only the download fix now, then another release for auto-install.',
      },
    ],
  },
];

const ANSWERS: Record<string, string> = {
  [SPEECH_QUESTIONS[0].question]: 'Ask once',
  [SPEECH_QUESTIONS[1].question]: 'Ship together (Recommended)',
};

const ASK_REQUEST: PermissionRequestData = {
  requestId: 'perm_fx_speech_ask',
  toolName: 'AskUserQuestion',
  input: { questions: SPEECH_QUESTIONS },
};

const bash = (id: string, description: string, command: string) => ({
  type: 'tool_use',
  id,
  name: 'Bash',
  input: { command, description },
});
const calls = (...content: unknown[]) => ev('sdk', { type: 'assistant', message: { content } });
const results = (...pairs: [string, string][]) =>
  ev('sdk', {
    type: 'user',
    message: { content: pairs.map(([id, content]) => ({ type: 'tool_result', tool_use_id: id, content })) },
  });

/**
 * The session as it read when the question came up: the end of the previous
 * turn (the whisper fix, shipped as desktop 0.2.80), then the speech-model
 * failure, its diagnosis, the pin and the tests, then the ask. Prompts,
 * agent text, tool names, descriptions and commands are the session's own.
 */
const LEAD: TranscriptEvent[] = [
  ev('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  ev('user', {
    text: 'yeah def fix but we also wannt some indicators in the UI maybe to tell the user to update or install the missing things?',
  }),
  calls(
    bash(
      'toolu_fx_prev_ui',
      'Check existing update and runtime UI',
      'grep -rln -i "update available\\|updateAvailable\\|bridgeVersion\\|outdated" web/src --include=*.tsx | head',
    ),
    bash(
      'toolu_fx_prev_commit',
      'Commit whisper-server no-context fix',
      'git add -- server/src/whisperServer.ts server/src/whisperServer.test.ts && git commit -m "fix(server): whisper-server runs without carried-over context"',
    ),
    bash('toolu_fx_prev_push', 'Push fix with pre-push checks', 'git push 2>&1 | grep -E "pre-push:.*failed|main -> main|rejected|error"'),
    bash(
      'toolu_fx_prev_ship',
      'Publish desktop 0.2.80 from clean worktree',
      'cd ../lines-release && npm run ship -w desktop > /tmp/ship-080.log 2>&1; echo "ship exit=$?"',
    ),
    bash(
      'toolu_fx_prev_retry',
      'Retry desktop 0.2.80 publish',
      'cd ../lines-release && npm run ship -w desktop > /tmp/ship-080b.log 2>&1; echo "ship exit=$?"',
    ),
  ),
  results(
    ['toolu_fx_prev_ui', 'web/src/components/UpdateBanner.tsx'],
    ['toolu_fx_prev_commit', '[main d5da5cd] fix(server): whisper-server runs without carried-over context\n 2 files changed, 9 insertions(+), 1 deletion(-)'],
    ['toolu_fx_prev_push', '   4be1a0c..d5da5cd  main -> main'],
    ['toolu_fx_prev_ship', 'ship exit=1'],
    ['toolu_fx_prev_retry', 'ship exit=0'],
  ),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text:
            'Fix shipped. Desktop 0.2.80 is live and contains the whisper fix.\n\n' +
            '- **Fix commit:** `d5da5cd fix(server): whisper-server runs without carried-over context`, pushed with all hooks green.\n' +
            '- **Release:** 0.2.80 was published from a clean `git worktree` of `origin/main`. Your main tree has another session\'s uncommitted `server/` changes, and the ship script correctly refuses to build with those in it. The feed now serves `Version: 0.2.80`.\n' +
            '- **One snag:** the first publish attempt failed. Two relay tests timed out. The same file passes on its own (6/6) and passed in pre-push, so I took it for a timing flake and retried. The second attempt passed and published.\n\n' +
            'To get it on your machine: update the app (the update pill), then dictate for more than 30 s. The words from the first 15 s should stay.',
        },
      ],
    },
  }),
  ev('sdk', { type: 'result', subtype: 'success', is_error: false, duration_ms: 412_000, total_cost_usd: 1.22 }),
  ev('user', {
    text:
      'The speech models failed: encoder.int8.onnx arrived incomplete (653312901 of 652282294 bytes). - got this while tryint to install. Also - its maybe fine to check if user wants to download local speech, but i think we should default to faster listen for english as well, can we?',
  }),
  calls(
    bash(
      'toolu_fx_speech_sizes',
      'Compare upstream Parakeet file sizes',
      `for f in encoder.int8.onnx decoder.int8.onnx joiner.int8.onnx tokens.txt; do printf "%s " $f; curl -sIL "${MODEL_REPO}/resolve/main/$f" | grep -i content-length | tail -1; done`,
    ),
    bash(
      'toolu_fx_speech_revs',
      'List upstream model repo commits',
      'curl -s "https://huggingface.co/api/models/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/commits/main" | python3 -c "import json,sys; [print(c[\'date\'][:10], c[\'id\'][:12], c[\'title\']) for c in json.load(sys.stdin)]"',
    ),
    bash(
      'toolu_fx_speech_known',
      'Find revision with the known encoder size',
      `for r in ed5d74562347 47ae16ffe829; do printf "%s " $r; curl -sIL "${MODEL_REPO}/resolve/$r/encoder.int8.onnx" | grep -i content-length | tail -1; done`,
    ),
    bash(
      'toolu_fx_speech_urls',
      'Read model URL list and unpinned refs',
      'sed -n 55,76p server/src/voicePipeline.ts; grep -rn "resolve/main" server/src/*.ts | grep -v test',
    ),
    bash(
      'toolu_fx_speech_turn',
      'Check smart-turn revision and other model URLs',
      'curl -s "https://huggingface.co/api/models/pipecat-ai/smart-turn-v3/commits/main" | python3 -c "import json,sys; [print(c[\'date\'][:10], c[\'id\'][:12]) for c in json.load(sys.stdin)[:3]]"',
    ),
  ),
  results(
    ['toolu_fx_speech_sizes', 'encoder.int8.onnx content-length: 653312901\ndecoder.int8.onnx content-length: 12124283\njoiner.int8.onnx content-length: 6359307\ntokens.txt content-length: 93939'],
    ['toolu_fx_speech_revs', '2026-12-14 47ae16ffe829 Re-upload encoder.int8.onnx\n2026-10-02 ed5d74562347 Add int8 export'],
    ['toolu_fx_speech_known', 'ed5d74562347 content-length: 652282294\n47ae16ffe829 content-length: 653312901'],
    ['toolu_fx_speech_urls', `server/src/voicePipeline.ts:58:const PARAKEET = '${MODEL_REPO}/resolve/main';\nserver/src/voicePipeline.ts:61:const SMART_TURN = 'https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/main';`],
    ['toolu_fx_speech_turn', '2026-11-03 9d1c2f0a7b31'],
  ),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text:
            'Cause of install failure: upstream re-uploaded Parakeet encoder on 2026-12-14 (now 653,312,901 bytes), our code pins size but downloads `main`. Pinning both HF URLs to fixed revisions.',
        },
        bash(
          'toolu_fx_speech_pin',
          'Pin model URLs and verify pinned sizes',
          `python3 - <<'EOF'\np='server/src/voicePipeline.ts'; s=open(p).read()\ns=s.replace("${MODEL_REPO}/resolve/main", "${MODEL_REPO}/resolve/ed5d74562347")\nopen(p,'w').write(s)\nEOF`,
        ),
        bash(
          'toolu_fx_speech_test',
          'Run voice pipeline tests and typecheck',
          'cd server && npx tsx --test src/voicePipeline.test.ts 2>&1 | grep -E "^# (pass|fail)"; npm run typecheck',
        ),
      ],
    },
  }),
  results(['toolu_fx_speech_pin', ''], ['toolu_fx_speech_test', '# pass 14\n# fail 0']),
  calls({ type: 'tool_use', id: 'toolu_fx_speech_ask', name: 'AskUserQuestion', input: { questions: SPEECH_QUESTIONS } }),
  ev('permission', ASK_REQUEST),
];

/** The turn parked on the two questions. */
export const ASK_PENDING_EVENTS: TranscriptEvent[] = LEAD;

/**
 * Everything before the ask (no AskUserQuestion call, no card): the transcript
 * above a redesigned question surface drawn in Kubi.
 */
export const ASK_LEAD_EVENTS: TranscriptEvent[] = LEAD.slice(0, -2);

/** The same turn after both were answered, with the agent carrying on. */
export const ASK_ANSWERED_EVENTS: TranscriptEvent[] = [
  ...LEAD,
  ev('permission', { ...ASK_REQUEST, resolution: 'allow', answers: ANSWERS }),
  ev('sdk', {
    type: 'user',
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'toolu_fx_speech_ask',
          content: `Your questions have been answered: ${Object.entries(ANSWERS)
            .map(([q, a]) => `"${q}"="${a}"`)
            .join(', ')}. You can now continue with these answers in mind.`,
        },
      ],
    },
  }),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text: 'Building the one-time "faster English dictation" offer under the composer. Wiring it into Composer now.',
        },
      ],
    },
  }),
];

const SPEECH: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-speech',
  name: 'Fix speech model install',
  createdAt: T0,
  totalCostUsd: 1.84,
  lastCostUsd: 0.62,
};

export const ASK_PENDING_SESSION: SessionMeta = {
  ...SPEECH,
  status: 'waiting-permission',
  pendingPermissionTool: 'AskUserQuestion',
};

export const ASK_ANSWERED_SESSION: SessionMeta = {
  ...SPEECH,
  status: 'running',
  turnStartedAt: T0 + 30_000,
};

/** What the agent said once answered: the transcript below a redesigned answered record. */
export const ASK_TAIL_EVENTS: TranscriptEvent[] = ASK_ANSWERED_EVENTS.slice(-1);

/**
 * The same session later on (real agent text, tool names and commands): the
 * dictation offer built, committed and pushed, a clean worktree prepared for
 * 0.2.81 — the turn about to run the ship script, which is what the permission
 * designs ask about.
 */
export const RELEASE_LEAD_EVENTS: TranscriptEvent[] = [
  ev('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text: 'Building the one-time "faster English dictation" offer under the composer. Wiring it into Composer now.',
        },
        bash('toolu_fx_rel_render', 'Render offer in composer and typecheck web', 'npm run typecheck -w web'),
        bash(
          'toolu_fx_rel_tests',
          'Run offer tests and server typecheck',
          'cd server && npx tsx --test src/fastEnglishOffer.test.ts 2>&1 | grep -E "^# (pass|fail)"; npm run typecheck',
        ),
        bash('toolu_fx_rel_docs', 'Document offer and whisper fix, validate docs', 'npm run docs:check'),
      ],
    },
  }),
  results(
    ['toolu_fx_rel_render', '> tsc --noEmit'],
    ['toolu_fx_rel_tests', '# pass 9\n# fail 0'],
    ['toolu_fx_rel_docs', 'docs ok'],
  ),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text: "Docs mine only. Staging just my Composer hunks (file also holds another session's Kubi work).",
        },
        bash('toolu_fx_rel_stage', "Stage only this session's hunks and files", 'git apply --cached /tmp/dictrepro/composer-offer.patch'),
        bash(
          'toolu_fx_rel_commit',
          'Commit offer and pinned downloads',
          'git commit -q -m "feat(web,server,docs): offer faster English dictation"',
        ),
        bash('toolu_fx_rel_push', 'Push commit with pre-push checks', 'git push 2>&1 | grep -E "main -> main|pre-push: .*failed|rejected\\]" | tail -3'),
      ],
    },
  }),
  results(
    ['toolu_fx_rel_stage', ''],
    ['toolu_fx_rel_commit', ''],
    ['toolu_fx_rel_push', '   d5da5cd..7c41e2a  main -> main'],
  ),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: 'Pushed. Releasing 0.2.81 from a clean worktree.' },
        bash(
          'toolu_fx_rel_worktree',
          'Prepare clean release worktree for 0.2.81',
          'git worktree add --detach ../lines-release origin/main 2>&1 | tail -1 && cd ../lines-release && cp ../lines/.env .env',
        ),
      ],
    },
  }),
  results(['toolu_fx_rel_worktree', "HEAD is now at 7c41e2a feat(web,server,docs): offer faster English dictation"]),
];

/** The ship command the release turn stops on: a permission flagged by the auto-mode guard. */
export const RELEASE_PERMISSION = {
  description: 'Publish desktop 0.2.81 from clean worktree',
  command: 'cd ../lines-release && npm run ship -w desktop > /tmp/ship-081.log 2>&1; echo "ship exit=$?"',
  guardReason: 'Publishes a desktop release to the update feed',
  alwaysAllowPrefix: 'npm run ship',
};

export const RELEASE_SESSION: SessionMeta = {
  ...SPEECH,
  status: 'waiting-permission',
  pendingPermissionTool: 'Bash',
};

/**
 * This design session itself, as a Lines session in plan mode: the prompt
 * (verbatim), the first reads it made, and its own summary, before the plan
 * card the plan designs show.
 */
export const PLAN_LEAD_EVENTS: TranscriptEvent[] = [
  ev('sdk', { type: 'system', subtype: 'init', model: 'claude-opus-5-5' }),
  ev('user', {
    text:
      'id like to improve how questions and answers look like in the chat - also unify with conversation mode looks and other q&as - start with current looks for each case then tell me what would be your suggestions',
  }),
  calls(
    { type: 'tool_use', id: 'toolu_fx_plan_conv', name: 'Read', input: { file_path: '.ai/CONVENTIONS.md' } },
    bash('toolu_fx_plan_status', 'Count changes, find question/voice features', 'git status --short | wc -l && grep -n -i -E "question|conversation|voice|answer" docs/codebase/feature-index.md'),
    { type: 'tool_use', id: 'toolu_fx_plan_card', name: 'Read', input: { file_path: 'web/src/components/QuestionCard.tsx' } },
    { type: 'tool_use', id: 'toolu_fx_plan_prompt', name: 'Read', input: { file_path: 'web/src/components/QuestionPrompt.tsx' } },
    { type: 'tool_use', id: 'toolu_fx_plan_panel', name: 'Read', input: { file_path: 'web/src/components/ConversationPanel.tsx' } },
  ),
  results(
    ['toolu_fx_plan_conv', '# Shared Agent Conventions\n…'],
    ['toolu_fx_plan_status', '72'],
    ['toolu_fx_plan_card', 'export function OptionCard({ …'],
    ['toolu_fx_plan_prompt', 'export function QuestionPrompt({ …'],
    ['toolu_fx_plan_panel', 'export function ConversationPanel({ session }: { session: SessionMeta }) { …'],
  ),
  ev('sdk', {
    type: 'assistant',
    message: {
      content: [
        {
          type: 'text',
          text:
            'The picked design is the inline command list: one card per question in the transcript, a decision log once answered, and the same rows for permissions, plans and conversation mode. Plan below.',
        },
      ],
    },
  }),
];

export const PLAN_SESSION: SessionMeta = {
  ...SESSION_IDLE,
  id: 'kubi-session-qa',
  name: 'Improve chat Q&A',
  createdAt: T0 + 86_400_000,
  permissionMode: 'plan',
  status: 'waiting-permission',
  pendingPermissionTool: 'ExitPlanMode',
};

/**
 * `parameters.store` that adds one session, for that island only: the seeded
 * maps plus it (an override replaces a field whole), selected. Call it from a
 * definition, after its decorators import has seeded the store.
 */
export function askStore(session: SessionMeta, events: TranscriptEvent[]) {
  const seeded = useStore.getState();
  return {
    selectedSessionId: session.id,
    sessions: { ...seeded.sessions, [session.id]: session },
    transcripts: { ...seeded.transcripts, [session.id]: events },
    transcriptLoaded: { ...seeded.transcriptLoaded, [session.id]: true },
    sessionMachine: { ...seeded.sessionMachine, [session.id]: DEVICE_ID },
  };
}
