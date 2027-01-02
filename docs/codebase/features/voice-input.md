# Voice input

Covers: `voice-input`, `whisper-transcription`, `whisper-model-download`.

## Purpose

Dictate into the composer instead of typing, transcribed locally on the machine hosting the
session — never sent to Anthropic or OpenAI as audio, and never sent to any third-party
speech-to-text API. Neither Claude Code nor Codex expose their own CLI speech-to-text over the
headless interfaces Lines drives (`@anthropic-ai/claude-agent-sdk`, `codex app-server`), so the
app transcribes itself with a local `whisper-cli` and writes what it hears into the prompt at the
caret while you speak — the provider only ever sees a normal prompt.

When the speech runtime is installed (see [conversation-mode](conversation-mode.md)), English dictation
is transcribed by the bridge's Parakeet recognizer instead; whisper stays the path for every other
language and for clips longer than two minutes.

Two things must be true on the machine for the mic to appear: a `whisper-cli` binary (the desktop
app ships its own; anyone else installs `whisper-cpp` via Homebrew) and a downloaded model. Both
are auto-discovered and self-healing, on the same pattern as the Claude/Codex CLI probes in
[settings-updates-pane](settings-updates-pane.md).

## Entry points

- Composer mic button (`web/src/components/Composer.tsx`) — idle / recording / transcribing;
  disabled-with-a-warning-icon, never hidden, when voice input cannot run. While recording, a bar
  at the top of the composer card (under the background tasks, if any run) carries the status, the
  time, and Discard and Done; the words heard so far go into the prompt itself. The bar has no Send:
  the toolbar's Send ends the recording too
- `DictateButton` (`web/src/components/DictateButton.tsx`) — the same mic beside the AskUserQuestion
  "Other…" answer field and the plan-comment note fields (new note, bubble rewrite, list-row rewrite)
- Settings → **Voice input** (`web/src/components/VoiceSection.tsx`) — dictation language,
  translate-to-English, the whisper.cpp binary status, and the one model that language needs
- `server/src/index.ts` — `transcribe` and `installWhisperModel` message handlers

## Files

- `web/src/lib/voiceRecorder.ts` — `getUserMedia` → 16 kHz mono WAV, base64; a loudness probe for
  the waveform; the recording limit, its end-of-recording warning and "+2 min" extend; the audio snapshots and
  quiet-cut search behind live dictation
- `web/src/components/VoiceWaveform.tsx` — canvas bar waveform drawn from that loudness probe
- `web/src/lib/useVoiceDictation.ts` — the one hook behind every mic: recording state, timer,
  block reason, transcribe call; hands the text to a caller-supplied `onText`. Its live loop sends
  the previews and commits while recording, and Finish transcribes only the tail
- `web/src/components/DictateButton.tsx` — mic/discard/finish controls, the disabled-with-reason
  state, and the limit notice (`VoiceLimitNotice`) shared by the composer and the cards
- `web/src/components/Composer.tsx` — the recording overlay, Send-while-dictating, and the link
  from a blocked mic into Settings → Voice input
- `web/src/components/QuestionPrompt.tsx`, `web/src/components/PermissionPrompt.tsx` — mic inside
  the "Other…" answer and the plan-comment notes
- `web/src/components/MentionInput.tsx` — `insertAtCaret`, `spliceTranscript`,
  `MentionInputHandle.insertText`: splices dictated text at the caret (or over a selection) through
  the same range-remap mention insertion uses, so an @mention pill before the caret shifts correctly.
  Live dictation goes through it too: `beginLive`, `showLive` and `endLive` remember the caret and
  write the preview, the final text and the restore there; the placeholder waves are painted by its
  mirror layer
- `web/src/components/VoiceSection.tsx` — the settings pane described above
- `web/src/ws.ts` — `transcribeAudio()`; per-link `transcriptions` map, point-to-point like
  `fileRequest`
- `web/src/store.ts` / `web/src/lib/machines.ts` — `whisper` / `whisperModelDownload` per-machine
  slices; `voiceLanguage` / `voiceTranslate` synced settings
- `server/src/whisperCli.ts` — binary discovery (`LINES_WHISPER_BUNDLED_BIN` →
  `LINES_WHISPER_BIN` → Homebrew → PATH), installed-model discovery, `pickWhisperModel`
- `server/src/whisperModel.ts` — streams a model from Hugging Face into `<app root>/models/`,
  behind one bridge-wide download slot
- `server/src/transcribe.ts` — validates and runs one `whisper-cli` invocation, with a timeout that
  scales with the recording's length; the one-at-a-time queue, which interim requests bypass by
  being refused instead
