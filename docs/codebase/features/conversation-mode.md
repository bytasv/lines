# Conversation mode

Covers: `conversation-mode`, `spoken-replies`, `local-speech-recognition`, `local-speech-synthesis`, `voice-runtime-install`.

## Purpose

Talk to a session instead of typing: the mic stays open, what you say is transcribed on the bridge
and sent as a normal prompt, and the agent's replies are read aloud. Saying "stop", then "yes",
interrupts a running agent and ends the conversation. Speech never leaves the machine hosting the session:
recognition and synthesis run on the bridge (or in the browser's own voices as a fallback), and the
provider only ever sees text.

Conversation mode is an alternative to the composer, not a separate session: while it is on, the
composer is replaced by a voice dock, and the transcript shows the replies that were read aloud.

## Entry points

- Conversation button (`web/src/components/ConversationButton.tsx`) — in the composer toolbar just
  before the mic; hidden while conversation mode cannot start on this machine (no secure page, voice
  input not set up, or no model for the dictation language)
- Voice dock (`web/src/components/ConversationPanel.tsx`) — replaces the composer while the mode is
  on; shows running background tasks on top as the composer does, the state, the words being captured,
  Mute, Stop and End, and the answer sheet when the agent asks something
- Settings → Voice (`web/src/components/VoiceSection.tsx`) — the **Conversation mode** group (pause
  length, checklist read-aloud, acknowledgement, voice and speed) and the **Local voice** row that
  installs or updates the speech runtime
- `server/src/index.ts` — the `speak`, `speakCancel`, `ttsStatus`, `voiceStart`, `voiceAudio`,
  `voiceStop`, `installTtsModel`, `installVoiceModels` and `installVoiceRuntime` handlers

## Files

- `web/src/lib/useConversation.ts` — the engine: owns the microphone stream, the player, the socket
  calls and the transcript watcher; runs the effects the state machine asks for
- `web/src/lib/conversationMachine.ts` — turn-taking as a pure step function: barge-in, echo
  filtering, the stop confirmation, what a finished utterance means
- `web/src/lib/voiceIntent.ts` — classifies an utterance as stop, yes, no, repeat, exit, noise or a
  prompt; English only
- `web/src/lib/conversationAsk.ts` — the agent's pending question, permission or plan, and the
  spoken answers to it
- `web/src/lib/speechSelector.ts` — which lines of a turn are spoken (the 🔊 summary, checklist
  progress, questions, outcomes) and the transcript view that shows only the spoken replies
- `web/src/lib/ttsPlayer.ts` — plays the bridge's sentence chunks back to back, prefetches the short
  acknowledgements, falls back to the browser's voices
- `web/src/components/ReadAloud.tsx` — the speaker shown on a reply or checklist step while it plays
- `server/src/voicePipeline.ts` — the bridge's speech input: Silero voice detection, Parakeet for
  English, whisper-server for other languages, Smart Turn for end of turn, and the English dictation
  route
- `server/src/tts.ts` — the bridge's speech output: Kokoro on the Apple GPU (MLX) or on the CPU
  (ONNX), in a helper process
- `server/src/whisperServer.ts` — keeps whisper-server loaded for the non-English path
- `server/src/voiceRuntime.ts`, `server/src/voiceRuntimeLock.ts`, `server/src/voiceRuntimeMlx.ts` —
  the owner-only installer for the speech runtime and its pinned dependencies
- `server/src/sessions.ts` — `VOICE_PROMPT`, the addendum sent with a spoken prompt: its replies are
  read aloud, so the reply opens with a 🔊 spoken summary
- `shared/voiceTurn.ts` — the end-of-turn rule shared by the bridge and the tests
- `shared/types.ts` — the speech messages, their authorization, the conversation settings' limits

## Business rules

- From the logo's panel conversation mode is held with the coordinator, whichever session is selected
  ([lines-coordinator](lines-coordinator.md)).
- Stop works in two steps: saying "stop" asks for confirmation; "yes"
  or "yes, stop", or the dialog's "Yes, stop", interrupts the agent and then ends the conversation.
  "Keep going" or silence carries on. The dock's Stop button skips the confirmation and does the same
  as a confirmed stop.
- End leaves conversation mode and lets the agent keep working. Stopping the agent always ends the
  conversation too.
- Saying "stop" with nothing running only silences what is being read aloud.
- Spoken prompts are sent with the voice flag, which the bridge records on the user event and which
  gives the agent the spoken-reply addendum. Typed turns never get it.
- An ask is answered by voice on its card. On the opening "Design it in Kubi first" question, "skip" picks
  Skip, implement; "one" or "two" follow the card's order, with Kubi on the left whatever the agent listed
  first; Kubi by voice sends at once, and with the follow-up open the words are its answer
  (`web/src/lib/kubiChoice.ts`). "Never mind" still dismisses any question.
- Only the agent's own voice coming back through the microphone is ignored, and only as a would-be
  prompt: commands (stop, yes, no, repeat, end conversation) are never dropped as echo.
- Speech input and output need the prompt capability, not a session grant; installing the speech
  runtime or the Kokoro model is owner-only, like the whisper model install.
- The speech runtime installs only from pinned npm tarballs checked against their integrity hashes,
  and a pinned uv binary checked by SHA-256; no install scripts run. It is written under the host's
  app folder.
- The bridge reads replies only when the dictation language is English or `auto`, or translate is on;
  otherwise the browser's own voices read them.
- Under the `auto` dictation language, a user last heard speaking English starts the next conversation
  on the English path. Each turn is checked, and a turn that does not read as English goes to whisper,
  which detects the language again. The memory is kept in the bridge's process, so a restart forgets it.
- Checklist progress is read only while a turn runs; a step still waiting to be read is dropped when
  the agent speaks its own words or the turn ends, so progress never plays after the answer.
- A conversation shows only the replies that were read aloud (the 🔊 lines, or the first two
  sentences of a reply that has none); written answers and narration stay in the transcript for
  reading.

## Architectural rules

- The conversation engine is a module-level singleton (one conversation per tab); the state machine
  stays pure, so every turn-taking decision is tested without a browser.
- The bridge keeps no conversation state beyond each user's last spoken language: a speech stream
  belongs to the link that opened it, and recognition and synthesis run in helper processes that are
  restarted on engine change.
- The conversation mode is a composer replacement, not a new session status: the session's own
  status (running, waiting) still decides what Stop means.

## Tests

- `server/src/conversationMachine.test.ts` — barge-in, echo, the stop dialog and its answers
- `server/src/voiceIntent.test.ts`, `server/src/conversationAsk.test.ts`
- `server/src/speechSelector.test.ts` — spoken lines, checklist selection, the spoken transcript view
- `server/src/voicePipeline.test.ts` — turn endings, the English route, partial captions
- `server/src/tts.test.ts`, `server/src/whisperServer.test.ts`, `server/src/voiceRuntime.test.ts`,
  `server/src/voiceTurn.test.ts`
- `server/src/messageAuthz.test.ts` — the speech messages' capability and owner gates

## Related decisions

- local speech recognition and synthesis on the bridge, not a hosted speech API: the audio stays on
  the machine hosting the session, as with [voice-input](voice-input.md)
- the conversation's turn-taking is a pure state machine rather than spread across the UI, so the
  stop and echo rules are tested directly