- `desktop/scripts/build-whisper.mjs` — compiles a static, Metal-enabled `whisper-cli` into the
  desktop bundle
- `desktop/src/main.ts` — `installMediaPermissions()` (mic only, app origin only, then
  `systemPreferences.askForMediaAccess`); `NSMicrophoneUsageDescription` in `desktop/package.json`
- `shared/types.ts` — `WhisperStatus`, `WHISPER_MODELS`, `whisperModelFor`, `VOICE_LANGUAGES`, the
  recording-limit constants and helpers,
  the `transcribe` (with its `interim` flag)/`installWhisperModel`/`transcription`/`whisperModelDownload` messages,
  `MESSAGE_AUTHZ.transcribe`/`installWhisperModel`

- `server/src/voicePipeline.ts` — `dictate()`: routes English dictation to Parakeet and every other
  clip to whisper, falling back to whisper when a Parakeet result does not read as English

## Symbols

- `resolveWhisperStatus` / `whisperStatus()` / `refreshWhisperStatus()` / `publicWhisperStatus()` —
  the same self-healing-cache shape as `codexCliStatus`; a working answer stays cached, a failed
  one for 10s
- `installedWhisperModels()` / `pickWhisperModel(installed, language)` — which of the two known
  model files is present, and which one a given dictation language needs
- `whisperModelFor(language)` (shared) — the client-side mirror of that choice, so the mic warning
  and the Settings pane agree with the bridge without asking it
- `createTranscriber()` / `transcribe` — the bridge's one shared queue; `languageArgs` builds the
  `-l`/`-tr` flags, forcing `en` on the English-only model regardless of what was asked
- `startWhisperModelDownload(file)` / `downloadWhisperModel()` — the `.part`-then-rename-after-
  magic-check download; one at a time, refused while `LINES_WHISPER_MODEL` pins a single file
- `insertAtCaret(value, at, removed, inserted, added?)` — shared splice+remap primitive behind
  both mention insertion and dictated-text insertion
- `spliceTranscript(value, start, end, raw)` — trims a transcript and pads it with spaces where it
  would touch a word, then calls `insertAtCaret`; used at the caret and, after the composer has
  unmounted, at the end of the prompt as it stood at Send

- `extendVoiceLimit(limitSeconds)` / `voiceLimitWarning(elapsedMs, limitSeconds)` /
  `transcribeBudgetMs(audioBytes)` (shared) — the limit a "+2 min" press reaches, the time left once
  the warning window opens, and the transcribe budget for a recording of a given size; the client's
  transcribe deadline is derived from the same budget
- `useVoiceDictation(sessionId, onText)` — returns the voice state, `start`/`finish`/`cancel`/`commit`,
  `remainingMs`/`canExtend`/`extend` for the limit warning, and `voiceBlock`; `cancel` also drops a transcript still in flight, and `commit` (a Send pressed
  while dictating) makes the transcript survive the composer unmounting

- `TranscriberBusyError` — the refusal an interim request gets while anything is running; the
  client treats it as a skipped preview, not a failure
- `VoiceRecording.snapshot(from, to?)`, `quietestCut(from, to)`, `capturedSamples()` — encode a
  range of the live recording, and find where to cut it; the live loop's only audio access
- `useVoiceDictation(...).liveText` — `committed` (final text so far), `interim` (the current
  preview of the open tail) and `pending` (word-shaped placeholders for speech not transcribed yet)

## Data flow

The browser records through `voiceRecorder.ts`, encodes 16 kHz mono WAV client-side (so the bridge
needs no ffmpeg), and sends `{ type: 'transcribe', requestId, audio, language?, translate?, interim? }`
over the existing WebSocket — the same encrypted path a `prompt` rides, because dictated audio is
as sensitive as typed text (see [end-to-end-encryption](end-to-end-encryption.md)). The bridge
validates size and WAV framing, resolves the model `pickWhisperModel` says the language needs,
runs `whisper-cli -m <model> -f <wav> -nt -np -l <language> [-tr]` behind a one-request-at-a-time
queue, and answers `{ type: 'transcription', requestId, text }` or `{ ..., error }` on the asking
link only. While recording the hook cuts the audio into chunks and transcribes them as it goes, so text appears
in the prompt as you speak. Once the open tail passes 15 s it is cut at a quiet frame and transcribed
once (a commit); at most one commit is in flight. Whenever at least 1.5 s of new audio has arrived and
no preview is in flight, the open tail is sent as a preview with `interim: true`; the bridge answers
it busy when anything else is running, and the client skips that tick. Done or Send transcribes only
the audio after the last commit and inserts the committed text and that tail as one splice. The
composer writes all of this through `MentionInputHandle`'s live calls, which reuse `insertAtCaret`
(the same primitive mention-completion uses), so an @mention pill before the caret shifts rather
than getting cut through. Speech not yet transcribed shows as word-shaped placeholder characters that
the mirror layer paints as waves.

Pressing Send while recording or transcribing (button, Enter, ⌘/Enter) finishes the recording, then
sends the prompt `endLive` returns — the value after the async wait, not the one captured when
Send was pressed — as one message through the normal `prompt` path.

If the user leaves the session before the transcript lands, the Send is not lost. Send also commits
the in-flight transcript to a handler that captured the session, the prompt as it stood before
dictating, the place dictation started, and its attachments. Unmounting the composer hands the
transcript to that handler instead of dropping it; the handler splices the text into the captured
prompt at that place, sends it to the original session through
the same `prompt` path, and clears that session's saved draft. A composer that has remounted on the
same session before then clears its restored draft through the `lines:draft-sent` window event,
unless its text has been edited since.

**Model download.** `installWhisperModel { file }` (owner only) starts `whisperModel.ts` streaming
that file into `<app root>/models/`; progress broadcasts as `whisperModelDownload` to every link,
and success re-probes `whisperCli.ts` and re-broadcasts `cliStatus` immediately rather than waiting
for the 15s poll `settings-updates-pane` already runs.

**Shared machine.** Whisper runs on the machine hosting the session, not the device recording —
a phone recording into a host's session sends audio phone → hub → host bridge, and the host's
`whisper-cli` transcribes it; the phone needs nothing installed. `cliStatus`/`hello` send `whisper`
to a guest too (unlike `claudeCli`/`codexCli`, which are owner-only), because the mic button has
to reflect the *host's* install. A guest may `transcribe` iff they hold the `prompt` capability —
transcription only fills the composer, so a guest whose prompts need approval still goes through
approval staging when they press Send.

## Business rules

- `transcribe` needs the `prompt` capability, not a session grant — nothing in the message names a
  session, and dictating is exactly as privileged as typing
- `installWhisperModel` is owner-only, permanently — it writes into the host's app data folder
- an English-only model is always run with `-l en` and never asked to translate, regardless of the
  language or translate flag requested — it can do neither
- a named non-English language (or translate) with only the English-only model installed is
  refused rather than silently mistranscribed; `auto` with nothing installed but the English model
  falls back to it
- one transcription and one model download run at a time per bridge; the audio may be a guest's
  but the CPU is the host's
- a recording starts with a `VOICE_INITIAL_SECONDS` (2 min) limit. In the last `VOICE_WARN_SECONDS`
  (30s) of it a warning shows over the recording with a "+2 min" button; each press adds
  `VOICE_EXTEND_SECONDS`, up to the `VOICE_MAX_SECONDS` (10 min) ceiling, where the button is hidden
- at the limit the recording auto-stops and is transcribed as caught; no audio is lost
- the bridge's transcribe timeout scales with the recording's length, so a long clip on a slow
  machine is not cut short; the client waits a fixed margin longer than that budget
- Send while recording or transcribing finishes the recording and sends once the transcript is spliced in; a failed or empty transcription sends nothing and leaves the prompt as it was
- while recording, what is heard is written into the prompt at the caret as it is heard: committed
  text, then a preview of the open tail, with word-shaped placeholders for speech not yet transcribed.
  The prompt is read-only until the recording ends.
- Done ends listening and finishes the transcription, leaving the text in the prompt to edit. Send
  does the same and sends the message once the final text lands. Discard throws the recording away and
  restores the prompt exactly as it was before dictating.
- once Done or Send is pressed, Discard and Done are disabled until the final text lands, so a slow
  final transcription cannot be thrown away. The toolbar's Send still works then: it sends the text
  once it lands.
- Esc while recording discards the dictation as Discard does, dropping the audio and any transcript
  still in flight; an open @-mention menu takes the first Esc instead.
- interim previews are never queued: the bridge answers one busy while any transcription is running,
  and the client skips that tick silently. Commits and the final transcription queue as normal.
- audio is committed in chunks: once the open tail passes `VOICE_COMMIT_SECONDS` (15 s) it is cut at
  the quietest frame in its last `VOICE_CUT_SEARCH_SECONDS` (3 s) and transcribed once. At most one
  commit is in flight; a failed commit's audio is folded into the next chunk or the final pass. An
  empty commit over audio the preview showed words for counts as failed, so those words stay on
  screen; a retry waits for new audio. An empty commit over silence advances as normal.
- on the user's own machine, after their first English or auto dictation, the composer offers once
  to download the local speech for faster English dictation (`fastEnglishOffer`); the answer is kept
  per machine in this browser, and after a yes the row shows the install's progress or a retry.
- the kept-loaded whisper-server runs with no carried-over context (`-nc`): otherwise one request's
  text became the next one's prompt, and a dictation commit dropped the words its preview had shown.
- Done and Send transcribe only the audio after the last commit, and insert the committed text and
  that tail as one splice.
- during recording the prompt belongs to dictation: a change made to it from outside, such as a rewind
  prefill or a draft sent from another tab, is overwritten by the next preview update.
- a dictation's draft is not saved while it runs, so a reload mid-recording keeps none of the preview text.
- on a phone the waveform covers the field while recording, so live text is not shown there; the field
  stays one line high meanwhile, and the final text lands in it as before.
- a Send pressed while dictating survives leaving the session: the message is built from the prompt as
  it stood before dictating, with the transcript at the place dictation started, and sent to that
  session; its draft is cleared. Dictation that was not sent is still dropped when the composer
  unmounts, and the mic is released either way.
- dictation in a card field (an "Other…" answer, a plan-comment note) only fills or appends text;
  it never picks an option, advances, saves or submits. Those fields show the mic only with the
  `prompt` capability, and a recording ends when its field closes
- only one "Other…" answer records at a time; the other questions' mics are disabled
- a model download is refused while `LINES_WHISPER_MODEL` pins a single external model file
- an iOS home-screen app asks for the mic on every recording: WebKit does not keep the grant once
  the tracks stop, and standalone apps have no per-site permission setting. In a Safari tab,
  aA → Website Settings → Microphone → Allow makes it stick. Holding the stream open between
  recordings would stop the prompts but keep iOS's mic indicator lit, so it is not done

- English dictation goes to the bridge's Parakeet recognizer when the speech runtime is installed and
  the language is English, or `auto` with English remembered for this user; a result that does not read
  as English is sent to whisper instead, and clips longer than two minutes always go to whisper

## Architectural rules

- one `useVoiceDictation` serves every mic; the composer and the cards differ only in what
  `onText` does with the transcript
- voice input is not a `ProviderCapabilities` field — the prompt reaches either provider as plain
  text either way, so it is not a per-provider concern
- `insertAtCaret` is the one place text is spliced into a `MentionValue` and its ranges remapped;
  mention completion and voice insertion both call it rather than duplicating the range math
- the model a recording uses is decided twice by the same rule (`pickWhisperModel` server-side,
  `whisperModelFor` shared) rather than the client asking the bridge — so the mic's warning and the
  Settings row never have to round-trip to agree with what will actually run
- the downloaded model is only renamed into place after its byte count matches the announced
  `content-length` and its header carries ggml's magic number — a half-written or HTML-error-page
  file can never reach the path `whisperCli.ts` treats as ready

## Tests

- `server/src/whisperCli.test.ts` — binary discovery order (bundled → pinned → Homebrew → PATH),
  installed-model discovery, `pickWhisperModel`'s language rules
- `server/src/transcribe.test.ts` — language/translate flags reaching whisper, the English-only
  fallback, oversize/non-WAV/queue-cap refusals, timeout (including the length-scaled default) and
  cleanup, and interim requests: refused while anything runs, run when idle, and a refusal not
  breaking the queue
- `server/src/voiceLimit.test.ts` — the extend ceiling, the warning window, and the transcribe budget
- `server/src/whisperModel.test.ts` — a complete download, an HTTP error, a truncated download, a
  non-model response — each checked against the `.part` file and the final path

## Related decisions

- local whisper.cpp over a hosted STT API: private, no API key, and the same code path works on
  browser, phone and desktop
- the dictation language decides the model rather than offering a model picker — only two files
  exist to choose between (English-only, and one multilingual model), so a separate model choice
  would only let someone pick the wrong one
- interim previews are refused rather than queued: a preview delayed behind the final transcription
  would show stale text exactly while the user waits for the result
- chunks are cut at the quietest frame near the end of the open tail rather than at a fixed length,
  so a cut is least likely to split a word
- auto-download deferred no further than the model: the binary is bundled on desktop but still a
  manual `brew install` on any other machine, since a whisper.cpp release also needs `cmake` to
  build reproducibly at install time
