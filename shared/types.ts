/**
 * Browser <-> bridge wire contract, distinct from the bridge <-> worker
 * PROTOCOL_VERSION in server/src/workerProtocol.ts.
 *
 * These two halves ship together today, so nothing *enforces* this yet — but skew
 * is no longer silent either: the client compares this constant against the
 * bridge's `hello` and says so in a header pill (`protocolSkew`, SkewBanner).
 * It exists because the hosted web app ships independently of every installed
 * bridge, and a version the client can read is the prerequisite for degrading
 * gracefully instead of throwing on a message shape it does not know.
 *
 * When to bump:
 *  - a new message type, or a new required field: bump.
 *  - **removing or renaming a field a client renders: bump.** This is the case
 *    that was missed. Dropping `SessionMeta.caveman` was wire-compatible in the
 *    types and still crashed every browser holding an older bundle, which read
 *    `session.caveman.enabled` on a meta that no longer had the field.
 *  - adding an *optional* field: free, no bump. An older client ignores it.
 */
/**
 * 2: a bridge at this version understands the `grant` field on the relay's `open`
 * frame and enforces `MESSAGE_AUTHZ`. The relay refuses to wire a guest to
 * anything older (COLLAB_MIN_PROTOCOL), because a bridge that silently drops the
 * grant would serve that guest as if they owned the machine. A `>=` gate, so
 * every version above still clears it.
 *
 * 3: `SessionMeta.caveman` is gone (a client older than this renders it and
 * throws), along with the rest of the removals since 2.
 *
 * 4: OpenAI (Codex) as a second agent provider — the `openai*` login messages,
 * `hello.openaiAuth`, and `ModelOption.provider`. A client older than this would
 * offer no way to connect an OpenAI account while the bridge happily runs codex
 * sessions, and would auto-open the Claude login modal at a user who has one.
 *
 * 5: end-to-end encryption (`e2ee*`), the `hello.local` locality flag, and the
 * agent-memory review gate. A client older than this cannot enroll a device key,
 * so a bridge in strict mode refuses it — which is the intended behaviour, and
 * the reason strict mode is off until every client has been updated.
 *
 * 6: host-issued guest grants (`mintGuestGrant`, `guestGrant`). A guest channel
 * is end-to-end encrypted and admitted only on a token this bridge minted; a
 * relay's word that someone is a guest is no longer enough. A guest client older
 * than this sends plaintext and is refused, and the relay refuses to put a guest
 * through to a bridge older than this, which would still take the relay's word.
 *
 * 7: the Kubi design pane — `setSessionDesign`, `SessionMeta.design`, the
 * `kubiGuard` file request, and the `kubiDesign*` relay that lets the session's
 * agent draw in it. An older bridge denies the messages and answers the request
 * 400, so the pane could neither keep its link, prove anything, nor be drawn in.
 *
 * 8: pinned workflow packages, owner controls and chunked artifact downloads.
 */
export const APP_PROTOCOL_VERSION = 8;
export * from './workflowPackages.ts';
import type { WorkflowPackage, PackageAction, PackageRun, PackageFiles } from './workflowPackages.ts';

/**
 * The handshake shapes the `e2ee*` messages below carry. Imported rather than
 * redeclared so the wire contract and the crypto that produces it cannot drift;
 * `./e2ee.ts` imports nothing, so this cannot cycle.
 */
import type { HandshakeAccept, HandshakeConfirm, HandshakeOffer } from './e2ee.ts';
import type { GenDraft } from './genAi.ts';
import type { Annotation, PictureMark } from './annotations.ts';
import { GEN_PROPOSE_TOOL } from './genAi.ts';
import type { QuickReply } from './quickReply.ts';
import type {
  KubiDesignRequest,
  KubiPictures,
  KubiPreviewProblem,
  KubiPreviewShot,
  KubiRunnerStatus,
  SessionDesignLink,
} from './kubiDesign.ts';

/**
 * Workspace reads the browser makes over the WebSocket rather than plain HTTP.
 *
 * These were `/file`, `/tree`, `/find`, `/docs` and `/attachments/*` GETs with the
 * Clerk token in the query string. Moving them onto the already-authenticated
 * socket removes that token from URLs (and so from logs and browser history),
 * and means a connection reached through a relay needs no HTTP surface at all.
 */
export type FileRequestKind =
  | 'workflowPackage'
  | 'workflowArtifact'
  | 'file'
  | 'tree'
  | 'find'
  | 'docs'
  | 'attachment'
  | 'syncLog'
  | 'grep'
  | 'sessionSearch'
  | 'media'
  | 'writeFile'
  | 'createPath'
  | 'movePath'
  | 'copyPath'
  | 'deletePath'
  | 'kubiGuard'
  | 'kubiCapture'
  /** `paths[0]` into the user's asset library, as made in `sessionIds[0]`. */
  | 'addAsset';

export interface FileRequestParams {
  packageFiles?: PackageFiles;
  packageDigest?: string;
  packageOwner?: string;
  /** file/tree/docs/media/writeFile/createPath: exactly one (createPath: the
   *  absolute path to create, which need not exist yet). movePath/copyPath:
   *  `[source, destination]`. deletePath: one or more. find/grep: one per project root.
   *  sessionSearch: the project roots whose sessions are searched when
   *  `sessionIds` is absent. */
  paths?: string[];
  /** find/grep/sessionSearch: the query. */
  q?: string;
  limit?: number;
  /** find/grep: also match gitignored files (`.env`, build output). Defaults to false —
   *  the `@mention` menu never asks for them, only the file palette's toggle does. */
  includeIgnored?: boolean;
  /** grep/sessionSearch: how `q` is matched — see {@link buildMatcher}. */
  caseSensitive?: boolean;
  regex?: boolean;
  wholeWord?: boolean;
  /** sessionSearch: exactly these sessions. Absent = every session under `paths`. */
  sessionIds?: string[];
  /** attachment: path relative to the user's attachments root. kubiCapture: the capture's id. */
  rel?: string;
  /** kubiGuard only: take a fresh baseline of `paths[0]` instead of comparing against the last one. */
  baseline?: boolean;
  /** media only: byte offset of the chunk to read. */
  offset?: number;
  /** media only: chunk length in bytes; the bridge clamps it to its chunk size. */
  length?: number;
  /** writeFile only: the file's new contents, UTF-8. */
  content?: string;
  /** writeFile only: the `mtimeMs` the edit was based on. A file changed since
   *  then answers 409 instead of being overwritten; absent = write unconditionally. */
  expectedMtimeMs?: number;
  /** createPath only: whether to create an empty file or a directory. */
  type?: 'file' | 'dir';
  /** copyPath only: when the destination is taken, copy to a free name beside
   *  it (`a copy.ts`, `a copy 2.ts`) instead of answering 409. */
  unique?: boolean;
  /** deletePath only: remove outright rather than move to the OS trash. */
  permanent?: boolean;
}

/** Bodies mirror the old JSON responses; `attachment` returns base64 bytes. */
export interface AttachmentBody {
  data: string;
  mediaType: string;
}

/**
 * One chunk of a previewable workspace file (image, video, audio, pdf). Media is
 * pulled a chunk per request so one large frame never holds the shared socket.
 */
export interface MediaChunkBody {
  /** This chunk's bytes, base64. */
  data: string;
  mediaType: string;
  /** The whole file's size, so the client knows when to stop. */
  size: number;
}

/**
 * Desktop auto-update, surfaced in the browser because that is where the user is
 * looking — not the tray. `restartBlocked` and `restartBlockers` are the bridge's
 * contribution: a restart kills in-flight CLI work, so it is refused while any
 * session {@link blocksRestart}.
 */
export interface UpdateStatus {
  state: 'idle' | 'available' | 'downloading' | 'ready' | 'error';
  /** Version being offered, when one is. */
  version?: string;
  /** 0..100 while downloading. */
  progress?: number;
  message?: string;
  /** Kept for clients older than `restartBlockers`: true when that list is non-empty. */
  restartBlocked?: boolean;
  /** The sessions refusing the restart, so the banner can name them and jump there. */
  restartBlockers?: { id: string; title: string }[];
  /**
   * This shell answers `checkForUpdate` and its updater is running. Absent from
   * older shells, dev builds and Tilt, where asking would do nothing.
   */
  canCheck?: boolean;
  /** A check of the update feed is in flight. */
  checking?: boolean;
  /** When the last check settled, success or failure (ms epoch). */
  checkedAt?: number;
}

/** Who the client is actually talking to, sent on `hello`. */
export interface BridgeInfo {
  /** Package version of the running bridge — for display and support. */
  version: string;
  /** Contract version; compare against the client's own APP_PROTOCOL_VERSION. */
  appProtocol: number;
  /**
   * Whether this machine can take pictures of a session's designs for a phone
   * (`kubiPreview`): only where the desktop app runs the bridge. Owner connections
   * only; absent from a bridge older than this field, which cannot either.
   */
  designPreviews?: boolean;
  /**
   * Whether this machine can have Kubi save how a page's live components look, for a
   * Design pane where they cannot run (`kubiLooks`): only where the desktop app runs
   * the bridge. Guests are told too, since theirs is such a pane. Absent from a bridge
   * older than this field, which answers that message with an error on screen.
   */
  designLooks?: boolean;
  /**
   * Whether this bridge takes `annotations` on a prompt (./annotations.ts). Guests are told too.
   * Absent from a bridge older than this field, which would drop them: they then go out as plain text.
   */
  annotations?: boolean;
  /**
   * Whether this bridge passes on what is drawn on a generation's pictures (`GenRef.marks`). An
   * older one drops it without a word, and the run would be paid for without its annotations.
   */
  genMarks?: boolean;
  /**
   * Whether this bridge takes `approvePlan`: approving a plan after a message has
   * already answered its card. Absent from a bridge older than this field, which
   * cannot, so a client then offers Approve only while the card is pending.
   */
  planApproval?: boolean;
  /**
   * Whether this bridge runs Gen AI (`genSubmit`, `genRequest`, the card's `answer`).
   * Says what the build can do, not who may use it: that is `GenAccess`.
   */
  genAi?: boolean;
  /** Whether this bridge takes `genUpload`. Absent from one older than this field, which never answers it. */
  genUpload?: boolean;
  /** Whether a GPT session on this bridge can propose a generation (`gen_propose`). Absent from one older than this field, where only Claude can. */
  genCodex?: boolean;
}

/** The largest file `genUpload` carries: in base64 it has to fit one frame of the bridge's socket (64 MB). */
export const GEN_UPLOAD_MAX_BYTES = 45 * 1024 * 1024;

export type ClaudeCliState = 'ok' | 'missing' | 'outdated';

/**
 * The Claude Code CLI the host machine runs turns with, as discovered by the
 * bridge (server/src/claudeCli.ts, which re-exports these two types).
 *
 * Declared here rather than in the server workspace for the same reason
 * `PLAN_DIR_MARKER` is: the browser renders this in Settings -> Updates and must
 * not import server code to do it.
 *
 * `path` is filled in on the bridge side only. It is an absolute path to the
 * binary — i.e. the host's home directory and username — so the wire copy in
 * `hello` is built field by field and deliberately leaves it out.
 */
export interface ClaudeCliStatus {
  state: ClaudeCliState;
  /** Absolute path to the binary; absent only when `state === 'missing'`, and never sent to a client. */
  path?: string;
  /** Parsed `x.y.z`; absent when the binary exists but would not report one. */
  version?: string;
  /** Echoed so callers can word their own message without importing the constant. */
  minVersion: string;
}

export type CodexCliState = 'ok' | 'missing' | 'outdated';

/**
 * The Codex CLI the host machine runs OpenAI turns with, the mirror of
 * {@link ClaudeCliStatus} and here for the same reason: the browser has to be
 * able to say "not installed, here is how" without importing server code.
 *
 * `path` carries the same caveat — it names the host's home directory, so the
 * wire copy in `hello` is built field by field and leaves it out.
 */
export interface CodexCliStatus {
  state: CodexCliState;
  /** Absolute path to the binary; absent only when `state === 'missing'`, and never sent to a client. */
  path?: string;
  /** Parsed `x.y.z`; absent when the binary exists but would not report one. */
  version?: string;
  /** Echoed so callers can word their own message without importing the constant. */
  minVersion: string;
}

/**
 * Where to send someone who has no CLI at all, and the one-line install for the
 * CLI that has one.
 *
 * Declared beside the status shapes rather than in the bridge modules that probe
 * for them: the refusal text the server writes and the install button the
 * browser renders have to name the same place, and a second copy in `web/` is
 * how they drift.
 */
export const CLAUDE_INSTALL_URL = 'https://docs.claude.com/en/docs/claude-code/setup';
export const CODEX_INSTALL_URL = 'https://developers.openai.com/codex/cli';
export const CODEX_INSTALL_COMMAND = 'npm i -g @openai/codex';
/**
 * The codex that can take a steered message *while it is writing a response*
 * (`instant_interrupt`, on by default in later releases). Older ones only read
 * it once the response is done — measured: a mid-story steer waited ~2 minutes
 * on 0.156.1 and ~0.1s on 0.162.1 (server/scripts/spike-interject-ack.ts).
 * Below it everything still works; the browser only suggests the update.
 */
export const CODEX_LIVE_STEER_MIN_VERSION = '0.159.0';
/**
 * The first Claude Code CLI with the experimental Code Mode
 * (`CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`), gating
 * `UserUiSettings.claudeCodeMode`. Separate from the bridge's own
 * `MIN_CLAUDE_VERSION` floor: an older CLI still runs every turn, it just never
 * gets the flag. Here rather than in server/src/claudeCli.ts so Settings can
 * name it on a disabled toggle without importing server code.
 */
export const CLAUDE_CODE_MODE_MIN_VERSION = '2.1.323';

export type WhisperState = 'ready' | 'missing-binary' | 'missing-model' | 'outdated';

/**
 * The local whisper.cpp install the bridge transcribes voice input with, as
 * discovered by server/src/whisperCli.ts. Here beside the CLI statuses for the
 * same reason they are: the composer's mic button and Settings -> Updates render
 * it and must not import server code.
 *
 * Not per provider: the prompt reaches the model as typed text either way. And
 * unlike `claudeCli`, a guest is sent it too — the audio is transcribed on the
 * machine that hosts the session, so the mic button follows the *host's* install.
 *
 * `path` and `modelPaths` are bridge-side only: they are absolute paths under
 * the host's home directory, so the wire copy is built field by field without
 * them. `models` (bare file names) is what a client sees instead.
 */
export interface WhisperStatus {
  state: WhisperState;
  /** Absolute path to `whisper-cli`; absent when `state === 'missing-binary'`, never sent to a client. */
  path?: string;
  /** Installed model file name -> absolute path; never sent to a client. */
  modelPaths?: Record<string, string>;
  /** Installed model file names, e.g. `ggml-base.en.bin`. Empty when `missing-model`. */
  models?: string[];
  /** Parsed `x.y.z`; absent when the binary would not report one. */
  version?: string;
  minVersion: string;
}

/** The one-line install for whisper.cpp, shared so the pane and the bridge's
 *  refusal name the same command. */
export const WHISPER_INSTALL_COMMAND = 'brew install whisper-cpp';
/** Where the bridge keeps downloaded models, as shown to a person. */
export const WHISPER_MODEL_DIR_HINT = '~/.lines-app/models';

/**
 * The two models the bridge downloads and looks for. Nobody picks one: the
 * dictation language does (see {@link whisperModelFor}) — a small, fast
 * English-only model for English, and the full multilingual one for anything
 * else, since the smaller multilingual models are poor outside English.
 */
export const WHISPER_MODELS = [
  { file: 'ggml-large-v3-turbo-q5_0.bin', label: 'Multilingual (Large v3 Turbo)', sizeLabel: '574 MB' },
  { file: 'ggml-base.en.bin', label: 'English (Base)', sizeLabel: '148 MB' },
] as const;
export type WhisperModelFile = (typeof WHISPER_MODELS)[number]['file'];

/** The model a dictation language needs. `auto` needs the multilingual one —
 *  it may hear any language. Translation is irrelevant for English. */
export function whisperModelFor(language: string): (typeof WHISPER_MODELS)[number] {
  return language === 'en' ? WHISPER_MODELS[1] : WHISPER_MODELS[0];
}

/** Whether the installed models can take `language` — the bridge's
 *  `pickWhisperModel` rule, so the mic and the pane agree with it. */
export function voiceModelReady(installed: readonly string[], language: string): boolean {
  return language === 'en' ? installed.length > 0 : installed.some(isMultilingualWhisperModel);
}

export function isWhisperModelFile(file: string): file is WhisperModelFile {
  return WHISPER_MODELS.some((m) => m.file === file);
}

/** `.en` models are English-only; any other ggml model is multilingual. */
export function isMultilingualWhisperModel(file: string): boolean {
  return !/\.en(?:[.-]|$)/.test(file);
}

export function whisperModelUrl(file: WhisperModelFile): string {
  return `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${file}`;
}

/**
 * The bridge fetching one of {@link WHISPER_MODELS} itself, for Settings ->
 * Updates. `idle` covers both "never started" and "finished" — a finished
 * download shows up in `WhisperStatus.models`, not here.
 */
export type WhisperModelDownload =
  | { state: 'idle' }
  | { state: 'downloading'; file: WhisperModelFile; received: number; total: number | null }
  | { state: 'error'; file: WhisperModelFile; message: string };

/**
 * Dictation languages offered in Settings. `auto` lets whisper detect the
 * language per recording, which can misjudge a very short clip — hence the
 * fixed choices. Codes are whisper's (ISO 639-1); the bridge accepts any code
 * of that shape, this list is only what the picker shows.
 */
export const VOICE_LANGUAGES: readonly { code: string; label: string }[] = [
  { code: 'auto', label: 'Detect automatically' },
  { code: 'en', label: 'English' },
  { code: 'lt', label: 'Lithuanian' },
  { code: 'lv', label: 'Latvian' },
  { code: 'et', label: 'Estonian' },
  { code: 'pl', label: 'Polish' },
  { code: 'de', label: 'German' },
  { code: 'fr', label: 'French' },
  { code: 'es', label: 'Spanish' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'nl', label: 'Dutch' },
  { code: 'sv', label: 'Swedish' },
  { code: 'da', label: 'Danish' },
  { code: 'no', label: 'Norwegian' },
  { code: 'fi', label: 'Finnish' },
  { code: 'cs', label: 'Czech' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'ru', label: 'Russian' },
  { code: 'tr', label: 'Turkish' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'zh', label: 'Chinese' },
];

/** `auto` or a two/three-letter language code — the shape the bridge will
 *  pass to `whisper-cli -l`, and nothing else. */
export function isVoiceLanguage(code: string): boolean {
  return code === 'auto' || /^[a-z]{2,3}$/.test(code);
}

/** A recording's limit when it starts. */
export const VOICE_INITIAL_SECONDS = 120;
/** What one "+2 min" press adds to the limit. */
export const VOICE_EXTEND_SECONDS = 120;
/** How long before the limit the warning (and the extend button) shows. */
export const VOICE_WARN_SECONDS = 30;
/** Hard ceiling, however many times the limit is extended; the bridge's byte
 *  cap is sized from it. */
export const VOICE_MAX_SECONDS = 600;
/** Live dictation: at least this much new audio before the next interim preview. */
export const VOICE_INTERIM_TICK_SECONDS = 1.5;
/** Live dictation: an open tail longer than this is cut and transcribed once ("committed"). */
export const VOICE_COMMIT_SECONDS = 15;
/** Live dictation: the cut lands on the quietest frame within this many seconds of the tail's end. */
export const VOICE_CUT_SEARCH_SECONDS = 3;
/**
 * Decoded WAV bytes the bridge accepts in one `transcribe`. 16 kHz mono 16-bit
 * PCM is 32 KB/s, so {@link VOICE_MAX_SECONDS} is ~19.2 MB; the rest is headroom.
 * Base64 of that (~32 MB) still fits the bridge's and the relay's frame limits.
 */
export const VOICE_AUDIO_MAX_BYTES = 24 * 1024 * 1024;

/** The limit after one more extend, never past {@link VOICE_MAX_SECONDS}. */
export function extendVoiceLimit(limitSeconds: number): number {
  return Math.min(limitSeconds + VOICE_EXTEND_SECONDS, VOICE_MAX_SECONDS);
}

/** Milliseconds left once inside the last {@link VOICE_WARN_SECONDS} of the
 *  limit, otherwise null. Never negative. */
export function voiceLimitWarning(elapsedMs: number, limitSeconds: number): number | null {
  const left = limitSeconds * 1000 - elapsedMs;
  if (left > VOICE_WARN_SECONDS * 1000) return null;
  return Math.max(0, left);
}

/** 16 kHz mono 16-bit PCM. */
const VOICE_BYTES_PER_SECOND = 32_000;

/**
 * How long whisper may take on a recording of `audioBytes` decoded WAV bytes:
 * a base generous for the base model on a laptop, plus a second per second of
 * audio, since a VPS bridge is slower and a 10 min clip takes a while. The
 * client's deadline is derived from it too, so the two cannot drift.
 */
export function transcribeBudgetMs(audioBytes: number): number {
  return 120_000 + Math.ceil(audioBytes / VOICE_BYTES_PER_SECOND) * 1000;
}

/**
 * Conversation mode: the line in an agent's reply that is meant to be read
 * aloud starts with this marker (inside a Markdown blockquote for the final
 * summary). The bridge asks for it in the voice addendum; the browser looks for
 * it when choosing what to speak.
 */
export const SPOKEN_MARK = '🔊';

/**
 * The bridge's Kokoro text-to-speech helper, for conversation mode. Sent to
 * guests too, on the same terms as {@link WhisperStatus}: a guest's spoken
 * answers are synthesized on the host.
 *
 * `ready` means a `speak` will be answered with audio. When it is false the
 * browser falls back to its own `speechSynthesis` voices; `reason` says why:
 * `missing-runtime` (no Kokoro helper on this machine), `missing-model` (the
 * helper is there but the model was never downloaded), `error` (it failed to
 * start; `message` has the first line of what it said).
 */
export interface TtsStatus {
  ready: boolean;
  /** Voice ids the helper offers, e.g. `af_heart`. Empty when not ready. */
  voices: string[];
  /** A model download is running. */
  downloading: boolean;
  /** Download progress 0..1; absent when the size is unknown or nothing downloads. */
  progress?: number;
  reason?: 'missing-runtime' | 'missing-model' | 'error';
  message?: string;
}

/**
 * The bridge's local speech pipeline for conversation mode: Silero finds speech
 * and pauses, Parakeet (English) or whisper (other languages) transcribes, and
 * Smart Turn judges when the speaker is done (see shared/voiceTurn.ts). The
 * browser only streams the mic. Sent to guests too, on the same terms as
 * {@link WhisperStatus}: their speech is processed on the host.
 *
 * Not ready: the browser keeps using its own endpointing and `transcribe`.
 * `missing-runtime`: the Node packages it runs on are not installed;
 * `missing-model`: they are, but the models were never downloaded.
 */
export interface VoicePipelineStatus {
  ready: boolean;
  downloading: boolean;
  /** Download progress 0..1, when the total size is known. */
  progress?: number;
  reason?: 'missing-runtime' | 'missing-model' | 'error';
  message?: string;
}

/**
 * The local voice's runtime (server/src/voiceRuntime.ts), installed from
 * Settings by the owner: the packages the speech pipeline and Kokoro run on.
 * `outdated`: one is installed, but this build expects newer versions.
 */
export interface VoiceRuntimeStatus {
  state: 'missing' | 'installing' | 'ready' | 'error';
  /** This machine gets the Apple-GPU voice (Kokoro on MLX). */
  gpu: boolean;
  /** What the install is doing now, in words. */
  phase?: string;
  /** 0..1, when known. */
  progress?: number;
  message?: string;
  outdated?: boolean;
}

/** Audio a conversation stream carries: raw base64 of 16 kHz mono 16-bit LE PCM. */
export const VOICE_STREAM_RATE = 16_000;
/** The most audio one `voiceAudio` may carry (2 s), so a stalled tab cannot flood the bridge. */
export const VOICE_STREAM_MAX_CHUNK_BYTES = 2 * VOICE_STREAM_RATE * 2;

/** The Kokoro voice used when none is picked. */
export const TTS_DEFAULT_VOICE = 'af_heart';
/** Characters the bridge accepts in one `speak`: a few sentences, never a whole answer. */
export const TTS_TEXT_MAX_CHARS = 2_000;
/** Playback speeds conversation mode offers; 1 = Kokoro's natural pace. */
export const TTS_SPEEDS = [0.9, 1, 1.15, 1.3] as const;
/** Conversation mode: how long a pause ends what you are saying, in seconds. */
export const CONVERSATION_PAUSES = [0.6, 0.9, 1.4] as const;

/**
 * 'auto' is UI-level: the SDK runs in acceptEdits underneath while the bridge
 * server auto-approves tool calls its guard considers safe and prompts only
 * for dangerous ones (a local replica of the CLI's auto mode).
 */
export type PermissionMode = 'default' | 'auto' | 'plan' | 'acceptEdits' | 'bypassPermissions';

/**
 * How hard the engine thinks on a turn. One union covering both vendors, whose
 * vocabularies turn out to be identical: Claude's `EffortLevel` and the set
 * codex's own API reports as supported are both `low..max`. Which values a given
 * session may use is still a *capability* (`ProviderCapabilities
 * .reasoningEfforts`) rather than a property of this type, because that is where
 * a future divergence belongs.
 *
 * Deliberately no `minimal`: OpenAI's config reference lists it, and a codex turn
 * sent with it fails with "Unsupported value: 'minimal' is not supported with the
 * 'gpt-5.6-terra' model" — measured, not assumed.
 *
 * "Unset" is always the field being absent, never a value here and never `null`
 * on the wire: absent means the engine's own default, which is what every
 * session ran at before this existed.
 */
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Every level any provider accepts, weakest first. For a control that is not
 *  scoped to one session (the global plan-mode effort), and for validation. */
export const REASONING_EFFORTS: readonly ReasoningEffort[] = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === 'string' && (REASONING_EFFORTS as readonly string[]).includes(value);
}

/**
 * Smart turn routing (see server/src/turnRouting.ts): before a turn starts, the
 * bridge may ask TypeSafe's JEV classifier which of an allowed set of models and
 * efforts the turn should run on. `off` never calls it; `auto` applies a
 * confident pick silently; `ask` holds the turn until the user accepts or
 * declines the suggestion.
 */
export type RoutingMode = 'off' | 'auto' | 'ask';

export const ROUTING_MODES: readonly RoutingMode[] = ['off', 'auto', 'ask'];

/** Confidence below which a routing pick is ignored, when a rule sets none. */
export const DEFAULT_ROUTING_MIN_CONFIDENCE = 0.7;

/**
 * What a turn may be routed to, and the plain-language rule for choosing. Every
 * model belongs to one provider — routing never crosses providers, so it can
 * never hit `setModel`'s cross-provider refusal.
 */
export interface RoutingRule {
  /** e.g. "max effort for architecture/debugging questions or after a failed turn; low for small edits". */
  rule: string;
  /** Allowed model ids, all on one provider. */
  models: string[];
  /** Allowed efforts, a subset of the provider's own levels. */
  efforts: ReasoningEffort[];
  /** 0-1; a pick whose confidence is below this is ignored. Default 0.7. */
  minConfidence?: number;
}

/** One routing decision the bridge made (or suggested) for a turn. */
export interface RoutingPick {
  model: string;
  /** Absent = the provider's default effort (the session had none and the pick left it). */
  effort?: ReasoningEffort;
  /** Lowest confidence of the parts that changed. */
  confidence: number;
  at: number;
}

export type SessionStatus =
  | 'idle'
  | 'running'
  | 'done'
  | 'waiting-permission'
  | 'waiting-approval'
  | 'error';

/** A live SDK turn is running and can be stopped via `interrupt`. */
/** Longest session name a manual rename keeps (web input and bridge both cap at it). */
export const SESSION_NAME_MAX = 100;

export const isSessionInterruptible = (s: SessionStatus) =>
  s === 'running' || s === 'waiting-permission';

/** Statuses that mean "finished or blocked on the user" — what alerts fire on. */
export const ALERT_STATUSES: readonly SessionStatus[] = ['done', 'waiting-permission', 'waiting-approval'];

/**
 * Whether a status change is one worth alerting on. The one rule behind both the
 * in-page alert (web `maybeAlert`) and the bridge's Web Push, so a phone and a
 * desktop tab can never disagree about what counted.
 *
 * No previous status means "first sighting", not a transition: a reconnect or a
 * bridge restart must not replay alerts for sessions that settled long ago.
 *
 * Intermediate workflow steps don't alert on settle: only the last step's
 * `done`, or a step's first clean park (`waiting-approval`), reaches the user.
 */
export function isAlertTransition(prev: SessionStatus | undefined, next: SessionMeta): boolean {
  if (!prev || prev === next.status) return false;
  if (!ALERT_STATUSES.includes(next.status)) return false;
  if (next.archived) return false;
  // Work is still running, just not in the turn that settled — a "finished"
  // alert now would be a lie. The notification turn the task produces settles
  // later, with the set empty, and alerts normally.
  if (next.backgroundTasks?.length) return false;
  // A non-last workflow step's turn just settled and the engine hasn't decided
  // yet: its step is still 'running'. An advance broadcasts the next step
  // running, so "Task complete" between steps is noise; a park follows with
  // 'waiting-approval', which alerts as "Step i of n finished" on the step's
  // first park only. The last step is not guarded, so the workflow's end still
  // alerts.
  const wf = next.workflow;
  if (
    next.status === 'done' &&
    wf?.started &&
    wf.stepStatuses[wf.stepIndex] === 'running' &&
    wf.stepIndex < wf.stepStatuses.length - 1
  ) {
    return false;
  }
  // The user already replied into this parked step: every later park of it is an
  // iteration they are driving, not news. Keyed by index, so a stale value from
  // an earlier step never matches.
  if (next.status === 'waiting-approval' && wf && wf.iteratedStep === wf.stepIndex) {
    return false;
  }
  return true;
}

/**
 * The notification body for a session in an alert status, or null for any other.
 * Labels match web `waitingPermissionMeta`, capitalised; shared so a push and the
 * in-page alert it collapses with (same `tag`) read the same.
 */
export function alertBody(
  session: Pick<SessionMeta, 'status' | 'pendingPermissionTool' | 'workflow'>,
): string | null {
  switch (session.status) {
    case 'done':
      return 'Task complete';
    case 'waiting-approval': {
      const wf = session.workflow;
      return wf
        ? `Step ${wf.stepIndex + 1} of ${wf.stepStatuses.length} finished`
        : 'Step finished';
    }
    case 'waiting-permission':
      switch (session.pendingPermissionTool) {
        case 'ExitPlanMode':
          return 'Plan ready';
        case 'AskUserQuestion':
        case GEN_PROPOSE_TOOL:
          return 'Needs answer';
        default:
          return 'Needs permission';
      }
    default:
      return null;
  }
}

/** `PushSubscription.toJSON()`, narrowed to what the bridge needs to send. */
export interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/**
 * The VAPID keypair a device minted for itself (base64url, raw P-256 point and
 * scalar). The device mints it, not the bridge: one browser registration holds
 * one subscription tied to one key, so every machine the user owns has to sign
 * with the same one.
 */
export interface VapidKeyPair {
  publicKey: string;
  privateKey: string;
}

/** One subscribed device, as the bridge persists it. */
export interface PushRegistration {
  subscription: PushSubscriptionJson;
  vapid: VapidKeyPair;
}

/**
 * A guest's device, subscribed to a host's machine. Carries the reach of the
 * socket that registered it, so the bridge pushes only for sessions that guest
 * could already see, and the grants behind that reach, so revoking or changing
 * one drops the row. Kept in its own file, never mixed with owner rows.
 */
export type GuestPushRegistration = PushRegistration & {
  guest: {
    userId: string;
    grantIds: string[];
    scope: 'machine' | 'session';
    sessionIds?: string[];
  };
};

/** What the bridge pushes and `sw.js` shows. Kept minimal — no transcript text. */
export interface PushPayload {
  sessionId: string;
  title: string;
  body: string;
}

/**
 * The session is not free to take a new prompt straight through — it is either
 * interruptible or paused awaiting a workflow-step approval. Sends should be
 * staged/queued rather than injected.
 */
export const isSessionActive = (s: SessionStatus) =>
  isSessionInterruptible(s) || s === 'waiting-approval';

/**
 * Would restarting the bridge kill CLI work this session is doing: a running turn
 * or a live background task. Narrower than {@link isSessionActive} on purpose —
 * `waiting-approval` has no live turn and its park is persisted on the meta, so it
 * survives the restart; `waiting-permission` is recovered as an interrupted turn.
 */
export const blocksRestart = (meta: SessionMeta) =>
  meta.status === 'running' || !!meta.backgroundTasks?.length;

/** A goal in one of the states that drives turns on its own. */
export function goalDrivesTurns(goal: GoalState | undefined): boolean {
  return goal?.status === 'active' || goal?.status === 'evaluating';
}

/**
 * The session has a workflow that has not reached its last step's 'done'. Its
 * goals are the steps' (WorkflowEngine.setStepGoal), not the session's.
 */
export function hasUnfinishedWorkflow(meta: SessionMeta): boolean {
  const wf = meta.workflow;
  if (!wf) return false;
  const finished = !!wf.started && wf.stepStatuses.length > 0 && wf.stepStatuses.every((s) => s === 'done');
  return !finished;
}

/**
 * The agent has stopped and nothing moves until the user says something: no turn
 * running or about to run by itself, no prompt waiting, no card to answer. The
 * one rule behind when replies are suggested (bridge) and shown (web).
 */
export function waitsForUser(meta: SessionMeta): boolean {
  if (meta.status !== 'done' && meta.status !== 'idle' && meta.status !== 'waiting-approval') return false;
  if (meta.interruptedAt || meta.queued?.length || meta.steering?.length) return false;
  if (goalDrivesTurns(meta.goal)) return false;
  const wf = meta.workflow;
  if (!wf || !hasUnfinishedWorkflow(meta)) return true;
  // The step, not the session status: after Approve the session still reads
  // 'waiting-approval' while the step's output is merged.
  return (
    wf.stepStatuses[wf.stepIndex] === 'waiting-approval' &&
    !wf.stepFailure &&
    !goalDrivesTurns(wf.stepGoal) &&
    // Their report reopens the step by itself.
    !meta.backgroundTasks?.length
  );
}

/**
 * The error text of an SDK `result` message. A success result carries the assistant's
 * final text in `result`; SDKResultError carries no `result` at all — only
 * `errors: string[]` — so reading `result` alone loses the reason entirely.
 */
export function resultErrorText(msg: { result?: unknown; errors?: unknown }): string {
  if (typeof msg.result === 'string' && msg.result) return msg.result;
  if (Array.isArray(msg.errors)) {
    return msg.errors.filter((e): e is string => typeof e === 'string' && e !== '').join('\n');
  }
  return '';
}

/**
 * Whether a `result` ended a turn the user stopped. `stopped` is not an SDK field:
 * the bridge stamps it onto the raw payload before persisting, because the SDK
 * reports an interrupt as an ordinary error result and only the bridge knows the
 * user asked for it. Additive — absent on records written before this existed, and
 * on every result the bridge did not stamp.
 */
export const isStoppedResult = (r: { stopped?: unknown }): boolean => r.stopped === true;

/**
 * Whether a `result` failed in a way the bridge is transparently re-driving (a
 * rejected token, an overloaded API). Like `stopped`, `recovering` is a bridge
 * stamp rather than an SDK field, and for the same reason: only the bridge knows
 * the turn did not really end there. The row stays in the transcript as the
 * durable diagnostic record but reads neutrally — no red text, no Retry button —
 * because the turn is still in flight. Additive: absent on every result written
 * before this existed, and on every one the bridge did not stamp.
 */
export const isRecoveringResult = (r: { recovering?: unknown }): boolean => r.recovering === true;

/** How an attachment is presented to the model. */
export type AttachmentKind = 'image' | 'document' | 'text';

/** An attachment sent with a prompt (client -> server). `data` is raw base64 (no data: URI prefix). */
export interface PromptAttachment {
  name: string;
  mediaType: string;
  data: string;
  /** The asset of the library it is. A clip or a sound comes with its id alone, and no `data`: the agent opens it by that. */
  asset?: string;
  /** What the user drew on the picture. The words for the agent are in the message's text. */
  marks?: PictureMark[];
  /** A JPEG of the picture with those drawn on it, as raw base64: what the agent sees in its place. */
  marked?: string;
}

/** A persisted attachment reference, stored in the user transcript event and served over HTTP. */
export interface Attachment {
  name: string;
  mediaType: string;
  kind: AttachmentKind;
  /** Server route to fetch the stored file, e.g. /attachments/<sessionId>/<file>. */
  url: string;
  /** See {@link PromptAttachment.asset}. */
  asset?: string;
  /** See {@link PromptAttachment.marks}. */
  marks?: PictureMark[];
  /** Where the copy with those drawn on it is, as `url`. */
  marked?: string;
}

/**
 * A user @mention of a project entity (feature, file, …), carried alongside a
 * prompt as display-only metadata. The agent-facing expansion is baked into the
 * prompt text before send, so `mentions` never drives what the model sees — only
 * how the reference renders as a badge in the transcript. `kind` is an open set.
 */
export interface PromptMention {
  kind: string; // 'feature' | 'file' | future kinds
  id: string; // feature id, or repo-relative file path
  label: string; // chip text
  detail?: string; // feature purpose / secondary line
}

/**
 * A mention candidate as offered in the autocomplete popover. Extends the
 * display-only {@link PromptMention} with the agent-facing `expansion` text,
 * which the composer bakes into the prompt on send (never sent as sidecar data).
 */
export interface MentionCandidate extends PromptMention {
  expansion: string;
}

/**
 * A committed mention pinned to the `[start, end)` span of the prompt text it
 * renders as an inline pill for — the span covers the display token
 * (`@Model selector`), excluding the trailing space. The text stays
 * authoritative; ranges are a derived view the composer realigns on every edit.
 * Sorted and non-overlapping.
 */
export interface MentionRange extends MentionCandidate {
  start: number;
  end: number;
}

/**
 * Prompt text plus the mention ranges painted over it — the composer's draft
 * state. Lives here rather than in the web app because a queued prompt persists
 * one (see {@link QueuedPrompt.draft}), so it crosses the wire.
 */
export interface MentionValue {
  text: string;
  ranges: MentionRange[];
}

/** A prompt sent while the session was busy; held server-side and flushed after the current turn. */
export interface QueuedPrompt extends ViaFields {
  id: string;
  ts: number;
  text: string;
  /** Staged attachment refs; the server re-reads the files back to base64 at flush time. */
  attachments?: Attachment[];
  /** Display-only @mention badges; the expansion is already baked into `text`. */
  mentions?: PromptMention[];
  /** What the user drew on a design with it, for the chat; the words for the agent are in `text` already. */
  annotations?: Annotation[];
  /**
   * Who wrote it. Load-bearing for a guest's `promptNeedsApproval` prompt: the
   * owner releases it, but the transcript must credit the person who typed it.
   */
  actor?: Actor;
  /**
   * The composer's pre-expansion draft, so the item can be re-edited with its
   * pills intact — `text` is already expanded, and re-seeding an editor from it
   * would show the user the expansion block and append a second one on save.
   * Written only when there are mentions: without them `text` *is* the draft,
   * and `queued` rides the synced session blob.
   */
  draft?: MentionValue;
  /** Spoken in conversation mode: delivered with the voice addendum. */
  voice?: boolean;
  /** When the item was last rewritten in place. Absent = never edited. */
  editedAt?: number;
  /**
   * Who rewrote it, when that is not the author. An owner reviewing a guest's
   * pending-approval prompt may edit it, and the released prompt still runs
   * attributed to the guest — so the rewrite has to be visible, not silent.
   */
  editedBy?: Actor;
}

/** The runnable/editable fields of a step. */
export interface StepContent {
  packages?: WorkflowPackage[];
  packageTool?: PackageAction;
  name: string;
  promptTemplate: string;
  model: string;
  permissionMode: PermissionMode;
  /**
   * How hard the step's turns think. Absent = the provider's own default, which
   * is how every step ran before this existed.
   *
   * Applied on every step start, absent included — a step that leaves it unset
   * *clears* the session's effort rather than inheriting the previous step's.
   */
  reasoningEffort?: ReasoningEffort;
  /**
   * Smart-routing rule for this step's turns. Overrides the user's global rule
   * while the step runs; absent = the global rule (if routing is on) applies.
   * `reasoningEffort`/`model` above stay the baseline the step starts on.
   */
  routing?: RoutingRule;
  autoAdvance: boolean;
  /**
   * When true, the step runs in a fresh Claude CLI session instead of inheriting
   * the running conversation. It is seeded with a compact hand-off (the previous
   * step's final output via `{previous}`, or named outputs via `{outputs.<name>}`)
   * rather than the full accumulated transcript. Default false = inherit.
   */
  freshStart: boolean;
  /**
   * Optional label under which this step's final output is stored in the workflow
   * run, so any later step can pull it via `{outputs.<name>}` — not just the
   * immediately previous step. Empty/undefined = the output isn't published.
   */
  outputName?: string;
}

/**
 * A standalone, versioned, shareable step. The author's editable "head" lives in
 * the step store; every version is immutable once written, so a workflow pinned
 * to an older version keeps running that exact content even after a republish.
 */
export interface StepDef extends StepContent {
  id: string;
  ownerId: string;
  ownerName?: string;
  version: number;
  published: boolean;
  updatedAt?: number;
  /**
   * ms epoch of when this step *id* was first created — identical across every
   * version of the same step, and only ever moved earlier. The mint time of one
   * particular version is that immutable row's `updatedAt`.
   */
  createdAt?: number;
  /** Held back from running on this machine until reviewed; see {@link UntrustedMark}. */
  untrusted?: UntrustedMark;
}

/**
 * Why this machine will not run a synced workflow, step or recipe yet.
 *
 * - `unsigned` — pulled from cloud sync with no signature from any machine.
 * - `forged` — signed, but the content no longer matches the signature.
 * - `unknown-signer` — signed by a machine this one does not trust yet.
 * - `foreign` — another user's published content, not reviewed here yet.
 */
export type UntrustedReason = 'unsigned' | 'forged' | 'unknown-signer' | 'foreign';

/**
 * A synced item held back from running until the owner has seen what it runs.
 *
 * Local to one bridge: stamped there after checking a pulled item's signature
 * (or its owner), never pushed to storage, and never taken from the wire — a
 * value arriving in a pull or a client message cannot clear one. Only a
 * `trustSyncedItem` echoing `digest` does.
 */
export interface UntrustedMark {
  reason: UntrustedReason;
  /**
   * Digest of the runnable content the mark is about. A confirmation has to echo
   * it, so what becomes runnable is exactly what the user reviewed: content that
   * changes in between carries a new digest and is reviewed again.
   */
  digest: string;
  /** `unknown-signer` only: the key of the machine that signed it. */
  signer?: string;
  /**
   * `signer`'s fingerprint, computed by the bridge from the key — never stored or
   * taken from the wire — and rendered exactly as every machine renders its own
   * (see {@link SyncSigningInfo}), so the two can be compared by eye.
   */
  signerFingerprint?: string;
  /**
   * `false` when the mark records where the item came from without holding it
   * back: an `unknown-signer` item whose machine this account trusts, or — under
   * `LINES_E2EE_STRICT=0` — an unsigned or forged one, which still runs but is
   * never signed as this machine's own. Absent = held back. Recomputed by the
   * bridge on every load and pull, never taken from a client.
   */
  held?: false;
}

/** Another machine whose key this account trusts to sign its workflows, steps and recipes. */
export interface TrustedMachine {
  key: string;
  /** The fingerprint the user compared before trusting it — see {@link SyncSigningInfo}. */
  fingerprint: string;
  trustedAt: number;
}

/**
 * The machine-trust side of signed sync, for Settings → Sync. `fingerprint` is
 * this machine's own signing key, shown so the owner can compare it with the
 * fingerprint another machine of theirs asks them to trust: matching
 * fingerprints are what make a key safe to trust, nothing else. Null until this
 * machine has signed or checked anything.
 */
export interface SyncSigningInfo {
  fingerprint: string | null;
  trusted: TrustedMachine[];
}

/** A consumer's pinned reference to another author's published step version. */
export interface StepRef {
  kind: 'ref';
  stepId: string;
  ownerId: string;
  ownerName?: string;
  version: number;
}

/**
 * An inline step: private content embedded in the workflow. Optionally carries
 * its own published identity once the owner publishes it to the library — the
 * owner keeps editing this inline head; consumers get a {@link StepRef} instead.
 */
export interface InlineStep extends StepContent {
  kind?: 'inline';
  stepId?: string;
  ownerId?: string;
  ownerName?: string;
  version?: number;
  published?: boolean;
}

export type WorkflowStep = InlineStep | StepRef;

export function isStepRef(s: WorkflowStep): s is StepRef {
  return (s as StepRef).kind === 'ref';
}

/** Resolve a workflow step to its runnable content via a version lookup for refs. */
export function resolveStepContent(
  step: WorkflowStep,
  lookup: (ownerId: string, stepId: string, version: number) => StepContent | undefined,
): StepContent | undefined {
  return isStepRef(step) ? lookup(step.ownerId, step.stepId, step.version) : step;
}

export interface WorkflowDef {
  packages?: WorkflowPackage[];
  id: string;
  name: string;
  steps: WorkflowStep[];
  /** ms epoch of the last save — last-write-wins key for cross-instance sync. */
  updatedAt?: number;
  /** ms epoch of the first save. Never restamped, and only ever moved earlier. */
  createdAt?: number;
  /** Owner opted in to sharing this workflow with every other user on the instance. */
  published?: boolean;
  /** Clerk userId of the owner — authoritative, stamped server-side on save. */
  ownerId?: string;
  /** Display label for the owner (name→email), cosmetic, supplied by the client. */
  ownerName?: string;
  /** Held back from running on this machine until reviewed; see {@link UntrustedMark}. */
  untrusted?: UntrustedMark;
  /**
   * Public R2 URLs uploaded through the recipe image pipeline; the first is the
   * cover shown on the new-session picker. At most {@link WORKFLOW_IMAGE_MAX_COUNT}.
   */
  images?: string[];
}

// ---------------------------------------------------------------------------
// Recipes — publishable, versioned prompt documents
// ---------------------------------------------------------------------------

/** A saved bundle's member. No `version` — bundles compose identities, not snapshots. */
export interface RecipeRef {
  ownerId: string;
  recipeId: string;
}

/** The editable/publishable fields of a recipe (leaf prompt or bundle of recipes). */
export interface RecipeContent {
  title: string;
  /** One-paragraph pitch shown in the browse list. */
  description: string;
  /** Normalized, deduped, <= RECIPE_TAG_MAX; order carries no meaning, may be empty. */
  tags: string[];
  /** Public R2 URLs, in display order. */
  images: string[];
  /** Leaf recipe: the prompt injected verbatim. Empty on a bundle. */
  prompt: string;
  /** Bundle: ordered members, 2..RECIPE_BUNDLE_MAX. Absent/empty on a leaf. */
  members?: RecipeRef[];
}

/**
 * Exactly one of `prompt` / `members` is populated — enforced in
 * `RecipeEngine.saveRecipe`, which is the only write path that can be trusted.
 */
export function isBundle(r: Pick<RecipeContent, 'members'>): boolean {
  return (r.members?.length ?? 0) > 0;
}

/**
 * A published recipe head or one of its immutable versions. Carries no
 * `model`/`permissionMode` — a recipe is a prompt, not a step; the spawned
 * session uses the runner's own defaults. The run counter deliberately lives
 * outside this shape (see `recipeStats`) so an author's stale push can't
 * clobber it.
 */
export interface RecipeDef extends RecipeContent {
  id: string;
  ownerId: string;
  ownerName?: string;
  version: number;
  published: boolean;
  updatedAt?: number;
  /** Own recipes only — held back until reviewed; see {@link UntrustedMark}. */
  untrusted?: UntrustedMark;
}

export const RECIPE_IMAGE_MAX_COUNT = 4;
/** Decoded bytes, checked bridge- and storage-side. */
export const RECIPE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const RECIPE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
/** A workflow carries one cover screenshot; same size and type limits as a recipe's. */
export const WORKFLOW_IMAGE_MAX_COUNT = 1;
export const RECIPE_TAG_MAX = 6;
export const RECIPE_TAG_MAX_LEN = 24;
/** Recipes combinable into one run — also the post-expansion ceiling on a bundle. */
export const RECIPE_BUNDLE_MAX = 8;
/**
 * The only modes a run containing someone else's recipe may use: plan (nothing
 * is written at all) or Assist (`auto`). Never `bypassPermissions`, whatever the
 * runner's own default is. Note that in Assist a stranger's prompt can run tools
 * the guard — or the user's synced auto-allowlist — clears without asking; only
 * risky ones are still asked about.
 */
export const FOREIGN_RECIPE_MODES: readonly PermissionMode[] = ['plan', 'auto'];

/**
 * Canonical tag form: lowercase, trimmed, inner whitespace to '-', anything
 * outside [a-z0-9-_.] stripped, repeated '-' collapsed, truncated.
 *
 * Shared (not server-only) so the editor can preview the exact string the engine
 * will store — otherwise a tag silently changes shape on save. The server still
 * re-normalizes every save: this is a convenience, never the enforcement point.
 */
export function normalizeRecipeTag(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9\-_.]/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, RECIPE_TAG_MAX_LEN)
    // After the truncation, not before: a cut that lands on a '-' would otherwise
    // store a tag that re-normalizes to a different string, and every later save
    // of that same tag would look like a content change and bump a version.
    .replace(/^-+|-+$/g, '');
}

export type WorkflowStepStatus = 'pending' | 'running' | 'waiting-approval' | 'done';

/**
 * A per-run model/effort choice for one step, layered over the step's own
 * `model`/`reasoningEffort` without touching the stored (pinned) step. An absent
 * field means "use the step's value"; `reasoningEffort: null` means Auto — the
 * provider default — even when the step itself sets an effort. Claude models only.
 */
export interface WorkflowStepOverride {
  model?: string;
  reasoningEffort?: ReasoningEffort | null;
  /** A goal planned for this step: seeded as `WorkflowState.stepGoal` when the step starts. */
  goal?: StepGoalSpec;
}

export interface WorkflowState {
  packageRun?: PackageRun;
  workflowId: string;
  /**
   * The current step's goal, if it has one: the step iterates (source `'goal'`)
   * until a judge says the condition is met, then advances or parks per `onMet`.
   * Only ever about step `stepIndex`; dropped whenever the step changes.
   */
  stepGoal?: StepGoal;
  stepIndex: number;
  stepStatuses: WorkflowStepStatus[];
  /** The user's task description, captured from the first prompt; substituted into step templates as {task}. */
  task?: string;
  /** The coordinator wrote that task, not the user (see {@link ViaFields}). */
  taskVia?: ViaFields;
  started: boolean;
  /** Advance to the next step once the current turn ends. Two origins: `true` from
   *  a plan approved mid-step, 'interrupted' from a force-advance ("mark as
   *  completed") of a still-running step. A plain Stop never sets it. */
  advanceOnComplete?: boolean | 'interrupted';
  /** The step index `advanceOnComplete` was flagged for. A settle for any other
   *  index ignores the flag, so an abandoned turn's late result can never advance
   *  (or park) a later step. Absent on metas persisted by an older build. */
  advanceOnCompleteStep?: number;
  /** An advance is in flight on this bridge: the finished step is 'done' and its
   *  output is being consolidated, but the next step hasn't started. Drives the
   *  Approve button's loader. In-flight only — never trusted across a bridge
   *  restart or an instance hand-off. */
  advancing?: boolean;
  /** Snapshot of the workflow the session follows; wins over `workflowId` when
   *  resolving the definition. Set on every attach: a library workflow's frozen
   *  copy taken at attach time (pinned steps stay refs — their versions are
   *  immutable), or a guest's own workflow with every step inline. Absent only on
   *  sessions attached before snapshots, which still resolve the live row. */
  def?: WorkflowDef;
  /** Current step's configured permission mode, snapshotted at step start.
   *  Distinguishes a workflow-mandated 'plan' from a manual mid-step override. */
  stepPermissionMode?: PermissionMode;
  /** Named step outputs captured as each step completes, keyed by its `outputName`.
   *  Referenced from later step templates via `{outputs.<name>}`. */
  outputs?: Record<string, string>;
  /** Per-step accumulated cost in USD, indexed by step position. Summed across
   *  every turn a step runs (retries included); shown in the stepper. */
  stepCostsUsd?: number[];
  /** Per-step accumulated tokens (input + output + cache), indexed by step
   *  position. Summed across every turn a step runs (retries included). */
  stepTokens?: number[];
  /** Model id the step's last turn ran on, indexed by step position. Read only to
   *  decide whether that step's cost is a provider-reported figure or an estimate
   *  — a provider-crossing workflow stays in one SessionMeta, so the session's
   *  current model cannot answer it per step. A model id rather than a boolean:
   *  it survives a price-table change and reads as a label. Absent on metas
   *  written by an older build, which fall back to the session-level derivation. */
  stepModels?: string[];
  /** Per-step accumulated active-turn duration in ms, indexed by step position.
   *  Summed across every turn a step runs (retries included); excludes idle wait. */
  stepDurationsMs?: number[];
  /** Consolidated final output of the last-completed step; consumed as {previous}
   *  by the next fresh-start step. Falls back to lastAssistantText when absent. */
  lastStepOutput?: string;
  /**
   * A manual provider switch (see SessionManager.switchProvider) moved this
   * session's conversation to the other provider mid-run.
   *
   * Run-level and one-shot: the next step entry that would cross back starts
   * fresh instead of parking as a pre-run failure. Without it that step reads as
   * "changes provider while inheriting the previous step's conversation" — the
   * contradiction runStep refuses — and the run wedges on an error the user
   * cannot clear without editing the workflow. Cleared by the next step entry,
   * whether it crossed or not.
   */
  providerSwitched?: true;
  /** Set when the current step parked because it *failed* rather than finishing, so
   *  a one-click Retry knows what to re-run. 'turn' = its turn failed, so Retry
   *  re-sends that prompt as a follow-up; 'pre-run' = the step never got a prompt
   *  (unresolved ref, missing `{outputs.*}`), so Retry re-renders it from scratch.
   *  Cleared the moment the step runs again or the workflow moves on. */
  stepFailure?: 'pre-run' | 'turn';
  /** Index of the step the user has already replied into after a clean park;
   *  later parks of that step are iterations and do not alert. Self-invalidating:
   *  once `stepIndex` moves on it no longer matches. Not set by a Retry of a
   *  failed turn, nor by a background-task reopen. */
  iteratedStep?: number;
  /** The user has looked at the step parked now (`ackSession`), so it is no longer
   *  news. Cleared when a park starts, not when the same one is put back. */
  parkSeen?: true;
  /** Per-run model/effort overrides, indexed by step position (`null` = none).
   *  Chosen at launch or edited mid-run for still-pending steps; applied by
   *  runStep over the step's own values. Never written back to the stored step. */
  stepOverrides?: (WorkflowStepOverride | null)[];
}

/**
 * Prompt composition of the most recent API call in the last turn — context
 * occupancy, NOT cumulative spend. Sourced from the final `assistant` message,
 * whose usage describes a single API call; a result's usage is turn-cumulative.
 */
export interface ContextUsage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  outputTokens: number;
  /** SDK-reported prompt total when it disagrees with the component sum. */
  reportedTotal?: number;
  /** Model that produced this reading; the window limit is keyed off it. */
  model: string;
  /**
   * Window the provider itself reported for this reading.
   *
   * Preferred over the static `ModelOption.contextWindow` when present, because
   * it came from the engine that produced the number rather than from a table we
   * maintain. Codex reports one per thread; Claude does not, and falls back to
   * the table as it always did.
   */
  maxTokens?: number;
  at: number;
}

/**
 * One row of the CLI's `/context` breakdown. Deferred rows (tools behind tool
 * search) are EXCLUDED from `totalTokens` and from free space — never fold them
 * into a derived total, or the ring double-counts.
 */
export interface ContextCategory {
  name: string;
  tokens: number;
  deferred?: boolean;
}

/**
 * Small PERSISTED projection of the SDK's context breakdown, stored on
 * SessionMeta so the chip renders on load and after a restart with no live
 * query. Keep it under ~1 KB: every upsert writes it to disk and pushes it
 * through the storage sync.
 */
export interface ContextSummary {
  at: number;
  model: string;
  /** SDK totalTokens — non-deferred categories only. */
  totalTokens: number;
  /** The window the CLI budgets against; the ring's denominator. */
  maxTokens: number;
  /** Model window before the CLI's reserves, when it differs from maxTokens. */
  rawMaxTokens?: number;
  percentage: number;
  /** Non-zero rows with 'Free space' dropped (it is derived), capped. */
  categories: ContextCategory[];
  autoCompactThreshold?: number;
  isAutoCompactEnabled?: boolean;
}

/** EPHEMERAL full breakdown — fetched on demand, never persisted or synced. */
export interface ContextBreakdown extends ContextSummary {
  /** MCP tools regrouped by server, so the UI expands server -> tools. */
  mcpServers: {
    serverName: string;
    tokens: number;
    toolCount: number;
    tools: { name: string; tokens: number; loaded?: boolean }[];
  }[];
  memoryFiles: { path: string; type: string; tokens: number }[];
  agents: { agentType: string; source: string; tokens: number }[];
  systemTools: { name: string; tokens: number }[];
  systemPromptSections: { name: string; tokens: number }[];
  /** Built-in tools deferred behind tool search. */
  deferredTools: { name: string; tokens: number; loaded?: boolean }[];
  skills?: { total: number; included: number; tokens: number; items: { name: string; source: string; tokens: number }[] };
  slashCommands?: { total: number; included: number; tokens: number };
  messages?: {
    toolCalls: number;
    toolResults: number;
    attachments: number;
    assistant: number;
    user: number;
    other: number;
  };
}

/**
 * A compaction of the CLI conversation — the model summarizes the transcript so
 * far and the summary replaces it. Either the user asked for it ('manual', via
 * the Compact now button) or the CLI's own auto-compaction fired ('auto').
 *
 * `postTokens` is optional: the SDK's compact_metadata may omit it, in which case
 * the next turn's reading is the only post-compaction number we get.
 */
export interface ContextCompactRecord {
  at: number;
  trigger: 'manual' | 'auto';
  preTokens?: number;
  postTokens?: number;
  /** false = the SDK reported the compaction failed (see contextCompactBlock's
   *  `unsupported`), which disables the manual button for this CLI conversation. */
  ok: boolean;
  /** SDK-reported failure text (compact_error), capped. Only set when ok:false. */
  error?: string;
}

/** Transcript-event payload for a compaction (kind: 'context-compact'). */
export interface ContextCompactData {
  /** 'requested' opens a span, 'done' closes it. An auto-compaction only emits 'done'. */
  phase: 'requested' | 'done';
  trigger?: 'manual' | 'auto';
  preTokens?: number;
  postTokens?: number;
  ok?: boolean;
  error?: string;
}

/**
 * Transcript-event payload for a deliberate provider switch (kind:
 * 'provider-switch') — the conversation above this marker was dropped and the
 * model below it was seeded with a summary of it instead.
 *
 * `summarized` is false when the summary query produced nothing and the seed
 * fell back to the last assistant text (or to a bare note). The marker is
 * written either way: it is the only durable record that the transcript above
 * the line is invisible to the model below it.
 */
export interface ProviderSwitchData {
  fromVersion?: string;
  toVersion?: string;
  /** Model the session ran on, and the one it moved to. */
  from: string;
  to: string;
  summarized: boolean;
  /**
   * The resume pointer the switch abandoned — a `claudeSessionId` or a
   * `codexThreadId`, whichever `from`'s provider uses.
   *
   * Recorded because it is the only thing that cannot be recovered later: the
   * switch clears both pointers from `SessionMeta`, and without this the
   * conversation that was live before it becomes unnameable the moment the
   * switch happens. A rewind to a turn above this marker restores it (see
   * SessionManager.rewindSession).
   *
   * Lives here on the transcript rather than on `SessionMeta` deliberately: it
   * names a file in *this* machine's CLI store, and `SessionMeta` is synced
   * last-write-wins between machines. Absent on markers written before this
   * field existed, and on a switch from a session that had never run.
   */
  fromSessionId?: string;
  /** The new model had worked here before and went on in that conversation. */
  resumed?: boolean;
}

/** Chat-turn spend for one model id. Internal helper queries are not counted. */
export interface ModelSpend {
  costUsd: number;
  tokens: number;
  turns: number;
}

/** Per-model spend rows, keyed by resolved model id. See `./usageByModel.ts`. */
export type ModelSpendMap = Record<string, ModelSpend>;

/**
 * Day-resolution spend ledger, one file per user on the bridge that wrote it.
 *
 * Deliberately NOT a field on `SessionMeta`: that blob is synced last-write-wins
 * under a hard push cap, and a growing per-day record is exactly the per-turn
 * data it is documented as having to stay free of. The consequence is that this
 * is machine-local while the all-time rollup (derived from synced sessions) is
 * not, so a period total can read lower than the all-time one — which is why the
 * UI defaults to All time and labels the periods as this machine's.
 *
 * `days` is keyed `YYYY-MM-DD` in `tz`, the bridge's timezone at write time.
 * Keys are frozen once written: a laptop that moves timezone gets a noted
 * mismatch, never a re-bucketing.
 */
export interface SpendHistoryBlob {
  v: 1;
  /** IANA zone the day keys were stamped in, e.g. `Europe/Vilnius`. */
  tz: string;
  days: Record<string, ModelSpendMap>;
}

/**
 * Which named failure a red banner is describing, so the UI can offer more than a
 * bare Retry. `'auth'` is the app being signed out; the rest are the API refusing
 * the turn itself (see `server/src/turnFailure.ts`). Additive — a client that only
 * understands `'auth'` still behaves correctly for the others.
 */
export type SessionErrorKind =
  | 'auth'
  | 'filtered'
  | 'context'
  | 'invalid'
  | 'overloaded'
  /** The account has no usage left to spend (OpenAI's `insufficient_quota`, and
   *  the equivalent wherever else it appears). Distinct from `'overloaded'`
   *  because waiting does not fix it. */
  | 'quota';

/**
 * One live background task (a backgrounded subagent or Bash command), taken from
 * the SDK's `background_tasks_changed` level payload. The payload names every
 * live task, so this is a record rather than a bare count — the two can't drift.
 */
export interface BackgroundTaskInfo {
  /** SDK `task_id`. */
  id: string;
  /** SDK `task_type` (e.g. 'subagent', 'bash'). */
  type: string;
  description: string;
}

export interface SessionMeta {
  id: string;
  name: string;
  cwd: string;
  /**
   * Set by a dev bridge on sessions the installed app runs: shown, never driven
   * from here — continuing one means forking it (`forkLockedSession`) into a
   * session this bridge owns. Added on the way to the browser only, never stored
   * or synced.
   */
  readOnly?: boolean;
  model: string;
  /** Deliberately pinned historical ID. Absent for defaults and legacy saves. */
  modelVersion?: string;
  /**
   * How hard this session's ordinary turns think. Absent = Auto (see
   * `autoEffort`). Plan-mode turns read the global `planReasoningEffort` first — see
   * `resolveReasoningEffort`.
   *
   * A change takes effect on the *next* turn, never the running one: codex binds
   * it at `turn/start`, and the Claude path drops the idle query so the next push
   * rebuilds it with the new value.
   */
  reasoningEffort?: ReasoningEffort;
  /** What Auto last came to on a Claude model, as the CLI reported it. */
  autoEffort?: { model: string; level: ReasoningEffort };
  /**
   * Ask-mode routing: the pick waiting on the user while the turn is held in
   * bridge memory. Cleared when answered, interrupted, or at bridge boot.
   */
  routingSuggestion?: RoutingPick;
  /** The last routing change actually applied, for the composer's badge. */
  lastRouting?: RoutingPick;
  /** Set by a manual model/effort change; routing skips this session until
   *  resumed from the composer or the next workflow step starts. */
  routingPaused?: boolean;
  permissionMode: PermissionMode;
  /**
   * Design mode, a sub-mode of Plan: the user is designing in Kubi before any
   * plan is written. Meaningful only while `permissionMode === 'plan'`, Kubi
   * design is enabled and the session is not Codex. The SDK runs in `default`
   * meanwhile (so the CLI's plan-mode reminder does not force a question or plan
   * card each turn); Lines' own hook keeps app files read-only.
   */
  planDesign?: boolean;
  /**
   * "Allow all" from a plan-mode permission card: calls the bridge finds covered
   * (`coveredByAllowAll`) run without a card, for one workflow step or the whole
   * session. In force only in plan mode (see {@link planAllowAllActive}); a
   * session grant stays through other modes and works again back in plan. This
   * machine's own record: neither sent to storage nor taken from a synced row.
   */
  planAllowAll?: PlanAllowAll;
  /**
   * The most an approved plan may resume this session in. Legacy: older foreign
   * recipe runs set it to `default` when {@link FOREIGN_RECIPE_MODES} excluded
   * `auto`; new runs no longer write it, since plan approval resumes in `auto`,
   * which is now allowed. Still honoured for sessions that carry it. Written only
   * by the bridge that started the run and never taken from a synced row.
   */
  permissionCeiling?: 'default';
  status: SessionStatus;
  createdAt: number;
  /** True until the name is either auto-generated from the first prompt or renamed by the user. */
  nameAuto?: boolean;
  claudeSessionId?: string;
  /**
   * Codex thread id, the OpenAI-provider mirror of `claudeSessionId`: `codex exec
   * resume <id>` is what carries the conversation from one turn to the next.
   *
   * Deliberately a second field rather than a renamed shared one — the two name
   * conversations in different stores that cannot be exchanged, and the code that
   * reads `claudeSessionId` (compaction, rewind, fork) is Claude-only by design.
   *
   * There is no `provider` field beside it: provider is derived from `model`.
   */
  codexThreadId?: string;
  antigravitySessionId?: string;
  /** Which of Lines' rules that conversation was last told, as a hash: the CLI takes changed ones from a message only. */
  antigravityRules?: string;
  /**
   * Who sent the prompt driving the current turn. One field on the already-synced
   * blob, changing once per turn — enough for the sidebar to say "your colleague
   * is running this" without a second channel.
   */
  turnActor?: Actor;
  workflow?: WorkflowState;
  /** The session goal driving auto-continued turns, if one is set (see GoalEngine).
   *  Local-wins on sync: a remote row never creates or alters it. */
  goal?: GoalState;
  lastCostUsd?: number;
  totalCostUsd?: number;
  /** `totalCostUsd` split by the model each turn ran on. Additive and never
   *  backfilled — a session shows nothing here until its next turn settles. */
  costByModel?: ModelSpendMap;
  /** Tokens spent by the most recent turn (input + output + cache), matching
   *  the `totalTokens` composition. */
  lastTokens?: number;
  /** Cumulative tokens spent across the session (input + output + cache). */
  totalTokens?: number;
  /** Context occupancy after the most recent turn; distinct from the cumulative
   *  spend above. See ContextUsage. Fallback for when the SDK breakdown below
   *  is unavailable. */
  contextUsage?: ContextUsage;
  /** `/context` breakdown summary from the last successful control request —
   *  the authoritative occupancy reading. See preferContextSummary. */
  contextSummary?: ContextSummary;
  /** Last compaction of this session's CLI conversation, whoever triggered it.
   *  Self-corrects the occupancy reading (see effectiveContextTokens) and, when
   *  `ok: false`, records that compaction isn't available here. */
  contextCompact?: ContextCompactRecord;
  /** ms epoch the CLI conversation was discarded (fresh-start workflow step).
   *  Any reading older than this describes a conversation that no longer exists,
   *  so the UI marks it stale until the next turn reports. */
  contextResetAt?: number;
  /** Active-turn duration of the most recent turn in ms (SDK result duration_ms). */
  lastDurationMs?: number;
  /** Cumulative active-turn duration across the session in ms; excludes idle wait. */
  totalDurationMs?: number;
  errorMessage?: string;
  /** Set alongside `errorMessage` when the failure has a named next action — a
   *  sign-in (`'auth'`, which drives the Sign in button and is never set in
   *  ambient-token mode, where there is no login flow to offer), or one of the
   *  API-side refusals the banner spells out. Unset when the failure is unclassified
   *  and the raw text stands. Same lifetime as `errorMessage` (setStatus clears both). */
  errorKind?: SessionErrorKind;
  /** Why the running turn is being re-sent without the user, while that is going
   *  on: the Claude login is being renewed, the API is overloaded, or the token
   *  endpoint cannot be reached. Cleared once the new attempt reports. Live-only:
   *  a recovery does not survive a bridge restart. */
  recovering?: 'auth' | 'overloaded' | 'offline';
  /** Tool that triggered the current `waiting-permission` pause (e.g. `AskUserQuestion`,
   *  `ExitPlanMode`), so the UI can vary the badge label/color. Cleared on any other status. */
  pendingPermissionTool?: string;
  /** Archived sessions move to a separate section and are hidden from the active list. */
  archived?: boolean;
  archivedAt?: number;
  /** User-made sidebar group (`SessionGroup.id`) the session is parked in. An id
   *  naming no group of its project reads as ungrouped, so deleting a group needs
   *  no per-session cleanup. Kept through archive/unarchive. */
  groupId?: string;
  /** Marked done by the user; shows a special indicator and is archived. */
  completed?: boolean;
  /**
   * Who initiated the turn currently in flight — drives workflow advancement.
   * Persisted so a bridge restart mid-turn doesn't misattribute the result.
   */
  turnSource?: TurnSource;
  /** ms epoch when the in-flight turn started; cleared when the turn settles. */
  turnStartedAt?: number;
  /** ms epoch of the last upsert — last-write-wins key for cross-instance sync. */
  updatedAt?: number;
  /**
   * ms epoch of the last thing that happened in the session: a turn started, asked,
   * was answered, settled, failed or was stopped. Never moved by looking at it or
   * by changing its name, group or settings. Always rises, whatever the clock does.
   */
  activeAt?: number;
  /** The `activeAt` the user has put aside (`markSeen`): the inbox leaves the session alone until it moves on. */
  seenAt?: number;
  /** The user has taken the session out of their inbox (`setInboxHidden`): not listed and not counted, whatever happens in it. */
  inboxHidden?: true;
  /** Prompts sent while busy, held for FIFO auto-send after each turn completes. */
  queued?: QueuedPrompt[];
  /** Interrupt/error/crash suspended auto-flush; the next user send resumes it. */
  queuePaused?: boolean;
  /**
   * Messages steered into the running turn that the engine has not picked up
   * yet. Each lands in the transcript only when the engine acks it (Claude's
   * replay echo, codex's `userMessage` item), so it shows where the agent read
   * it rather than where it was sent. Live-only, like `backgroundTasks`: on a
   * restart any leftovers move to the queue, paused.
   */
  steering?: PendingSteer[];
  /** ms epoch when a crash/restart killed an in-flight turn; cleared by the next prompt. */
  interruptedAt?: number;
  /**
   * Background tasks (subagents, Bash) still running inside this session's CLI
   * process after its turn settled. Live-only: per-process, never restored from
   * disk — a bridge restart starts empty and repopulates from the worker's
   * `hello` (see LiveSessionInfo.backgroundTasks) or the next membership change.
   *
   * Deliberately not folded into `status`: the turn lifecycle (queue flush,
   * workflow advance, turn-complete accounting) all keys off the turn settling,
   * and this describes work outside it.
   */
  backgroundTasks?: BackgroundTaskInfo[];
  /**
   * The Kubi document this session's design pane opens. Set by the pane once Kubi
   * reports the document loaded (or the user links one); validated on every set
   * and every adopt (see sanitizeDesignLink). Never a URL: the Kubi origin is the
   * client's own config.
   */
  design?: SessionDesignLink;
  /**
   * Layers of that document the agent drew or changed that the user has not had on
   * screen yet, oldest first, at most {@link UNSEEN_DESIGNS_MAX}; absent when none.
   * Kubi says what was seen (`designsSeen`). This machine's own list: a synced row
   * never changes it, and guests are not sent it (their view does not clear it).
   */
  unseenDesigns?: string[];
  /**
   * `'lines'`: the one coordinator session of this machine (server/src/linesSession.ts),
   * talked to from the panel the logo opens. Never synced, never shown to a guest,
   * and left out of the ordinary session lists.
   */
  role?: 'lines';
  /** The coordinator's own state, only on the session with that role. */
  lines?: LinesState;
}

/** Sessions the coordinator waits for. It is woken once every one of them is at rest. */
export interface LinesWatch {
  id: string;
  sessionIds: string[];
  /** What it told itself to do then. */
  note: string;
  /** Set up in a turn the user asked for: it may message these sessions when woken. */
  asked: boolean;
  at: number;
}

export interface LinesState {
  watches: LinesWatch[];
  /** How often it has woken itself since the user last wrote to it. */
  wakes: number;
  /** It has said that it reached {@link LINES_WAKES_MAX}. */
  paused?: boolean;
}

/** How often the coordinator wakes itself before it waits for the user. */
export const LINES_WAKES_MAX = 10;

export const isLinesSession = (s: Pick<SessionMeta, 'role'> | undefined | null): boolean => s?.role === 'lines';

/**
 * Who put a message into a session that is not its user: the coordinator, in its
 * own words (`lines`) or passing on the user's (`relay`). Either way an agent wrote
 * it, so nothing that decides on the user's behalf may read it as theirs.
 */
export type MessageVia = 'lines' | 'relay';

/** On everything a message travels as: events, queued items, steers. */
export interface ViaFields {
  via?: MessageVia;
  /**
   * What the user last wrote to the coordinator, when they asked for the turn that
   * sent this: the only part the permission judge may trust. Set by the bridge.
   */
  viaAsk?: string;
}

/** Who a message came through, to carry along to wherever it goes next. */
export function viaOf(from: ViaFields | undefined): ViaFields {
  if (!from?.via) return {};
  return { via: from.via, ...(from.viaAsk ? { viaAsk: from.viaAsk } : {}) };
}

/**
 * A `'lines'` transcript event.
 * - `note`: a word from the coordinator that starts no turn; the agent reads it with its next prompt
 * - `fresh`: the coordinator starts over here and no longer remembers what is above
 * - `request`: another session's open card, shown in the coordinator's conversation
 * - `paused`: it woke itself {@link LINES_WAKES_MAX} times and waits for the user
 */
export type LinesEventData =
  | ({ type: 'note'; text: string } & ViaFields)
  | { type: 'fresh' }
  | { type: 'request'; sessionId: string; requestId: string }
  | { type: 'paused' };

/** What the coordinator's user has on screen, sent with a prompt to it. */
export interface OnScreen {
  sessionId?: string;
  /** The open project's path. */
  project?: string;
}

/** Which vendor's agent runs a model. Absent on a `ModelOption` means 'anthropic'. */
export type ModelProvider = 'anthropic' | 'openai' | 'antigravity';

/** Vendor list price in USD per 1,000,000 tokens. `cachedInput` is the rate a
 *  cache *read* bills at; a cache write has no separate rate here and bills at
 *  `input`. */
export interface ModelPrice {
  input: number;
  cachedInput: number;
  output: number;
}

export interface ModelOption {
  /** Only versions advertised by this machine, newest first. */
  versions?: ModelVersion[];
  id: string;
  label: string;
  /** One-line summary shown under the label in model dropdowns. */
  description?: string;
  /** Max context window in tokens; omitted when unknown (chip hides its ring).
   *  Never set for an OpenAI model: the occupancy reading comes from
   *  per-assistant-message usage, which codex does not report, so a denominator
   *  here would show a ring that could never fill. */
  contextWindow?: number;
  /**
   * List price in USD per 1M tokens — a static per-model constant, exactly like
   * `contextWindow`, read through `priceFor`.
   *
   * Only ever used to *estimate* the cost of a turn whose provider reports none
   * (see `shared/estimateSpend.ts`). A provider that reports real money is always
   * billed from what it reported; this number never overrides it.
   *
   * Rates as published on 2026-09-22 (Haiku re-checked 2026-10-07). A stale context window shows a slightly
   * wrong ring; a stale price shows wrong money — re-check these against each
   * vendor's pricing page when this date ages, and keep the `~` marker on every
   * figure derived from them.
   */
  price?: ModelPrice;
  /**
   * Optional, and absent means `'anthropic'` — the same convention `resolvedBy`
   * uses. Keeping it optional is what makes every existing entry, every stored
   * step model and every older client's copy of this list mean exactly what it
   * meant before.
   */
  provider?: ModelProvider;
  /** What Auto effort comes to on this model. Absent = medium. Read through `autoEffort`. */
  autoEffort?: ReasoningEffort;
}

/** A single entry in a session transcript, persisted as JSONL and streamed live. */
export interface TranscriptEvent {
  /** Monotonic per-session sequence number. */
  seq: number;
  ts: number;
  /**
   * kind:
   * - 'user'      : user prompt text
   * - 'interject' : a queued prompt released into the *running* turn ("Send now").
   *                 Deliberately its own kind and not a flag on 'user': every turn
   *                 scan treats a 'user' event as "a turn starts here", and an
   *                 interjection starts nothing.
   * - 'sdk'       : raw SDK message (assistant / system / result / stream_event ...),
   *                 carrying two bridge-added fields: `stopped` on a result the user
   *                 stopped (see isStoppedResult), and `recovering` on a failed
   *                 result whose turn is being re-driven transparently (see
   *                 isRecoveringResult). Nothing else here is ours.
   * - 'file-snapshot': pre-edit file content captured for a tool_use (for diffs)
   * - 'permission': permission request / resolution
   * - 'workflow'  : workflow step transition marker
   * - 'turn-summary': legacy tool activity summary, ignored on replay
   * - 'context-compact': context compaction requested / finished
   * - 'provider-switch': the conversation was dropped to move the session to the
   *                 other provider, and the new one seeded with a summary
   * - 'goal'      : session goal transition marker (see GoalMarkerData)
   * - 'plan-chat' : a side question about a pending plan card, or its answer
   *                 (see PlanChatEventData). Its own kind and never 'user', for
   *                 the reason 'interject' is: a 'user' event opens a turn, and a
   *                 side question runs on a fork, outside every turn.
   * - 'plan-approved': a plan approved after a message had already answered its
   *                 card (see PlanApprovedData)
   * - 'parallel-overlap': another running session edited the same files (see
   *                 ParallelOverlapData)
   * - 'reply-suggestions': short replies the user can tap instead of typing, for
   *                 the turn that just settled (see ReplySuggestionsData)
   * - 'gen'       : a Gen AI run started, or ended (see GenEventData). Its own kind
   *                 and never 'user': a run opens no turn.
   * - 'lines'     : the coordinator's own rows (see LinesEventData)
   */
  kind:
    | 'user'
    | 'interject'
    | 'sdk'
    | 'file-snapshot'
    | 'permission'
    | 'workflow'
    | 'turn-summary'
    | 'context-compact'
    | 'provider-switch'
    | 'goal'
    | 'plan-chat'
    | 'plan-approved'
    | 'parallel-overlap'
    | 'reply-suggestions'
    | 'gen'
    | 'lines';
  data: unknown;
}

/**
 * Two running sessions have uncommitted edits in the same files. Written to both
 * transcripts, each naming the other. Carries no session name: a guest invited to
 * one session may not see the other, and the browser fills the name in for those
 * who can.
 */
export interface ParallelOverlapData {
  siblingId: string;
  /** Absolute paths both sessions edited. */
  files: string[];
}

/**
 * Replies offered under the agent's last message. They belong to the turn whose
 * `result` event is `resultSeq` and mean nothing once anything newer was said.
 */
export interface ReplySuggestionsData {
  resultSeq: number;
  /** Sent exactly as written when tapped. One to three. */
  replies: string[];
  /** What they answer, in one sentence: only when the message's short version does not say it. */
  about?: string;
}

/** Another session of the same user working in the same git work tree. */
export interface ParallelSession {
  id: string;
  name: string;
  status: SessionStatus;
  /** In-app link, for citing the session as `[name](link)`. */
  link: string;
  /** Mid-turn, or parked in a workflow. */
  live: boolean;
  updatedAt?: number;
  /** Uncommitted files this session edited, absolute paths. */
  files: string[];
}

/**
 * One entry of a plan side-chat: a question asked about a pending ExitPlanMode
 * card, or the forked agent's answer (or failure) to it. Rendered on the
 * permission item it names, never as a row of its own.
 */
export interface PlanChatEventData {
  /** The ExitPlanMode permission request the chat belongs to. */
  requestId: string;
  /** Pairs a question with its answer. Client-generated. */
  askId: string;
  /**
   * 'partial' is live-only: the answer so far while it streams, broadcast but
   * never persisted, and superseded by the next partial or the final answer.
   */
  role: 'question' | 'answer' | 'error' | 'partial';
  /** For a 'partial', the whole text so far — never a delta, so any one can be dropped. */
  text: string;
  /** Partial only: the tool the fork is using right now, e.g. "Read". */
  activity?: string;
  /** Question only: the plan passage the user highlighted. */
  quote?: string;
  /** Question only: who asked. */
  actor?: Actor;
  /** Answer only: the forked CLI session that answered, reused by later asks. */
  forkSessionId?: string;
  /** Answer only: what the side turn cost. Not folded into session spend. */
  costUsd?: number;
  /**
   * Answer only: the side chat changed the plan file while answering (its text
   * differs from before the question). The card re-reads the file, and the live
   * turn is told to re-read it when the card is resolved.
   */
  planEdited?: boolean;
  /** Answer only, with `planEdited`: the plan file that was changed. */
  planPath?: string;
  at: number;
}

/**
 * A plan approved once its request was no longer waiting: the user had answered it
 * with a message ("keep planning") and approved the plan afterwards. An event of its
 * own, not a second resolution: the request already has one, and lookups rely on that.
 */
export interface PlanApprovedData {
  /** The ExitPlanMode permission request the plan was proposed with. */
  requestId: string;
  /** Who approved it. Absent for the owner. */
  actor?: Actor;
}

/**
 * A queued prompt delivered into the turn that was already running, rather than
 * waiting for it to settle.
 *
 * No `source` field, unlike a 'user' event: an interjection is always
 * human-authored. Workflows and recovery re-prompt, they never interject.
 */
/** A steered message waiting for the engine's ack (see {@link SessionMeta.steering}). */
export interface PendingSteer extends ViaFields {
  id: string;
  ts: number;
  text: string;
  /** Staged attachment refs, as on {@link QueuedPrompt.attachments}: never the files themselves. */
  attachments?: Attachment[];
  mentions?: PromptMention[];
  /** What the user drew on a design with it, for the chat; the words for the agent are in `text` already. */
  annotations?: Annotation[];
  actor?: Actor;
  /** Spoken in conversation mode (see {@link QueuedPrompt.voice}). */
  voice?: boolean;
  /**
   * The turn it was steered into settled before the ack. Claude then runs it as
   * a turn of its own, so the ack opens a real turn instead of an interjection.
   */
  afterTurn?: boolean;
}

/**
 * Rides a workflow step's opening 'user' event (`data.step`), so the transcript
 * can show only what the user typed and fold the step's instructions away.
 * `text` on the event stays the full prompt sent; the offsets index into it.
 * Absent on events written before this existed and on mid-step 'workflow'
 * prompts (crash-resume, plan re-prompts) — those render as plain bubbles.
 */
export interface StepPromptInfo {
  index: number;
  name: string;
  /** Effective model id, for the pill label. */
  model?: string;
  /** The words the user actually typed: the task on the entry step, or retry feedback. */
  userText?: string;
  /** What the user drew on a design, for the chat; the words for the agent are in `text` already. */
  annotations?: Annotation[];
  /** Char offset in `text` where the auto-prepended hand-off ends. */
  contextEnd?: number;
  /** Char offset in `text` where the goal suffix starts. */
  goalStart?: number;
}

export interface InterjectData extends ViaFields {
  text: string;
  /** Staged attachment refs, as on a 'user' event. */
  attachments?: Attachment[];
  /** Display-only @mention badges; the expansion is already baked into `text`. */
  mentions?: PromptMention[];
  /** What the user drew on a design with it, for the chat; the words for the agent are in `text` already. */
  annotations?: Annotation[];
  /** The item's author, not whoever pressed Send now (see maybeFlush's rule). */
  actor?: Actor;
  /** Spoken in conversation mode (see the `'user'` event's `voice`). */
  voice?: boolean;
}

export interface FileSnapshotData {
  toolUseId: string;
  toolName: string;
  filePath: string;
  /** File content before the edit; null if the file did not exist. */
  before: string | null;
}

/** How far an "Allow all" click reaches. */
export type PlanAllowAllScope = 'step' | 'session';

/** An "Allow all" grant; a step's names the step it was given in. */
export type PlanAllowAll = { scope: 'session' } | { scope: 'step'; stepIndex: number };

/** The "Allow all" grant in force right now: plan mode, and for a step grant still the same step. */
export function planAllowAllActive(
  meta: Pick<SessionMeta, 'permissionMode' | 'planAllowAll' | 'workflow'> | undefined,
): PlanAllowAll | null {
  const grant = meta?.planAllowAll;
  if (!grant || meta.permissionMode !== 'plan') return null;
  return grant.scope === 'session' || meta.workflow?.stepIndex === grant.stepIndex ? grant : null;
}

/**
 * How a permission resolution came about. Recorded so "did a human decide this?"
 * is answerable from the transcript alone — 'user' and 'plan-reply' are the only
 * human gestures; everything else is the server resolving on its own behalf.
 */
export type PermissionResolutionSource =
  | 'user'
  | 'plan-reply'
  | 'auto'
  | 'plan-readonly'
  | 'plan-ai-read'
  /** The AI permission judge (`aiPermissionJudge`) allowed or denied the call. */
  | 'ai-judge'
  /** Covered by an "Allow all" the user gave for the step or session (`planAllowAll`). */
  | 'allow-all'
  | 'recovery'
  | 'workflow-advance'
  | 'interrupt-expire'
  | 'stop'
  | 'cancel';

/**
 * What the bridge knows about a call beyond "this mode asks about everything":
 * it deletes or discards something (`destructive`), or something about it is off
 * (`caution`: the guard or plan mode flagged it, the AI judge was unsure, …). It
 * colours the card's allow button and decides nothing.
 */
export type PermissionRisk = 'destructive' | 'caution';

export interface PermissionRequestData {
  requestId: string;
  toolName: string;
  input: Record<string, unknown>;
  /** 'expired' = the server no longer holds this request (restart/interrupt); re-prompt needed. */
  resolution?: 'allow' | 'deny' | 'expired';
  /** On a plan: its short version, for Quick view (see quickReply.ts). */
  quick?: QuickReply;
  /**
   * On resolutions: which path produced this answer. Optional — absent on
   * transcripts written before it existed, which every consumer must read as
   * 'user' (the only resolution source that existed for cards the user saw).
   */
  resolvedBy?: PermissionResolutionSource;
  /**
   * Who answered it. Alongside `resolvedBy`, not folded into it: that field is
   * provenance-of-decision (a user, a workflow advance, a recovery sweep), which
   * is a different question from which person clicked. Absent means the host.
   */
  resolvedActor?: Actor;
  /** For AskUserQuestion: question text -> selected label(s) the user chose. */
  answers?: Record<string, string>;
  /**
   * On 'allow' resolutions: the (possibly edited) input the user approved.
   * Recorded so a re-delivered permission request after a bridge restart can
   * be answered from the transcript with the exact approved input.
   */
  updatedInput?: Record<string, unknown>;
  /** True when the auto-mode guard approved this call without asking. */
  auto?: boolean;
  /**
   * Why the auto-mode guard flagged this call for manual review. On a
   * `plan-readonly` rejection: what made the call count as a write. On a
   * `plan-ai-read` approval: why Claude Haiku judged the command read-only.
   * On an `ai-judge` resolution: the AI permission judge's reason for its
   * allow or deny. On an `allow-all` one: which grant covered it, `step` or
   * `session`.
   */
  guardReason?: string;
  /**
   * The exact allowlist entry "Always allow" saves for this call, computed by
   * the bridge when the card is raised and shown on the button, so the user
   * approves the entry itself rather than whatever a rule derives after the
   * click. `null`: this call can't be allowlisted — no entry would cover it
   * without also covering calls the user never saw. Absent: a card written
   * before this field existed.
   */
  alwaysAllowEntry?: GuardAllowEntry | null;
  /**
   * Plan mode only: the "Allow all" scopes this card may offer, decided by the
   * bridge when the card is raised. A click naming any other scope is ignored.
   */
  allowAllOffer?: PlanAllowAllScope[];
  /**
   * What is known about the call's risk (see PermissionRisk). `null`: nothing.
   * Absent: a card from a bridge that does not say.
   */
  risk?: PermissionRisk | null;
  /**
   * Plan mode only: a Bash call the read-only classifier could not confirm as a
   * read (and did not recognise as a write), so it reached the user instead of
   * being rejected. `prefix` is what "Allow as read" would record as a
   * `plan-read` allowlist entry; absent when no single command is to blame.
   */
  planRead?: { reason: string; prefix?: string };
  /**
   * The AI permission judge would have decided this call, but paused after too
   * many denials in a row; it resumes once the user answers a card.
   */
  judgePaused?: boolean;
  /**
   * Why this card is asking at all, in one plain sentence, shown first on the
   * card: the AI judge's doubt, what made a Kubi design file need a look, or the
   * mode's own rule. The call's input (a file's code, a diff) stays behind a
   * toggle; this line is what the user decides on.
   */
  askReason?: string;
  /**
   * Set instead of a tool call when an MCP server asked the user for something
   * — in practice an OAuth authorization URL. Carried on the permission card
   * rather than in a mechanism of its own: this needs resolution provenance,
   * dedupe of a second answer and replay after a bridge restart, all of which
   * the card already solves.
   */
  elicitation?: McpElicitation;
  /**
   * Bridge-computed trust assessment of an MCP server the *agent* proposed, so
   * the user approves against a signal rather than a bare URL. Same precedent as
   * `guardReason`: advisory, computed once before the card is raised, and
   * persisted with it so a reload still shows the badge on a pending card.
   *
   * Advisory at every level — no level skips or auto-approves the card.
   */
  vetting?: McpVetting;
  /**
   * On 'deny' resolutions: the reason shown back to the model. Persisted so the
   * card can render it and a re-delivered request after a bridge restart replays
   * the same reason instead of a generic one.
   */
  denyMessage?: string;
}

/**
 * How the agent treats a message about a plan that is not approved yet. In the
 * answer to the plan's card, and with every prompt sent after it (PLAN_TALK_PROMPT).
 */
export const PLAN_TALK_RULE =
  'Discuss by default. Answer questions and suggestions in chat, even if you agree on changes. Leave the plan file alone and end without calling ExitPlanMode. This overrides the plan mode rule on how a turn ends. ' +
  'Only when the user explicitly asks to change the plan, revise it with all changes agreed since the last version, answer any accompanying question, then call ExitPlanMode.';

// Keep this prefix stable so saved replies survive changes to the discussion rules.
const KEEP_PLANNING_PREFIX = 'The user has not approved the plan yet: stay in plan mode.';

/**
 * Deny reason that keeps a session in plan mode. Sent by the "Keep planning"
 * button and by a typed composer reply while a plan is up for review, so both
 * gestures read identically to the model. The button sends it with no message.
 */
export const KEEP_PLANNING_MESSAGE =
  `${KEEP_PLANNING_PREFIX} ${PLAN_TALK_RULE} If no message of theirs is given here, end your turn and wait for it.`;

/** What KEEP_PLANNING_MESSAGE said before: still in saved transcripts, and sent by older clients. */
export const LEGACY_KEEP_PLANNING_MESSAGE =
  'The user is not ready to proceed — stay in plan mode and refine the plan based on their next message.';

/** The wording between that one and today's. */
export const LEGACY_KEEP_PLANNING_ANSWER_MESSAGE =
  'The user has not approved the plan yet — stay in plan mode. If their message is a question, answer it and leave the plan as it is. Change the plan only when they ask for a change, and call ExitPlanMode again only after changing it.';

/** Whether a deny reason is a "keep planning", in today's wording or one before it. */
export function isKeepPlanningReason(denyMessage: string): boolean {
  return [KEEP_PLANNING_PREFIX, LEGACY_KEEP_PLANNING_ANSWER_MESSAGE, LEGACY_KEEP_PLANNING_MESSAGE].some((message) =>
    denyMessage.startsWith(message),
  );
}

/**
 * Deny reason for a plan-mode call rejected by `planModeRejectWrites` instead of
 * raising a card. Worded so the model keeps researching rather than stopping.
 * The reason-less form; `planModeRejectMessage` names what was recognised.
 */
export const PLAN_MODE_REJECT_MESSAGE =
  'Plan mode is read-only, so this call was rejected automatically because it may change files or state. Continue with read-only tools, and put this change in the plan instead.';

/**
 * PLAN_MODE_REJECT_MESSAGE naming why the call counted as a write, so the model
 * learns what to avoid instead of assuming every shell command is off limits.
 */
export function planModeRejectMessage(reason?: string): string {
  if (!reason) return PLAN_MODE_REJECT_MESSAGE;
  return `Plan mode is read-only, so this call was rejected automatically: ${reason}. Continue with read-only tools (Read, Grep, Glob, or read-only shell commands), and put this change in the plan instead.`;
}

/**
 * One note the user attached to a passage of the plan while reviewing it.
 *
 * Anchored by `quote`, never by an offset: the plan markdown is re-rendered on
 * mount and the card re-reads the plan file from disk every time it opens, so a
 * character offset drifts while an excerpt does not.
 */
export interface PlanComment {
  id: string;
  /** The selected passage, verbatim. */
  quote: string;
  /** What the user wants done about it. */
  note: string;
}

const PLAN_COMMENT_QUOTE_MAX = 280;
const PLAN_COMMENT_NOTE_MAX = 2000;
const PLAN_COMMENTS_MAX = 20;

/**
 * Canonical form of a plan-comment list. The single gate every writer runs
 * through — the same role `normalizeAllowEntry` plays for guard entries, and
 * here for the same reason: the server runs it on the untrusted wire payload,
 * and the web client runs the identical rules before sending, so what the user
 * sees on the card is what the model gets.
 *
 * A comment with no note is dropped rather than rejected: an empty note is a
 * selection the user never finished, which carries nothing for the model.
 */
export function normalizePlanComments(raw: unknown): PlanComment[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanComment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const src = item as { id?: unknown; quote?: unknown; note?: unknown };
    const note = typeof src.note === 'string' ? src.note.trim() : '';
    if (!note) continue;
    const quote = typeof src.quote === 'string' ? src.quote.trim() : '';
    out.push({
      id: typeof src.id === 'string' && src.id ? src.id.slice(0, 64) : String(out.length + 1),
      quote: quote.slice(0, PLAN_COMMENT_QUOTE_MAX),
      note: note.slice(0, PLAN_COMMENT_NOTE_MAX),
    });
    if (out.length === PLAN_COMMENTS_MAX) break;
  }
  return out;
}

const PLAN_CHAT_TEXT_MAX = 10_000;

/**
 * Canonical form of a plan side-chat question off the wire: trimmed, capped,
 * and null when there is nothing to ask. A quote that is not a string is
 * dropped, not rejected — the question still stands without it.
 */
export function normalizePlanChatAsk(raw: {
  text?: unknown;
  quote?: unknown;
}): { text: string; quote?: string } | null {
  const text = typeof raw.text === 'string' ? raw.text.trim().slice(0, PLAN_CHAT_TEXT_MAX) : '';
  if (!text) return null;
  const quote = typeof raw.quote === 'string' ? raw.quote.trim().slice(0, PLAN_CHAT_TEXT_MAX) : '';
  return quote ? { text, quote } : { text };
}

/**
 * Separates the "stay in plan mode" prefix from the user's own words. Shared by
 * every writer of a keep-planning reason and by `planReplyText`, which slices on
 * it to render those words back on the resolved card.
 */
export const PLAN_REPLY_MARKER = "The user's message:\n";

/**
 * The single builder of a keep-planning deny reason — typed composer reply,
 * "Refine with comments", and queued messages folded in at the button all go
 * through here, so the model reads one wording and the client parses one shape.
 */
export function keepPlanningReason(body: string, refine = false): string {
  const request = refine ? 'The user asked to revise the plan with these comments.\n\n' : '';
  return `${KEEP_PLANNING_MESSAGE}\n\n${request}${PLAN_REPLY_MARKER}${body}`;
}

/**
 * Deny reason for a typed reply to a pending plan after the user switched the
 * session out of plan mode: the plan is declined and their message is the task.
 */
export const DECLINE_PLAN_MESSAGE =
  'The user declined this plan and left plan mode. Do not implement the plan — do what their message asks instead.';

/**
 * `keepPlanningReason`'s counterpart for a decline. Same marker, so the resolved
 * card renders the user's words back the same way.
 */
export function declinePlanReason(body: string): string {
  return `${DECLINE_PLAN_MESSAGE}\n\n${PLAN_REPLY_MARKER}${body}`;
}

/** The numbered list of plan comments, without any surrounding wording. */
export function planCommentsBody(comments: PlanComment[]): string {
  return comments
    .map((c, i) => (c.quote ? `${i + 1}. On "${c.quote}": ${c.note}` : `${i + 1}. ${c.note}`))
    .join('\n');
}

/**
 * The one place the wording of a commented plan decision lives, so the two
 * buttons on the card and the server that answers them cannot drift.
 *
 * 'refine' reuses `keepPlanningReason`, the same wrapper the typed-composer
 * reply uses, which is what lets `planReplyText` render the comments back on the
 * resolved card with no client-side special case.
 */
export function formatPlanComments(comments: PlanComment[], mode: 'approve' | 'refine'): string {
  if (comments.length === 0) return '';
  const body = planCommentsBody(comments);
  if (mode === 'refine') {
    return keepPlanningReason(body, true);
  }
  const n = comments.length;
  return (
    `The user approved the plan and left ${n} comment${n === 1 ? '' : 's'} on it. ` +
    `Apply them as you implement — they amend the plan, they do not replace it.\n\n${body}`
  );
}

/** AskUserQuestion tool input shape (subset we render). */
export interface AskUserQuestionInput {
  questions: {
    question: string;
    header: string;
    multiSelect?: boolean;
    options: { label: string; description?: string }[];
  }[];
}

/** Who initiated a turn: a person, a workflow step, the session goal's auto-continue, or a watch of the coordinator's. */
export type TurnSource = 'user' | 'workflow' | 'goal' | 'watch';

/** Auto-continue turns a goal gets when the user does not pick a number. */
export const GOAL_DEFAULT_MAX_TURNS = 10;
/** Upper bound on a goal's auto-continue turns; requests are clamped to 1..this. */
export const GOAL_MAX_TURNS_LIMIT = 50;

/** A requested goal turn cap, clamped to 1..GOAL_MAX_TURNS_LIMIT; anything unusable is the default. */
export function clampGoalMaxTurns(n: unknown): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return GOAL_DEFAULT_MAX_TURNS;
  return Math.min(GOAL_MAX_TURNS_LIMIT, Math.max(1, Math.round(n)));
}

/**
 * A session goal: a completion condition the bridge checks after every settled
 * turn, re-prompting the agent until a judge says it is met or the turn cap is hit.
 *
 * - `active`: waiting for the next turn to settle.
 * - `evaluating`: the judge is reading the turn that just settled.
 * - `met`: the judge said the condition holds; nothing more runs.
 * - `paused`: stopped short without the user's say (see `pauseReason`); setting
 *   the goal again resumes it with a fresh turn budget.
 * - `stopped`: the user pressed Stop on a turn — Stop never auto-continues.
 */
export interface GoalState {
  condition: string;
  maxTurns: number;
  /** Auto-continue prompts sent so far against `maxTurns`. */
  turnsUsed: number;
  status: 'active' | 'evaluating' | 'met' | 'paused' | 'stopped';
  pauseReason?: 'cap' | 'turn-failed' | 'judge-failed' | 'restart';
  lastVerdict?: { met: boolean; reason: string; at: number };
  setAt: number;
  /** Who set it. Absent for the owner. */
  actor?: Actor;
}

/** What happens when a step's goal is met: move on, or park for approval. */
export type GoalOnMet = 'advance' | 'wait';

/** A goal planned for a workflow step (see WorkflowStepOverride.goal). */
export interface StepGoalSpec {
  condition: string;
  maxTurns: number;
  onMet: GoalOnMet;
}

/** A workflow step's live goal (see WorkflowState.stepGoal). */
export interface StepGoal extends GoalState {
  stepIndex: number;
  onMet: GoalOnMet;
}

/** Transcript-event payload for a goal transition (kind: 'goal'). */
export interface GoalMarkerData {
  event: 'set' | 'unmet' | 'met' | 'paused' | 'stopped' | 'cleared';
  reason?: string;
  turnsUsed?: number;
  maxTurns?: number;
  /** Set on 'set' (the condition) and on 'paused' (why it paused). */
  condition?: string;
  pauseReason?: GoalState['pauseReason'];
  /** Set when the goal is a workflow step's. */
  stepIndex?: number;
  /** Set on a step goal's 'set': what happens when it is met. */
  onMet?: GoalOnMet;
}

export interface WorkflowMarkerData {
  stepIndex: number;
  stepName: string;
  event: 'started' | 'waiting-approval' | 'approved' | 'interrupted' | 'retried' | 'workflow-done';
  feedback?: string;
  /** Set on a 'waiting-approval' the step was parked with *before* running: the
   *  `{outputs.<name>}` names its template referenced but no earlier step published. */
  missingOutputs?: string[];
  /** Set on a 'waiting-approval' the step parked into because its turn *failed*,
   *  so the divider says so instead of "waiting for your approval". */
  failed?: boolean;
}

/** Response body of the bridge's GET /file endpoint (clickable file-path preview). */
export interface FileContentResponse {
  content: string;
  /** The file's mtime when read — what a later `writeFile` passes back as
   *  `expectedMtimeMs` so it cannot silently overwrite someone else's change. */
  mtimeMs: number;
}

/** Response body of a successful `writeFile` — and of its 409, carrying the
 *  on-disk mtime that made the save stale. */
export interface FileWriteResponse {
  mtimeMs: number;
}

/** Response body of a successful `movePath` / `copyPath`: where the entry now is. */
export interface FilePathResponse {
  path: string;
}

/** One entry in a directory listing from the bridge's GET /tree endpoint. */
export interface TreeEntry {
  name: string;
  type: 'file' | 'dir';
  /** Gitignored, so the tree can dim it or hide it. Omitted when it isn't — the
   *  listing always carries the mark and the client decides what to do with it,
   *  which is what makes the "Hide ignored" toggle instant instead of a refetch. */
  ignored?: boolean;
}

/** Response body of the bridge's GET /tree endpoint (project file tree). */
export interface TreeResponse {
  entries: TreeEntry[];
}

/** Response body of the bridge's GET /find endpoint (@mention file-name search). */
export interface FindResponse {
  /** Ranked matches; `rel` is relative to the absolute `root` it was found under. */
  files: { root: string; rel: string }[];
}

/** One file with content matches, for find-in-files. Mirrors {@link DocSearchHit}. */
export interface GrepHit {
  /** Absolute project root `rel` is relative to. */
  root: string;
  rel: string;
  /** One entry per matching line. `line` and `col` are 1-based; `text` is the
   *  line, clipped around the first match when long. */
  matches: { line: number; col: number; text: string }[];
}

export interface GrepResponse {
  files: GrepHit[];
  /** A cap (files, matches or time) was hit, so `files` is partial. */
  truncated?: boolean;
}

/** One session with transcript matches, for find-in-sessions. */
export interface SessionSearchHit {
  sessionId: string;
  /** `seq` is the transcript event the text came from; `start`/`end` are the
   *  first match's offsets into `text`. `toolUseId` is set when the text belongs
   *  to a tool call (its input or its result), which is how the transcript finds
   *  the card that renders it. */
  matches: { seq: number; text: string; start: number; end: number; toolUseId?: string }[];
}

export interface SessionSearchResponse {
  sessions: SessionSearchHit[];
  truncated?: boolean;
}

export interface MatchOptions {
  caseSensitive?: boolean;
  /** `q` is a JavaScript regular expression rather than literal text. */
  regex?: boolean;
  /** Only matches bounded by `\b` on both sides. */
  wholeWord?: boolean;
}

/** `[start, end)` offsets of every match in one line. */
export type LineMatcher = (line: string) => [number, number][];

/**
 * The one definition of "does this line match" for find-in-files and
 * find-in-sessions, shared so the bridge's search and the browser's highlighting
 * can never disagree. Throws a `SyntaxError` on an invalid regex; an empty query
 * matches nothing. Zero-length matches (`^`, `a*`) are skipped rather than
 * reported — they highlight nothing and would loop.
 */
export function buildMatcher(q: string, opts: MatchOptions = {}): LineMatcher {
  if (!q) return () => [];
  let source = opts.regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (opts.wholeWord) source = `\\b(?:${source})\\b`;
  const re = new RegExp(source, opts.caseSensitive ? 'g' : 'gi');
  return (line) => {
    const out: [number, number][] = [];
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      out.push([m.index, m.index + m[0].length]);
    }
    return out;
  };
}

/**
 * At most `max` characters of `line` around `[start, end)`, with an ellipsis on
 * each clipped side, and the match's offsets into the clipped text.
 */
export function clipAround(
  line: string,
  start: number,
  end: number,
  max = 200,
): { text: string; start: number; end: number } {
  if (line.length <= max) return { text: line, start, end };
  const from = Math.max(0, Math.min(start - Math.floor((max - (end - start)) / 2), line.length - max));
  const to = Math.min(line.length, from + max);
  const lead = from > 0 ? '…' : '';
  const text = `${lead}${line.slice(from, to)}${to < line.length ? '…' : ''}`;
  const s = Math.max(0, start - from) + lead.length;
  return { text, start: s, end: Math.min(text.length, s + (end - start)) };
}

// ---------------------------------------------------------------------------
// Documentation reader
// ---------------------------------------------------------------------------

/** One markdown file in the docs bundle; `path` is POSIX and relative to the docs root. */
export interface DocFile {
  path: string;
  content: string;
  bytes: number;
  mtime: number;
}

/** Response body of the bridge's GET /docs endpoint (the whole `docs/**` corpus in one request). */
export interface DocsResponse {
  /** Absolute docs root the paths are relative to. */
  root: string;
  docs: DocFile[];
  /** A limit was hit, so `docs` is a partial view of the tree. */
  truncated: boolean;
}

/** Where a link inside a rendered doc should go. */
export type DocLinkTarget =
  | { kind: 'doc'; rel: string; hash?: string }
  | { kind: 'file'; abs: string }
  | { kind: 'external'; href: string };

/** The feature manifest, relative to the docs root. */
export const DOCS_INDEX_REL = 'codebase/index.json';

/**
 * Collapse `.`, `..` and empty segments in a POSIX-ish relative path. Leading
 * `..` segments survive — that is how {@link resolveDocLink} detects a link that
 * climbs out of the docs root. Hand-rolled because this module is imported by
 * the browser, where `node:path` isn't available.
 */
export function normalizeDocPath(rel: string): string {
  const out: string[] = [];
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else out.push('..');
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

/** The directory part of a doc-relative path; `''` for a top-level doc. */
export function docDirname(rel: string): string {
  const at = rel.lastIndexOf('/');
  return at === -1 ? '' : rel.slice(0, at);
}

/** A link the reader must hand to the browser: `scheme:`, protocol-relative, `mailto:`. */
export function isExternalHref(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
}

/** Join `rel` onto the absolute `base`, never climbing above `floor`. */
function joinAbsClamped(base: string, rel: string, floor: string): string {
  const floorSegs = floor.split('/').filter(Boolean);
  const segs = base.split('/').filter(Boolean);
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      // A link may not walk out of the project it belongs to.
      if (segs.length > floorSegs.length) segs.pop();
      continue;
    }
    segs.push(seg);
  }
  return `/${segs.join('/')}`;
}

/**
 * Decide where a link inside doc `fromRel` points. Markdown targets stay inside
 * the reader even when the file isn't in this corpus — the reader reports that
 * itself, which is friendlier than dropping the user into a 404 preview.
 * Anything that escapes the docs root, or isn't markdown, becomes an absolute
 * source path for the file preview.
 */
export function resolveDocLink(a: {
  href: string;
  fromRel: string;
  docsRoot: string;
  projectRoot: string;
  hasDoc: (rel: string) => boolean;
}): DocLinkTarget {
  const href = a.href.trim();
  if (!href) return { kind: 'doc', rel: a.fromRel };
  if (isExternalHref(href)) return { kind: 'external', href };

  const hashAt = href.indexOf('#');
  const hash = (hashAt === -1 ? '' : href.slice(hashAt + 1)) || undefined;
  let pathPart = hashAt === -1 ? href : href.slice(0, hashAt);
  const queryAt = pathPart.indexOf('?');
  if (queryAt !== -1) pathPart = pathPart.slice(0, queryAt);
  // A bare `#anchor` (or `?q=1`) stays on the current doc.
  if (!pathPart) return hash ? { kind: 'doc', rel: a.fromRel, hash } : { kind: 'doc', rel: a.fromRel };

  if (pathPart.startsWith('/')) {
    const abs = joinAbsClamped('/', pathPart, '');
    const inDocs = abs === a.docsRoot || abs.startsWith(a.docsRoot + '/');
    if (!inDocs) return { kind: 'file', abs };
    pathPart = abs.slice(a.docsRoot.length + 1);
    if (!pathPart) return { kind: 'file', abs };
    return docOrFile(pathPart, hash, a);
  }

  const dir = docDirname(a.fromRel);
  const joined = normalizeDocPath(dir ? `${dir}/${pathPart}` : pathPart);
  if (!joined || joined.startsWith('..')) {
    return { kind: 'file', abs: joinAbsClamped(a.docsRoot, joined, a.projectRoot) };
  }
  return docOrFile(joined, hash, a);
}

/** Shared tail of {@link resolveDocLink} for a path already relative to the docs root. */
function docOrFile(
  rel: string,
  hash: string | undefined,
  a: { docsRoot: string; hasDoc: (rel: string) => boolean },
): DocLinkTarget {
  // Extensionless links are a markdown convention; honour them only when the
  // corpus actually holds the target, so a source path isn't hijacked.
  const isDoc = /\.md$/i.test(rel) || a.hasDoc(rel) || a.hasDoc(`${rel}.md`);
  if (!isDoc) return { kind: 'file', abs: `${a.docsRoot}/${rel}` };
  const target = /\.md$/i.test(rel) || a.hasDoc(rel) ? rel : `${rel}.md`;
  return hash ? { kind: 'doc', rel: target, hash } : { kind: 'doc', rel: target };
}

/** The doc's `# ` heading, falling back to its file name. */
export function docTitle(content: string, rel: string): string {
  const heading = /^#[ \t]+(.+)$/m.exec(content);
  if (heading) return heading[1].trim();
  const base = rel.slice(rel.lastIndexOf('/') + 1);
  return base.replace(/\.md$/i, '');
}

/** The `## Purpose` body if the doc has one, else its first paragraph. */
export function docSummary(content: string): string {
  // No `m` flag: the trailing `$` must mean end-of-content, so a Purpose section
  // that runs to the end of the file is still captured.
  const purpose = /\n?##[ \t]+purpose[ \t]*\r?\n([\s\S]*?)(?=\n#{1,6}[ \t]|$)/i.exec(content);
  const body = purpose ? purpose[1] : content.replace(/^#[ \t]+.*$/m, '');
  for (const block of body.split(/\n{2,}/)) {
    const text = block.trim();
    if (!text || text.startsWith('#')) continue;
    return text.replace(/\s+/g, ' ');
  }
  return '';
}

/** One doc that matched a search, with the lines that matched. */
export interface DocSearchHit {
  path: string;
  title: string;
  /** Lower is better: 0 title, 1 heading, 2 body. */
  rank: number;
  matches: { line: number; text: string }[];
}

const SEARCH_SNIPPETS = 3;
const SNIPPET_CHARS = 160;

/** ~{@link SNIPPET_CHARS} characters of `line` centred on the match. */
function snippet(line: string, at: number, len: number): string {
  if (line.length <= SNIPPET_CHARS) return line.trim();
  const start = Math.max(0, at - Math.floor((SNIPPET_CHARS - len) / 2));
  const end = Math.min(line.length, start + SNIPPET_CHARS);
  return `${start > 0 ? '…' : ''}${line.slice(start, end).trim()}${end < line.length ? '…' : ''}`;
}

/**
 * Case-insensitive substring search across the whole corpus. Title and heading
 * hits outrank body hits, then denser docs win — good enough for a ~30-file
 * corpus searched on every keystroke, with no index to keep in sync.
 */
export function searchDocs(
  docs: readonly Pick<DocFile, 'path' | 'content'>[],
  query: string,
  limit: number,
): DocSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: (DocSearchHit & { count: number })[] = [];
  for (const doc of docs) {
    const title = docTitle(doc.content, doc.path);
    const matches: { line: number; text: string }[] = [];
    let count = 0;
    let headingHit = false;
    doc.content.split('\n').forEach((line, i) => {
      const at = line.toLowerCase().indexOf(q);
      if (at === -1) return;
      count++;
      if (line.startsWith('#')) headingHit = true;
      if (matches.length < SEARCH_SNIPPETS) {
        matches.push({ line: i + 1, text: snippet(line, at, q.length) });
      }
    });
    const titleHit = title.toLowerCase().includes(q) || doc.path.toLowerCase().includes(q);
    if (!count && !titleHit) continue;
    hits.push({ path: doc.path, title, rank: titleHit ? 0 : headingHit ? 1 : 2, matches, count });
  }
  hits.sort((a, b) => a.rank - b.rank || b.count - a.count || a.path.localeCompare(b.path));
  return hits.slice(0, limit).map(({ count: _count, ...hit }) => hit);
}

// ---------------------------------------------------------------------------
// Session & machine sharing
// ---------------------------------------------------------------------------

/**
 * What a guest may do on someone else's machine.
 *
 * A share is never boolean: a guest runs code on the host's computer, as the
 * host's OS user, on the host's Anthropic plan. Every grant carries this flag
 * set, and the bridge is what enforces it — storage and the relay only carry it.
 *
 * The UI exposes presets only (see SHARE_PRESETS); the flags exist so a finer
 * grant can ship later without a migration.
 */
export interface ShareCaps {
  /** Send prompts at all. */
  prompt: boolean;
  /** A guest prompt lands paused in the owner's queue instead of running. */
  promptNeedsApproval: boolean;
  /** Read workspace files, trees, docs — clamped to the shared session's roots. */
  readFiles: boolean;
  /** Stop, retry, continue, cancel a queued prompt. */
  interrupt: boolean;
  /** Answer a permission request. This is the one that runs arbitrary commands. */
  approvePermissions: boolean;
  /** Approve, force-advance, start or retry a workflow step. */
  manageWorkflow: boolean;
  setModel: boolean;
  /** Only Full access grants this: permission mode is the guard around everything else. */
  setPermissionMode: boolean;
  /** Machine-scope grants only — a session share has no folder to create in. */
  createSessions: boolean;
  /** Archive, unarchive and complete a session. Only Full access grants this. */
  manageSessions: boolean;
  /** Delete a session outright. Only Full access grants this. */
  deleteSessions: boolean;
}

/** Every capability off. The base every grant is built from, so a new flag defaults denied. */
export const NO_SHARE_CAPS: ShareCaps = {
  prompt: false,
  promptNeedsApproval: false,
  readFiles: false,
  interrupt: false,
  approvePermissions: false,
  manageWorkflow: false,
  setModel: false,
  setPermissionMode: false,
  createSessions: false,
  manageSessions: false,
  deleteSessions: false,
};

/** The four grants the UI offers. Stored as caps, so the preset is only a label. */
export type SharePreset = 'view' | 'prompt' | 'collaborator' | 'full';

/** How wide a grant reaches. `owner` is the host themselves — never a stored row. */
export type ShareScope = 'owner' | 'machine' | 'session';

export const SHARE_PRESETS: Record<SharePreset, ShareCaps> = {
  view: { ...NO_SHARE_CAPS, readFiles: true },
  prompt: {
    ...NO_SHARE_CAPS,
    prompt: true,
    // The default that makes "can prompt" safe to hand out: the owner releases
    // each one from the queue UI they already have, and answers every permission.
    promptNeedsApproval: true,
    readFiles: true,
  },
  collaborator: {
    ...NO_SHARE_CAPS,
    prompt: true,
    readFiles: true,
    interrupt: true,
    approvePermissions: true,
    manageWorkflow: true,
    setModel: true,
  },
  // Collaborator plus the controls around the session itself: permission mode
  // (which can reach Full Auto), archive/complete, and delete.
  full: {
    ...NO_SHARE_CAPS,
    prompt: true,
    readFiles: true,
    interrupt: true,
    approvePermissions: true,
    manageWorkflow: true,
    setModel: true,
    setPermissionMode: true,
    manageSessions: true,
    deleteSessions: true,
  },
};

/**
 * Caps for a preset at a given scope. `createSessions` is the only capability
 * that depends on scope — there is nowhere to put a new session in a session
 * share.
 */
export function capsForPreset(preset: SharePreset, scope: ShareScope): ShareCaps {
  const caps = { ...SHARE_PRESETS[preset] };
  if ((preset === 'collaborator' || preset === 'full') && scope === 'machine') caps.createSessions = true;
  return caps;
}

/**
 * Read caps back out of a stored JSON blob, **failing closed**: anything missing,
 * malformed, or not a boolean is denied rather than assumed.
 *
 * The load-bearing case is a capability added after a grant was written — an old
 * row must not silently acquire it, which is exactly what spreading the stored
 * object over a permissive default would do.
 */
export function parseShareCaps(value: unknown): ShareCaps {
  const raw = (value ?? {}) as Record<string, unknown>;
  const caps = { ...NO_SHARE_CAPS };
  for (const key of Object.keys(NO_SHARE_CAPS) as (keyof ShareCaps)[]) {
    caps[key] = raw[key] === true;
  }
  return caps;
}

/** Which preset a stored cap set corresponds to, or null for a hand-tuned grant. */
export function presetOfCaps(caps: ShareCaps, scope: ShareScope): SharePreset | null {
  for (const preset of Object.keys(SHARE_PRESETS) as SharePreset[]) {
    const expected = capsForPreset(preset, scope);
    if ((Object.keys(expected) as (keyof ShareCaps)[]).every((k) => expected[k] === caps[k])) {
      return preset;
    }
  }
  return null;
}

/**
 * Who did a thing, for attribution in a shared session.
 *
 * Taken from the connection's attested identity, never from a message body — the
 * same rule as presence. A prompt that could claim to be from someone else would
 * make the whole transcript untrustworthy.
 *
 * Absent on every row written before sharing existed, which is why every reader
 * falls back to the session's host rather than rendering "unknown".
 */
export interface Actor {
  userId: string;
  name: string | null;
  imageUrl: string | null;
}

/** Display identity for a person in a shared session. Never client-supplied. */
export interface ShareProfile {
  userId: string;
  email: string | null;
  name: string | null;
  imageUrl: string | null;
}

/**
 * One person watching a session, as the bridge sees them.
 *
 * Ephemeral and bridge-local: presence lives in memory on the host, never in
 * `SessionMeta`. A focus toggle riding the session blob would restamp
 * `updatedAt` and write a Postgres row per keystroke.
 *
 * `profile` is the relay-attested identity, or null for the session's own host
 * (whose display name the viewer already has from `hello.access.ownerProfile`).
 * Never taken from a message body — attribution must not be spoofable.
 */
export interface PresenceViewer {
  userId: string;
  /** Distinguishes two tabs of the same person, so leaving one does not clear both. */
  connId: string;
  profile: ShareProfile | null;
  /** This session is on screen for them. */
  viewing: boolean;
  /** Their composer has focus — they are probably typing. */
  focused: boolean;
  /** ms epoch of their last signal. */
  lastSeenAt: number;
}

/**
 * What one browser connection may do, attached to the socket rather than to the
 * user: the same person can hold a wide grant on one machine and a narrow one on
 * another, and the bridge answers per connection.
 */
export interface SocketAccess {
  scope: ShareScope;
  caps: ShareCaps;
  /** Session scope only — exactly the sessions this connection may touch. */
  sessionIds?: string[];
  /** The host, for a guest's UI. Null for the owner's own connection. */
  ownerProfile?: ShareProfile | null;
  /**
   * *This viewer's* display identity, resolved server-side from the cached
   * UserProfile — never from a message body, so presence and attribution cannot
   * be spoofed. Null for the machine's owner, whose name the client already knows
   * from Clerk.
   */
  viewerProfile?: ShareProfile | null;
}

/** The owner's own connection: every capability, no session limit. */
export const OWNER_ACCESS: SocketAccess = {
  scope: 'owner',
  caps: {
    prompt: true,
    promptNeedsApproval: false,
    readFiles: true,
    interrupt: true,
    approvePermissions: true,
    manageWorkflow: true,
    setModel: true,
    setPermissionMode: true,
    createSessions: true,
    manageSessions: true,
    deleteSessions: true,
  },
};

/**
 * What a message requires of the connection that sent it.
 *
 * - `owner` — never grantable to anyone, at any preset.
 * - `connection` — about the socket itself (heartbeat, token relay), so every
 *   connection may send it. Carries no access to the user's data.
 * - `cap` — any grant holding the capability. Not session-scoped, so the
 *   enforcement of *what* it may touch lives in the handler (see fileRequest,
 *   clamped to the grant's roots).
 * - `session` — session-scoped: the message's `sessionId` must be inside the
 *   grant, and the capability (when not null) must be held.
 * - `machine` — machine-scope grants only; a session share has no standing.
 */
export type MessageAuthz =
  | { needs: 'owner' }
  | { needs: 'connection' }
  | { needs: 'cap'; cap: keyof ShareCaps }
  | { needs: 'session'; cap: keyof ShareCaps | null }
  | { needs: 'machine'; cap: keyof ShareCaps };

/**
 * Every client message, classified. **Do not weaken this to a partial map or a
 * lookup with a fallback**: keying the Record on `ClientMessage['type']` means a
 * message added later fails to compile until someone decides what it grants,
 * which makes default-deny a property the compiler enforces rather than one a
 * reviewer has to notice.
 */
export const MESSAGE_AUTHZ: Record<ClientMessage['type'], MessageAuthz> = {
  // --- the socket itself
  ping: { needs: 'connection' },
  auth: { needs: 'connection' },
  syncNow: { needs: 'owner' },
  // --- bringing the channel up. `connection` is not a weakening: these four are
  // handled before the authz gate anyway (they are what *establishes* who this
  // is), and each carries its own proof — a pinned key, a key confirmation, or
  // an enrollment code. Whatever rides inside `e2eeData` is re-checked against
  // this same table once decrypted, so nothing escapes classification by hiding
  // in ciphertext.
  e2eeHello: { needs: 'connection' },
  e2eeConfirm: { needs: 'connection' },
  e2eeEnroll: { needs: 'connection' },
  e2eeData: { needs: 'connection' },
  // The same kind: it is the proof a guest channel is admitted on, consumed by
  // the channel gate before anything is authorized.
  guestGrant: { needs: 'connection' },

  // --- running a session
  prompt: { needs: 'session', cap: 'prompt' },
  interrupt: { needs: 'session', cap: 'interrupt' },
  stopBackgroundTasks: { needs: 'session', cap: 'interrupt' },
  retryTurn: { needs: 'session', cap: 'interrupt' },
  continueTurn: { needs: 'session', cap: 'interrupt' },
  cancelQueued: { needs: 'session', cap: 'interrupt' },
  // Deliberately `prompt`, not the `interrupt` cancelQueued sits at: rewriting a
  // prompt that has not been sent yet is the same authority as writing it, and
  // the Can prompt preset — the one whose prompts land paused for approval —
  // grants `prompt` without `interrupt`. Under `interrupt` the main use case, a
  // guest fixing their own pending prompt, would be denied. Who may edit *which*
  // item (author, or the owner) is a second check in SessionManager.editQueued.
  editQueued: { needs: 'session', cap: 'prompt' },
  // `prompt` for the same reason editQueued is: this *delivers* a prompt, so it
  // is the authority to write one, not the authority to interrupt. What this
  // table cannot express is "prompt but **not** `promptNeedsApproval`" — a guest
  // whose prompts are held for review must not release their own by pressing
  // Send now. That refusal is the first line of SessionManager.interjectQueued.
  interjectQueued: { needs: 'session', cap: 'prompt' },
  // Destructive to the session's context, so it sits with the other turn-level
  // controls rather than with reads.
  compactContext: { needs: 'session', cap: 'interrupt' },
  // Destructive to the session's context *and* to its transcript, so it sits with
  // compactContext and interrupt rather than with prompt. Deliberately not `prompt`
  // (which editQueued uses): rewinding discards turns somebody else may have run.
  rewindSession: { needs: 'session', cap: 'interrupt' },
  // `prompt`: the copy exists to be prompted. It creates a session rather than
  // changing the source, which stays as it was.
  forkLockedSession: { needs: 'session', cap: 'prompt' },
  permissionResponse: { needs: 'session', cap: 'approvePermissions' },
  // `prompt`: asking the agent a question is the authority to write to it. The
  // handler adds the plan-comment gate this table cannot express —
  // `approvePermissions` too, and not `promptNeedsApproval`.
  planChatAsk: { needs: 'session', cap: 'prompt' },
  planChatCancel: { needs: 'session', cap: 'prompt' },
  setModel: { needs: 'session', cap: 'setModel' },
  // `interrupt`, not `setModel`, for the reason compactContext and rewindSession
  // sit there: this is destructive to the session's context. It is strictly more
  // destructive than either — it drops the conversation, changes the model *and*
  // injects a turn. What this table cannot express is the second half, that the
  // `setModel` cap is required too (and that a guest whose prompts need approval
  // must not inject the seed turn); both are the first lines of
  // SessionManager.switchProvider.
  switchProvider: { needs: 'session', cap: 'interrupt' },
  // Deliberately the `setModel` cap rather than one of its own: effort is a
  // strictly weaker choice than model, so anyone who may switch the model may say
  // how hard it thinks. A cap here would have to be re-granted across every preset
  // and carry denial copy nobody would reason about.
  setReasoningEffort: { needs: 'session', cap: 'setModel' },
  // Per-run model/effort for a workflow's pending steps: the same choice as
  // setModel/setReasoningEffort, made ahead of the step starting.
  setWorkflowStepOverrides: { needs: 'session', cap: 'setModel' },
  // Picking a workflow for a fresh session is the same choice as creating a
  // workflow session, so it needs `createSessions` as well as the session.
  setPendingWorkflow: { needs: 'session', cap: 'createSessions' },
  // Taking a pending step's newer library content changes what that step
  // prompts and which permission mode it runs in — more than a model choice —
  // so it rides the cap that already lets a viewer run the workflow's steps
  // (approve starts the next step on whatever content it holds). The bridge
  // re-derives the content itself; the message only names which update.
  updateWorkflowSteps: { needs: 'session', cap: 'manageWorkflow' },
  // Answering a routing suggestion changes the model and effort, so it rides the
  // same capability as setModel; pausing routing is the same choice made ahead.
  routingChoice: { needs: 'session', cap: 'setModel' },
  setRoutingPaused: { needs: 'session', cap: 'setModel' },
  // Only Full access grants this: permission mode is the guard around everything else.
  setPermissionMode: { needs: 'session', cap: 'setPermissionMode' },
  // Design mode is a Plan sub-mode: the same guard as the mode itself. Settle
  // also sends a prompt; the handler checks the prompt cap before sending it.
  setPlanDesign: { needs: 'session', cap: 'setPermissionMode' },
  settlePlanDesign: { needs: 'session', cap: 'setPermissionMode' },
  clearPlanAllowAll: { needs: 'session', cap: 'setPermissionMode' },
  // The same decision as answering the plan's card, made after a message answered
  // it. It also sends a prompt; the handler checks the prompt cap before that.
  approvePlan: { needs: 'session', cap: 'approvePermissions' },

  // --- watching a session. `cap: null` = any grant, including View only.
  loadTranscript: { needs: 'session', cap: null },
  // Any grant, View only included: being seen in a session you may watch is the
  // point, and it grants nothing.
  presence: { needs: 'session', cap: null },
  ackSession: { needs: 'session', cap: null },
  // Quiets the owner's own inbox, on all their devices.
  markSeen: { needs: 'owner' },
  setInboxHidden: { needs: 'owner' },
  contextBreakdown: { needs: 'session', cap: 'readFiles' },

  // --- workflow driving
  workflowApprove: { needs: 'session', cap: 'manageWorkflow' },
  workflowPackageControl: { needs: 'owner' },
  workflowForceAdvance: { needs: 'session', cap: 'manageWorkflow' },
  workflowStartStep: { needs: 'session', cap: 'manageWorkflow' },
  workflowRetry: { needs: 'session', cap: 'manageWorkflow' },

  // --- session goals. A goal sends prompts on its own, so setting or clearing
  // one rides the same capability as prompting.
  setGoal: { needs: 'session', cap: 'prompt' },
  clearGoal: { needs: 'session', cap: 'prompt' },

  // --- files. Scope enforcement is in the handler, not here.
  fileRequest: { needs: 'cap', cap: 'readFiles' },
  // Gen AI runs on keys Lines pays for: the owner's alone, at any preset.
  genSubmit: { needs: 'owner' },
  genRequest: { needs: 'owner' },
  genUpload: { needs: 'owner' },

  // --- creating sessions: machine scope only, since a session share has no
  //     folder to create in.
  createSession: { needs: 'machine', cap: 'createSessions' },

  // --- the session's lifecycle. Only Full access reaches these.
  archiveSession: { needs: 'session', cap: 'manageSessions' },
  renameSession: { needs: 'session', cap: 'manageSessions' },
  unarchiveSession: { needs: 'session', cap: 'manageSessions' },
  setSessionGroup: { needs: 'session', cap: 'manageSessions' },
  setSessionDesign: { needs: 'session', cap: 'manageSessions' },
  // The owner's own browser running the owner's agent's design calls: a guest
  // tab would draw into the guest's Kubi account, so it never gets the request.
  kubiDesignClaim: { needs: 'owner' },
  // Starts a process on the host that runs the owner's Kubi jobs: the owner's alone.
  kubiRunner: { needs: 'owner' },
  kubiDesignResult: { needs: 'owner' },
  // What the owner has seen: a guest looking at the same document changes nothing.
  designsSeen: { needs: 'owner' },
  // Pictures of the owner's designs, taken in the owner's own desktop app.
  kubiPreview: { needs: 'owner' },
  kubiPreviewShot: { needs: 'owner' },
  // Full access, like the Design pane that sends it: it opens a page of the linked
  // document in the owner's desktop app, and changes nothing on it.
  kubiLooks: { needs: 'session', cap: 'manageSessions' },
  // The sidebar's groups and manual order: part of the owner's settings, but the
  // one part a machine guest who may manage sessions shares and edits with them.
  saveSessionLayout: { needs: 'machine', cap: 'manageSessions' },
  completeSession: { needs: 'session', cap: 'manageSessions' },
  deleteSession: { needs: 'session', cap: 'deleteSessions' },

  // --- owner only, permanently.
  //     A guest must never reshape the host's library, projects, settings,
  //     account or machine.
  saveWorkflow: { needs: 'owner' },
  deleteWorkflow: { needs: 'owner' },
  saveStep: { needs: 'owner' },
  deleteStep: { needs: 'owner' },
  stepVersions: { needs: 'owner' },
  saveRecipe: { needs: 'owner' },
  deleteRecipe: { needs: 'owner' },
  recipeVersions: { needs: 'owner' },
  uploadRecipeImage: { needs: 'owner' },
  // Voice input only fills the composer: whoever may write a prompt may dictate
  // one. A guest whose prompts need approval is still staged when they press
  // Send, so this cannot bypass that. Not session-scoped — nothing in it names a
  // session — and the host's CPU is guarded by the bridge's one-at-a-time queue.
  transcribe: { needs: 'cap', cap: 'prompt' },
  // Writes a 148 MB file into the host's app folder. Owner only, permanently.
  installWhisperModel: { needs: 'owner' },
  // Conversation mode reads answers aloud on the host's Kokoro helper. Nothing is
  // written and no session is named, but it spends the host's CPU, so it takes
  // the same capability as dictating: whoever may prompt may hear the answers.
  speak: { needs: 'cap', cap: 'prompt' },
  speakCancel: { needs: 'cap', cap: 'prompt' },
  ttsStatus: { needs: 'cap', cap: 'prompt' },
  // Writes the Kokoro model into the host's app folder, like installWhisperModel.
  installTtsModel: { needs: 'owner' },
  // Conversation mode's speech stream: the same privilege as dictating — the
  // audio only becomes text, and the text is sent (or staged) as a prompt by the
  // browser through the usual gate. The CPU is the host's, bounded per link.
  voiceStart: { needs: 'cap', cap: 'prompt' },
  voiceAudio: { needs: 'cap', cap: 'prompt' },
  voiceStop: { needs: 'cap', cap: 'prompt' },
  // Writes ~650 MB of models into the host's app folder. Owner only.
  installVoiceModels: { needs: 'owner' },
  // Downloads and unpacks packages (and on Apple Silicon a Python environment)
  // into the host's app folder. Owner only, permanently.
  installVoiceRuntime: { needs: 'owner' },
  // Every connection may subscribe; the handler branches on access. An owner
  // row covers every session on the machine. A guest row is stored apart,
  // carries the socket's reach and is pushed only for sessions inside it, and is
  // dropped when a grant behind it is revoked or changed. The supplied endpoint
  // passes the same push-service allowlist either way.
  registerPush: { needs: 'connection' },
  unregisterPush: { needs: 'connection' },
  // Creates sessions *and* workflows from the owner's library — wider than
  // createSession, so no preset reaches it.
  runRecipe: { needs: 'owner' },
  // Makes synced content runnable on this machine — and, for a signed item,
  // trusts every later change from the machine that signed it. The owner's call.
  trustSyncedItem: { needs: 'owner' },
  // Trusting a machine key runs everything it signs, now and later, without a
  // review — and revoking one is the owner's decision just the same.
  trustSigner: { needs: 'owner' },
  untrustSigner: { needs: 'owner' },
  pickFolder: { needs: 'owner' },
  openProject: { needs: 'owner' },
  closeProject: { needs: 'owner' },
  addProjectRoot: { needs: 'owner' },
  removeProjectRoot: { needs: 'owner' },
  setProjectAppearance: { needs: 'owner' },
  createWorktree: { needs: 'owner' },
  removeWorktree: { needs: 'owner' },
  linkProjectPath: { needs: 'owner' },
  authStartLogin: { needs: 'owner' },
  authCompleteLogin: { needs: 'owner' },
  authLogout: { needs: 'owner' },
  // The host's OpenAI account, exactly as owner-only as their Claude one.
  checkAntigravity: { needs: 'owner' },
  openaiStartLogin: { needs: 'owner' },
  openaiCancelLogin: { needs: 'owner' },
  openaiLogout: { needs: 'owner' },
  // Spends a scarce credit on the host's OpenAI account.
  openaiConsumeResetCredit: { needs: 'owner' },
  saveSettings: { needs: 'owner' },
  // The host's own TypeSafe key, billed to them — owner only.
  setTypesafeKey: { needs: 'owner' },
  clearTypesafeKey: { needs: 'owner' },
  addGuardAllow: { needs: 'owner' },
  removeGuardAllow: { needs: 'owner' },
  reviewGuardAllowlist: { needs: 'owner' },
  // Pulled agent memory is read into every session's prompt on this machine, so
  // deciding to write it is the owner's alone.
  reviewMemory: { needs: 'owner' },
  // MCP connections run third-party code (or ship the host's credentials to a
  // third party) inside every session on this machine — owner only, permanently.
  addMcpConnection: { needs: 'owner' },
  updateMcpConnection: { needs: 'owner' },
  removeMcpConnection: { needs: 'owner' },
  reviewMcpConnections: { needs: 'owner' },
  // Reports the host's configured servers (names, urls, errors), so it is owner
  // only for the same reason the Connections pane itself is.
  mcpServerStatus: { needs: 'owner' },
  // Sends the host's browser to a third party and stores a credential on their
  // machine. Owner only, permanently.
  authorizeMcpConnection: { needs: 'owner' },
  installUpdate: { needs: 'owner' },
  checkForUpdate: { needs: 'owner' },
  // Who may reach this machine at all. Owner only, permanently: a guest who
  // could mint or widen a grant could hand out the host's computer.
  mintGuestGrant: { needs: 'owner' },
  updateGuestGrant: { needs: 'owner' },
  revokeGuestGrant: { needs: 'owner' },
};

/**
 * May this connection send this message? One gate, consulted before any handler
 * runs, denying by default.
 *
 * The refusal text is shown to the guest, so it says which capability is missing
 * rather than a bare "unauthorized" — the commonest real case is a View-only
 * guest trying to prompt, and "you can't do that" with no reason is unhelpable.
 */
export function authorizeMessage(
  msg: ClientMessage,
  access: SocketAccess,
): { ok: true } | { ok: false; reason: string } {
  const rule = MESSAGE_AUTHZ[msg.type];
  // Not classified: deny. Unreachable while the Record above is exhaustive, and
  // the point is that it stays true even if that guarantee is ever weakened.
  if (!rule) return { ok: false, reason: 'That action is not available.' };
  if (access.scope === 'owner') return { ok: true };

  switch (rule.needs) {
    case 'connection':
      return { ok: true };
    case 'owner':
      return { ok: false, reason: 'Only the owner of this machine can do that.' };
    case 'machine':
      if (access.scope !== 'machine') {
        return { ok: false, reason: 'That needs access to the whole machine, not one session.' };
      }
      return access.caps[rule.cap] ? { ok: true } : { ok: false, reason: denial(rule.cap) };
    case 'cap':
      return access.caps[rule.cap] ? { ok: true } : { ok: false, reason: denial(rule.cap) };
    case 'session': {
      const sessionId = (msg as { sessionId?: string }).sessionId;
      if (!sessionId) return { ok: false, reason: 'That action is not available.' };
      // A machine-scope grant covers every session on the machine; a session
      // share covers exactly its list, so a sibling session is refused here.
      if (access.scope === 'session' && !access.sessionIds?.includes(sessionId)) {
        return { ok: false, reason: 'You do not have access to that session.' };
      }
      if (rule.cap && !access.caps[rule.cap]) return { ok: false, reason: denial(rule.cap) };
      return { ok: true };
    }
  }
}

const DENIAL_REASONS: Record<keyof ShareCaps, string> = {
  prompt: 'You have view-only access to this session.',
  promptNeedsApproval: 'Your prompts need the owner’s approval.',
  readFiles: 'You do not have access to files on this machine.',
  interrupt: 'Only a collaborator can stop or retry a turn.',
  approvePermissions: 'Only the owner can answer a permission request here.',
  manageWorkflow: 'Only a collaborator can drive workflow steps.',
  setModel: 'Only a collaborator can change the model.',
  setPermissionMode: 'Changing the permission mode needs Full access.',
  createSessions: 'You cannot create sessions on this machine.',
  manageSessions: 'Archiving or completing a session needs Full access.',
  deleteSessions: 'Deleting a session needs Full access.',
};

const denial = (cap: keyof ShareCaps): string => DENIAL_REASONS[cap];

// ---------------------------------------------------------------------------
// Client -> Server
// ---------------------------------------------------------------------------

export type ClientMessage =
  | {
      type: 'createSession';
      name: string;
      cwd: string;
      model: string;
      permissionMode: PermissionMode;
      /** Seeded from the user's new-session default; absent = provider default. */
      reasoningEffort?: ReasoningEffort;
      workflowId?: string;
      /** A guest's own workflow, every step inline (no `ref` steps), run on the
       *  host without touching its library. Wins over `workflowId`. */
      workflowDef?: WorkflowDef;
      /** Per-run model/effort overrides for `workflowId`'s steps, indexed by step
       *  position. Ignored without a workflow. */
      stepOverrides?: (WorkflowStepOverride | null)[];
      /**
       * Opt-in: cut a fresh worktree+branch off `cwd`'s repo and run the session
       * there. Rides on createSession rather than a message of its own because the
       * session's cwd must *be* the worktree from the first upsert — cwd is
       * identity (project-key anchor, recentDirs, roots, attribution) and is never
       * rewritten. An object, not a boolean, so it can carry an explicit branch.
       */
      worktree?: { branch?: string; baseRef?: string };
    }
  | { type: 'deleteSession'; sessionId: string }
  | {
      type: 'prompt';
      sessionId: string;
      text: string;
      attachments?: PromptAttachment[];
      mentions?: PromptMention[];
      /** Their close-ups are inline pictures; the bridge stores them and keeps where. */
      annotations?: Annotation[];
      /** Pre-expansion draft, kept only if the prompt is queued (see {@link QueuedPrompt.draft}). */
      draft?: MentionValue;
      /**
       * Hold until the running turn settles instead of steering into it. Absent =
       * steer when the bridge can deliver into the live turn, else queue.
       */
      queue?: boolean;
      /**
       * Spoken in conversation mode. The bridge adds the voice addendum (the
       * spoken-summary format) to what the agent receives with this message; the
       * transcript keeps only `text`. Absent = a typed prompt.
       */
      voice?: boolean;
      /** Only read for the coordinator (see {@link SessionMeta.role}): what "this" means to it. */
      onScreen?: OnScreen;
      /**
       * Generation cards are open, and this message answers them: each as the user has it
       * by now, for the agent to read and for the card to be run with afterwards.
       */
      genCards?: { requestId: string; answer: GenDraft }[];
    }
  | { type: 'interrupt'; sessionId: string }
  /** Stop one background task (`taskId`) or, without it, every one the session's
   *  CLI process still owns. Separate from `interrupt`, which only kills the
   *  foreground turn. */
  | { type: 'stopBackgroundTasks'; sessionId: string; taskId?: string }
  | { type: 'retryTurn'; sessionId: string }
  | { type: 'continueTurn'; sessionId: string }
  | { type: 'cancelQueued'; sessionId: string; queuedId: string }
  | {
      type: 'editQueued';
      sessionId: string;
      queuedId: string;
      /** Expanded text, exactly what `prompt` carries. */
      text: string;
      mentions?: PromptMention[];
      /** Pre-expansion draft, so the next edit still has its pills. */
      draft?: MentionValue;
      addAttachments?: PromptAttachment[];
      /** `Attachment.url`s to drop — a delta, so an omitted field cannot wipe the set. */
      removeAttachments?: string[];
      /** The annotations are taken out, all of them. `text` no longer has their words. */
      dropAnnotations?: boolean;
    }
  /** "Send now": lift a queued item out of the queue and deliver it into the
   *  running turn. Names the item, never resends its text — same shape as
   *  cancelQueued. */
  | { type: 'interjectQueued'; sessionId: string; queuedId: string }
  | { type: 'ackSession'; sessionId: string }
  /** Put aside what the session has for the user. `at`: the `activeAt` they saw, so that what came since stays news. */
  | { type: 'markSeen'; sessionId: string; at: number }
  /** Take the session out of the inbox, on every device, until it is put back. */
  | { type: 'setInboxHidden'; sessionId: string; hidden: boolean }
  | { type: 'archiveSession'; sessionId: string }
  /** The user's own title for the session; the bridge trims it and caps it at SESSION_NAME_MAX. */
  | { type: 'renameSession'; sessionId: string; name: string }
  | { type: 'unarchiveSession'; sessionId: string }
  | { type: 'setSessionGroup'; sessionId: string; groupId: string | null }
  /** Link the session's design pane to a Kubi document, or unlink it (null). */
  | { type: 'setSessionDesign'; sessionId: string; design: SessionDesignLink | null }
  /** These of the session's `unseenDesigns` were on screen, or are gone from the document. */
  | { type: 'designsSeen'; sessionId: string; nodeIds: string[] }
  /** Start, stop or ask after Kubi's runner (kubi-connect) for the session's repo. */
  /** `web`: the Kubi origin the pane shows, so the bridge starts the runner that Kubi can see. */
  | { type: 'kubiRunner'; sessionId: string; action: 'start' | 'stop' | 'status' | 'ensure'; web?: string }
  /** This tab can run a relayed design request (its Design pane is up for the session). */
  | { type: 'kubiDesignClaim'; sessionId: string; requestId: string; tabId: string }
  /** What Kubi answered for a request this tab was granted. `data` is checked again on the bridge. */
  | {
      type: 'kubiDesignResult';
      sessionId: string;
      requestId: string;
      tabId: string;
      ok: boolean;
      data?: unknown;
      error?: string;
    }
  /**
   * A phone wants pictures of the session's designs (server/src/kubiPreview.ts):
   * the frames holding `layers`, what the last design turn drew, or with `all`
   * every frame of the page. Pictures already taken after `drawn`, the last design
   * call in the transcript, are answered as they are, unless `refresh`. Answered
   * by `kubiPreviewProgress` and `kubiPreviewResult`.
   */
  | { type: 'kubiPreview'; sessionId: string; drawn: string; layers: string[]; all?: boolean; refresh?: boolean }
  /** The Design worker, running a relayed `preview`, needs its window sized and part of it photographed. */
  | {
      type: 'kubiPreviewShot';
      sessionId: string;
      requestId: string;
      tabId: string;
      /** Echoed in `kubiPreviewShotDone`, which the worker waits for. */
      shotId: string;
      shot: KubiPreviewShot;
    }
  /**
   * A Design pane that cannot run the repo's live components shows this page: have Kubi
   * save how they look now, where they do run (server/src/kubiLooks.ts). Not answered:
   * the pane gets them from Kubi. Only to a bridge with `BridgeInfo.designLooks`.
   */
  | { type: 'kubiLooks'; sessionId: string; pageId: string }
  /** Replace the machine's sidebar layout (see `SessionLayout`); each field present replaces that map. */
  | { type: 'saveSessionLayout'; layout: SessionLayout }
  | { type: 'completeSession'; sessionId: string }
  | { type: 'setModel'; sessionId: string; model: string; modelVersion?: string }
  /**
   * The deliberate way past `setModel`'s cross-provider refusal: drop the
   * conversation this session cannot carry across, then run the new model seeded
   * with a summary of it. Lossy by design — see SessionManager.switchProvider.
   *
   * A message of its own rather than a flag on `setModel`, so the two-step
   * decision stays something only a deliberate caller makes: every other
   * `setModel` call site (notably WorkflowEngine.runStep) relies on that refusal.
   */
  | { type: 'switchProvider'; sessionId: string; model: string; modelVersion?: string }
  /** `null` clears back to the provider's own default. A separate message from
   *  `setModel` because that one carries a cross-provider refusal effort has no
   *  analogue for; it reuses the `setModel` *capability*, since choosing how hard
   *  a session thinks is strictly weaker than choosing what it runs on. */
  | { type: 'setReasoningEffort'; sessionId: string; effort: ReasoningEffort | null }
  /** Replace the run's per-step model/effort overrides. The server applies only
   *  the entries for still-pending steps; running and done steps keep theirs. */
  | {
      type: 'setWorkflowStepOverrides';
      sessionId: string;
      stepOverrides: (WorkflowStepOverride | null)[];
    }
  /** The new-session picker: attach a workflow to a session that has not run
   *  anything yet (swapping any pending one), or `workflowId: null` to go back to
   *  a bare session. Refused once the session has a turn, a started workflow or
   *  a live goal. */
  | {
      type: 'setPendingWorkflow';
      sessionId: string;
      workflowId: string | null;
      /** A guest's own workflow inline, as on `createSession`. Wins over `workflowId`. */
      workflowDef?: WorkflowDef;
      stepOverrides?: (WorkflowStepOverride | null)[];
    }
  /** Take the library's newer content for pending steps of the run's frozen
   *  workflow (see `pendingStepUpdates`). `expected` is the candidate the client
   *  saw; the bridge recomputes its own and applies an entry only when the two
   *  match, so a stale tab or a newer edit drops that entry. */
  | {
      type: 'updateWorkflowSteps';
      sessionId: string;
      updates: { stepIndex: number; expected: WorkflowStep }[];
    }
  | { type: 'setPermissionMode'; sessionId: string; mode: PermissionMode }
  /** Turn Design mode (Plan's Kubi sub-mode) on or off for a plan-mode session. */
  | { type: 'setPlanDesign'; sessionId: string; on: boolean }
  /** Leave Design mode and ask the agent to write the plan for the chosen design. */
  | { type: 'settlePlanDesign'; sessionId: string }
  /** Withdraw a plan-mode "Allow all": covered calls ask again. */
  | { type: 'clearPlanAllowAll'; sessionId: string }
  /** Ask-mode routing answer for the held turn: `accept` switches to the
   *  suggestion first, otherwise the turn is sent on its current settings. */
  | { type: 'routingChoice'; sessionId: string; accept: boolean }
  /** Pause (`true`) or resume (`false`) smart routing for one session. */
  | { type: 'setRoutingPaused'; sessionId: string; paused: boolean }
  | {
      type: 'permissionResponse';
      sessionId: string;
      requestId: string;
      allow: boolean;
      /** Replaces the tool input when allowing (AskUserQuestion answers, sanitized args, ...). */
      updatedInput?: Record<string, unknown>;
      /** Display-only copy of chosen answers for transcript rendering. */
      answers?: Record<string, string>;
      /** Sent to Claude as the reason when allow=false. */
      denyMessage?: string;
      /** Add this request's pattern to the auto-mode guard allowlist. */
      alwaysAllow?: boolean;
      /**
       * Plan-mode Bash only: allow, and record the card's `planRead.prefix` as a
       * plan-mode read so the same command no longer asks.
       */
      allowAsRead?: boolean;
      /**
       * Allow, and stop asking about covered plan-mode calls for the step or the
       * session. Honoured only for a scope in the card's `allowAllOffer`.
       */
      allowAll?: PlanAllowAllScope;
      /**
       * ExitPlanMode only: notes the user attached to passages of the plan. On an
       * approval they ride into the running turn as an interjection; on a deny the
       * server builds the reason from them, ignoring `denyMessage`. Re-validated
       * server-side with `normalizePlanComments` — the client is not trusted.
       */
      planComments?: PlanComment[];
      /**
       * `start_session` card only: how the user chose to start the new session, a
       * workflow by id or `null` for a plain chat. It replaces the agent's own
       * suggestion; the title and prompt stay the ones the card showed. Absent
       * (an older client) keeps the suggestion.
       */
      startWith?: { workflowId: string | null };
      /**
       * `gen_propose` card only: the generation as the user left it on the card. It
       * replaces the agent's proposal, checked against the model's own settings
       * (`normalizeGenAnswer`); anything else in it is dropped. On a deny it is only
       * kept: the card can still be run with it, and `denyMessage` is the user's words
       * alone, which the bridge puts into its own.
       */
      answer?: GenDraft;
    }
  /**
   * Run a generation in a session: from its Gen AI tab, or (`requestId`) from the
   * agent's card after a message had already answered it. `clientKey` is made per
   * press, so the same one never runs twice. Answered by `genSubmitted`.
   */
  | { type: 'genSubmit'; sessionId: string; clientKey: string; requestId?: string; answer: GenDraft }
  /**
   * A Gen AI call to storage, for a window that has no storage address of its own
   * (local development, the desktop app's local window). `/gen/` and `/assets` paths
   * only, and never a file. Answered by `genResponse`.
   */
  | { type: 'genRequest'; reqId: string; method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown }
  /**
   * A file for the asset library, base64, from such a window. At most
   * `GEN_UPLOAD_MAX_BYTES`. Answered by `genResponse`.
   */
  | { type: 'genUpload'; reqId: string; name: string; folder?: string; data: string }
  /**
   * Ask a side question about a pending plan card. Answered by a forked,
   * read-only copy of the conversation; the live turn stays blocked on the card.
   * Re-validated server-side with `normalizePlanChatAsk`.
   */
  | {
      type: 'planChatAsk';
      sessionId: string;
      requestId: string;
      askId: string;
      text: string;
      quote?: string;
    }
  /**
   * Approve the session's latest plan, whether its card still waits or a message
   * has already answered it as "keep planning". Only for a bridge that reports
   * `BridgeInfo.planApproval`. `planComments` as on `permissionResponse`.
   */
  | { type: 'approvePlan'; sessionId: string; requestId: string; planComments?: PlanComment[] }
  /** Abort the in-flight side question on a plan card, if any. */
  | { type: 'planChatCancel'; sessionId: string; requestId: string }
  | { type: 'workflowApprove'; sessionId: string; stepIndex: number }
  | { type: 'workflowPackageControl'; sessionId: string; action: 'inputs'; inputs: Record<string, string[]> }
  | { type: 'workflowPackageControl'; sessionId: string; action: 'pitch'; pitch: 'A' | 'B' | 'C' }
  | { type: 'workflowPackageControl'; sessionId: string; action: 'native' | 'cancel'; token?: string }
  /** Mark the current step done from the stepper, whether it is parked or still running. */
  | { type: 'workflowForceAdvance'; sessionId: string; stepIndex: number }
  /** Run the current step's first turn when an advance landed on it but never queued one. */
  | { type: 'workflowStartStep'; sessionId: string; stepIndex: number }
  | { type: 'workflowRetry'; sessionId: string; stepIndex: number; feedback: string }
  /** Set (or replace, or resume) the session goal — or, on a session with an
   *  unfinished workflow, the current step's goal. Resuming resets `turnsUsed`.
   *  `onMet` only applies to a step goal. */
  | { type: 'setGoal'; sessionId: string; condition: string; maxTurns?: number; onMet?: GoalOnMet }
  | { type: 'clearGoal'; sessionId: string }
  | { type: 'saveWorkflow'; workflow: WorkflowDef; ownerName?: string }
  | { type: 'deleteWorkflow'; workflowId: string }
  /** Save or update a step. Content changes bump the version; `published` shares it instance-wide. Server stamps ownerId. */
  /**
   * `step.untrusted` is honoured in one direction only: a copy of content this
   * machine holds back says so, and stays held back until it is reviewed. It can
   * never clear a mark.
   */
  | { type: 'saveStep'; step: StepContent & { untrusted?: UntrustedMark }; stepId?: string; published: boolean; ownerName?: string }
  /** Remove a step from the library. The owner's own pins keep resolving the immutable versions; another user's stop, as unpublished versions are not served to them. */
  | { type: 'deleteStep'; stepId: string }
  /** Request the full version history of a step (for preview + re-pin). Keys are echoed back. */
  | { type: 'stepVersions'; ownerId: string; stepId: string }
  /** Save or update a recipe. Content changes bump the version; server stamps ownerId and normalizes tags. */
  /**
   * `recipe.untrusted` as for `saveStep`: a copy of someone else's recipe, or of
   * one held back here, arrives held back until reviewed — "Duplicate to my
   * recipes" is not a way past the confirmation their runs require.
   */
  | {
      type: 'saveRecipe';
      recipe: RecipeContent & { untrusted?: UntrustedMark };
      recipeId?: string;
      published: boolean;
      ownerName?: string;
    }
  /** Remove a recipe from the library — an unpublish, mirroring deleteStep; rows stay. */
  | { type: 'deleteRecipe'; recipeId: string }
  /** Request the full version history of a recipe. Keys are echoed back. */
  | { type: 'recipeVersions'; ownerId: string; recipeId: string }
  /** Upload one recipe screenshot; answered with the public URL. `data` is raw base64. */
  | { type: 'uploadRecipeImage'; uploadId: string; name: string; mediaType: string; data: string }
  /** Dictated audio for the bridge's whisper.cpp; answered with `transcription`.
   *  `audio` is raw base64 of a 16 kHz mono WAV, at most VOICE_AUDIO_MAX_BYTES decoded. */
  | {
      type: 'transcribe';
      requestId: string;
      audio: string;
      /** `auto` or an ISO 639-1 code (see VOICE_LANGUAGES). Absent = `auto`. */
      language?: string;
      /** Have whisper translate the speech into English text. */
      translate?: boolean;
      /** A live-preview pass: the bridge refuses it (as a `transcription`
       *  error) instead of queueing it whenever another one is running. */
      interim?: boolean;
      /** Conversation mode's clips: greedy decoding (see server/src/transcribe.ts). */
      fast?: boolean;
    }
  /** Have the bridge download one of WHISPER_MODELS. Progress arrives as
   *  `whisperModelDownload`; completion as a `cliStatus` listing the model. */
  | { type: 'installWhisperModel'; file: WhisperModelFile }
  /** Conversation mode: synthesize `text` on the bridge's Kokoro helper.
   *  Answered with `speakChunk`s (one per sentence) on the asking link only. */
  | { type: 'speak'; id: string; text: string; voice?: string; speed?: number }
  /** Drop one pending/running `speak` (`id`), or every one this link asked for. */
  | { type: 'speakCancel'; id?: string }
  /** Ask for the bridge's TTS status, answered with `ttsStatus`. `warm` also
   *  starts the helper process so the first `speak` does not pay for it. */
  | { type: 'ttsStatus'; warm?: boolean }
  /** Have the bridge download the Kokoro model. Progress arrives as `ttsStatus`. */
  | { type: 'installTtsModel' }
  /**
   * Conversation mode: open a speech stream on the bridge's local pipeline.
   * Audio follows as `voiceAudio`; what is heard comes back as `voiceEvent`s on
   * this link only. `language` and `translate` as for `transcribe`; `pauseMs` is
   * how long a finished-sounding turn may pause before it is sent (Settings).
   */
  | { type: 'voiceStart'; streamId: string; language?: string; translate?: boolean; pauseMs?: number }
  /** Mic audio for an open stream: raw base64 of 16 kHz mono 16-bit LE PCM, in order. */
  | { type: 'voiceAudio'; streamId: string; audio: string }
  | { type: 'voiceStop'; streamId: string }
  /** Download the pipeline's models (owner only). Progress arrives as `voiceStatus`. */
  | { type: 'installVoiceModels' }
  /** Install (or update) the local voice runtime, then its models (owner only).
   *  Progress arrives as `voiceRuntimeStatus`, then `voiceStatus`/`ttsStatus`. */
  | { type: 'installVoiceRuntime' }
  /** Have this bridge Web Push this device's session alerts. Idempotent — an
   *  upsert by `subscription.endpoint` — so the client resends it on every hello. */
  | { type: 'registerPush'; subscription: PushSubscriptionJson; vapid: VapidKeyPair }
  /** Stop pushing to this device. Unknown endpoints are a no-op. */
  | { type: 'unregisterPush'; endpoint: string }
  | {
      type: 'runRecipe';
      /** Correlation id echoed on `recipeRun` — the protocol has none of its own. */
      runId: string;
      /**
       * Ad-hoc selection, order = execution order. A single entry that resolves to
       * a saved bundle is expanded server-side into its members, so the client
       * never flattens (and a stale client can't run a bundle's old membership).
       * One leaf = a plain session; more than one, or a bundle = a synthesized workflow.
       */
      recipes: { ownerId: string; recipeId: string; version?: number }[];
      cwd: string;
      model: string;
      permissionMode: PermissionMode;
      /** Bundle runs only — the name of the workflow that gets created. */
      bundleName?: string;
      /** Bundle runs only: false parks for review between recipes. */
      autoAdvance?: boolean;
      /** Single-leaf only — mutually exclusive with a bundle, which already is a workflow. */
      workflowId?: string;
      /**
       * Required when the run includes someone else's recipe: the prompt of every
       * recipe that will run, in run order, exactly as the run modal showed it.
       * The bridge compares it with its own expansion and refuses on any
       * difference, so a recipe that changed after the user read it does not run.
       */
      confirmedPrompts?: string[];
    }
  /**
   * The owner has seen this synced item's full content and allows it to run
   * here. `digest` echoes the item's `untrusted.digest`; a stale one is refused,
   * so content that changed after the review is not what gets trusted.
   */
  | {
      type: 'trustSyncedItem';
      kind: 'workflow' | 'step' | 'recipe';
      ownerId: string;
      id: string;
      /** Steps and recipes: the version that was reviewed. */
      version?: number;
      digest: string;
    }
  /**
   * Trust another machine's signing key for this account: everything it signs
   * runs here without a review, from now on. `fingerprint` is the one the user
   * compared with that machine's own Settings → Sync; the bridge refuses unless
   * it is this key's, so what gets trusted is what was compared.
   */
  | { type: 'trustSigner'; key: string; fingerprint: string }
  /** Stop trusting a machine key; whatever only it vouched for is held back again. */
  | { type: 'untrustSigner'; key: string }
  /** Live `/context` breakdown for one session (hover-triggered). Echoed back. */
  | { type: 'contextBreakdown'; sessionId: string }
  /** Compact this session's context now (manual compaction). */
  | { type: 'compactContext'; sessionId: string }
  /**
   * Rewind the session to the `kind: 'user'` transcript event at `seq`: everything
   * from that event on is dropped and the CLI conversation is re-pointed at the
   * truncated history.
   *
   * `edit` decides what happens to the rewound prompt itself. True answers with
   * `rewound` so the composer can prefill it for editing and re-sending; false
   * (the default) discards it with the rest of the tail. Neither ever re-submits.
   */
  | { type: 'rewindSession'; sessionId: string; seq: number; edit?: boolean }
  /**
   * Dev bridge only: copy a read-only session (one the installed app runs) into a
   * new session this bridge owns — transcript, attachments and a fork of the CLI
   * conversation — so work can continue here. The source is left untouched.
   * Answered by the new session's `sessionUpsert`, or an `error` on refusal.
   */
  | { type: 'forkLockedSession'; sessionId: string }
  /**
   * `page` absent = the whole transcript in one frame (what older clients send).
   * `page: {}` = the recent tail; `before: S` = the page of events with seq < S;
   * `all` (only with `before`) = everything older than `before` in one frame,
   * for jump targets. Pages are byte-bounded and aligned to `user` turns where
   * possible. An older bridge ignores `page` and answers with the whole file.
   */
  | { type: 'loadTranscript'; sessionId: string; page?: { before?: number; all?: boolean } }
  /**
   * "I am looking at this session" / "my composer has focus". Debounced hard on
   * the client: writeDraft already fires per keystroke and this must not become
   * one frame per character.
   */
  | { type: 'presence'; sessionId: string; viewing: boolean; focused: boolean }
  | { type: 'pickFolder' }
  | { type: 'openProject'; path: string }
  | { type: 'closeProject'; path: string }
  /** Widen a project to span another folder. Two explicit intents rather than
   *  overloading `openProject`, so "new tab" and "new root" never get confused. */
  | { type: 'addProjectRoot'; project: string; path: string }
  | { type: 'removeProjectRoot'; project: string; path: string }
  /** The project's chip in the sidebar. `null` clears a field back to the
   *  folder / neutral; an absent field is left as it is. */
  | { type: 'setProjectAppearance'; project: string; icon?: ProjectIcon | null; color?: ProjectColor | null }
  /** Cut a linked work tree off a project's repo. Two explicit intents, as the
   *  root messages above: creating a checkout and destroying one must never share
   *  a payload shape. */
  | { type: 'createWorktree'; project: string; branch: string; baseRef?: string; path?: string }
  /** `git worktree remove` (its files go with it), plus `git branch -d` when asked.
   *  `force` is the escalation offered only after git has refused once. */
  | { type: 'removeWorktree'; project: string; path: string; deleteBranch?: boolean; force?: boolean }
  /** Manually bind a path to a project key — for a cwd that doesn't exist on this machine. */
  | { type: 'linkProjectPath'; path: string; key: string }
  | { type: 'authStartLogin' }
  | { type: 'authCompleteLogin'; code: string }
  | { type: 'authLogout' }
  /**
   * OpenAI (ChatGPT) account connection, for running sessions on a Codex model.
   *
   * A device-code flow, so there is no completion message to match
   * `authCompleteLogin`: the bridge polls OpenAI itself and announces the result
   * with `openaiAuthStatus`. `openaiCancelLogin` stops that polling — without it
   * an abandoned login would keep a poll loop alive until the device code expired.
   */
  | { type: 'checkAntigravity'; requestId: string }
  | { type: 'openaiStartLogin' }
  | { type: 'openaiCancelLogin' }
  | { type: 'openaiLogout' }
  /** Spend one of the host's OpenAI rate-limit reset credits. Answered with
   *  `openaiResetCreditResult` on the asking connection only. */
  | { type: 'openaiConsumeResetCredit'; reqId: string }
  /** Fresh Clerk token relay (~50s cadence) so the bridge's per-connection token never expires. */
  | { type: 'auth'; token: string }
  /** The sync indicator's "Sync now": flush the outbox and pull, past the pull throttle. */
  | { type: 'syncNow' }
  | { type: 'saveSettings'; settings: UserUiSettings }
  /** Save this user's TypeSafe API key for smart routing, on this machine only.
   *  Write-only: the bridge never sends the key back. */
  | { type: 'setTypesafeKey'; key: string }
  | { type: 'clearTypesafeKey' }
  /** Auto-mode guard allowlist edits. Intent messages, not a whole-list save: the
   *  server also writes entries on its own (permission cards), so a whole-list
   *  payload from a stale tab would clobber them. */
  | { type: 'addGuardAllow'; entry: GuardAllowEntry }
  | { type: 'removeGuardAllow'; entry: GuardAllowEntry }
  /** Resolve a pending remote-divergence review: accept installs it, reject keeps local. */
  | { type: 'reviewGuardAllowlist'; accept: boolean }
  /** Resolve a staged agent-memory pull: accept writes the files, reject keeps
   *  disk as it is and remembers the answer for that exact remote content. */
  | { type: 'reviewMemory'; accept: boolean }
  /**
   * End-to-end encryption, client half. These four are the only client messages
   * the bridge handles *before* it decides what this connection may do, so they
   * are deliberately tiny and carry no authority of their own.
   *
   * `e2eeHello` opens a handshake against the client's pinned key; `e2eeConfirm`
   * completes it. `e2eeEnroll` binds a new device, proving possession of a code
   * the host displayed. `e2eeData` is every other message once the channel is
   * up — its plaintext is an ordinary `ClientMessage`.
   *
   * `gzip` says this client can unpack a compressed `hello` (see the bridge's
   * `e2eeData`). Outside the handshake, so not authenticated: tampering with it
   * can only break the connection.
   */
  | { type: 'e2eeHello'; offer: HandshakeOffer; gzip?: true }
  | { type: 'e2eeConfirm'; confirm: HandshakeConfirm }
  | { type: 'e2eeEnroll'; clientKey: string; proof: string }
  | { type: 'e2eeData'; n: number; d: string }
  /**
   * A guest's admission ticket: the tokens from their invite links' fragments —
   * one per share the host gave them on this machine — sent as the first sealed
   * frame of a guest channel. The bridge minted them (see `mintGuestGrant`) and
   * is the only thing that can redeem them, so a relay that merely *says*
   * someone is a guest gets nowhere. Consumed by the channel gate; it never
   * reaches the message switch as an ordinary message.
   */
  | { type: 'guestGrant'; tokens: string[] }
  /**
   * Host-issued guest grants, minted and managed over the owner's own
   * (encrypted) link. `mintGuestGrant` answers `guestGrantMinted` to this socket
   * only — the token is the invitee's credential and travels in the invite
   * link's fragment, never through storage. `updateGuestGrant` moves a grant's
   * capability ceiling when the owner changes its preset; `revokeGuestGrant`
   * ends it here, whatever the relay or storage later say.
   */
  | {
      type: 'mintGuestGrant';
      requestId: string;
      scope: 'machine' | 'session';
      sessionId?: string;
      preset: SharePreset;
    }
  | { type: 'updateGuestGrant'; guestUserId: string; sessionId?: string | null; preset: SharePreset }
  | { type: 'revokeGuestGrant'; guestUserId?: string; sessionId?: string | null; grantId?: string }
  /**
   * MCP connection edits. Intent messages for the same reason the guard's are:
   * the bridge holds header values the client has never seen, so a whole-list
   * payload from a stale tab would erase them.
   *
   * `headers` carries the secret values for `connection.headerKeys`. It travels
   * client -> bridge only and is written to a local-only file; nothing ever
   * sends one back. `oauthClientSecret`, the secret of `connection.oauth`, goes
   * the same way but ends in the Claude CLI's secure storage; absent or empty
   * keeps the saved one.
   */
  | {
      type: 'addMcpConnection';
      connection: McpConnectionInput;
      headers?: Record<string, string>;
      oauthClientSecret?: string;
    }
  | {
      type: 'updateMcpConnection';
      id: string;
      connection: McpConnectionInput;
      headers?: Record<string, string>;
      oauthClientSecret?: string;
    }
  | { type: 'removeMcpConnection'; id: string }
  | { type: 'reviewMcpConnections'; accept: boolean }
  /**
   * Read how each MCP server is doing in one session; answered by
   * `mcpServerStatus`.
   *
   * `warm: true` permits the bridge to bring the session's query up if it has
   * none, which is the only way to get a real reading for a session that has
   * never run a turn. Sent on an explicit Refresh, never on the pane merely
   * opening — a status read must not spawn a CLI child as a side effect.
   */
  | { type: 'mcpServerStatus'; sessionId: string; warm?: boolean }
  /**
   * Start an OAuth handshake for one MCP server, using `sessionId`'s live query.
   * Answered by `mcpAuthStarted`. The session matters: the CLI process that runs
   * this leg holds the PKCE verifier, so the callback must come back to it.
   */
  | { type: 'authorizeMcpConnection'; sessionId: string; name: string }
  /** Read a workspace file/tree/docs bundle, search files, or fetch an attachment.
   *  `reqId` is echoed on the matching fileResponse. */
  | { type: 'fileRequest'; reqId: string; kind: FileRequestKind; params: FileRequestParams }
  /** Apply a downloaded update now. Ignored while a session is active. */
  | { type: 'installUpdate' }
  /** Ask the desktop shell to check its update feed now. Offered only on `UpdateStatus.canCheck`. */
  | { type: 'checkForUpdate' }
  | { type: 'ping' };

/** One plan rate-limit window (5-hour, weekly, per-model, ...), from Claude's OAuth usage
 *  endpoint or ChatGPT's `/wham/usage`. */
export interface UsageWindow {
  /** Raw key from the API, e.g. 'five_hour' | 'seven_day' | 'seven_day_opus'. */
  id: string;
  /** Percent of the window consumed, 0-100. */
  utilization: number;
  /** ISO timestamp when the window resets, or null if the API omitted it. */
  resetsAt: string | null;
  /**
   * Display label, when the provider names its windows by duration rather than by
   * a stable key. Anthropic's ids are stable, so the client maps them itself and
   * this stays unset; OpenAI reports only `primary`/`secondary` plus a window
   * length, so the label is derived server-side and carried here.
   */
  label?: string;
  /**
   * The provider reports this window but it does not block: the bridge once saw
   * it at or past 100% while usage was still allowed (OpenAI's 5-hour window on
   * plans that only enforce the weekly one, or work carried on by credits). The
   * ring skips it, so the window that can actually stop work drives the chip.
   */
  soft?: boolean;
}

/**
 * Pay-as-you-go headroom beyond a plan's windows: Claude's "extra usage" or
 * OpenAI's credits. Structured numbers only — the client formats them.
 */
export interface UsageCredits {
  enabled: boolean;
  unlimited?: boolean;
  /** Claude extra usage: spent / cap this month, minor units of `currency`. */
  usedMinor?: number;
  limitMinor?: number;
  currency?: string;
  /** Claude extra usage: percent of the monthly cap spent, 0-100. */
  utilization?: number;
  /** OpenAI credits: remaining balance (a string in the API, parsed to a number) and
   *  the backend's rough "messages left" estimates. */
  balance?: number;
  approxLocalMessages?: number;
  approxCloudMessages?: number;
  /** OpenAI: the credits are used up too (`overage_limit_reached`). */
  exhausted?: boolean;
  disabledReason?: string;
}

/** Snapshot of one provider's plan usage (Claude or ChatGPT), polled by the bridge
 *  and mirrored to browsers. Every field past `fetchedAt` is optional, so older
 *  bridges and clients keep working. */
export interface UsageSnapshot {
  windows: UsageWindow[];
  /** ms epoch of the successful fetch (drives the staleness footer). */
  fetchedAt: number;
  /** Plan display name, e.g. "Max 20x", "Pro". Absent when the provider didn't say. */
  plan?: string;
  /** Pay-as-you-go headroom beyond the plan windows. Absent = provider reported none. */
  credits?: UsageCredits;
  /** Provider says the plan limit is hit right now (OpenAI `limit_reached`/`allowed:false`). */
  limitReached?: boolean;
  /** Explicit OpenAI rate_limit.allowed, independent of plan exhaustion. */
  allowed?: boolean;
  /** OpenAI rate-limit reset credits the user holds; absent/0 = none. */
  resetCreditsAvailable?: number;
  /** How many of those can be spent right now — 0 while no limit needs resetting.
   *  Absent from a backend that does not report it. */
  resetCreditsApplicable?: number;
}

/** What redeeming an OpenAI rate-limit reset credit did. The first four are codex's
 *  own `account/rateLimitResetCredit/consume` outcomes; `error` is ours. */
export type ResetCreditOutcome = 'reset' | 'nothingToReset' | 'noCredit' | 'alreadyRedeemed' | 'error';

/** Whether the app is logged in to Claude, plus the account it's using (from the OAuth token response). */
export interface AuthStatus {
  loggedIn: boolean;
  account?: { email?: string; organization?: string };
}

/**
 * What kind of failure took the storage link down. Coarse on purpose: each class
 * gets its own banner wording, and `auth` is the one the bridge waits out rather
 * than reports (an expired Clerk token is not an outage).
 */
export type StorageErrorKind = 'auth' | 'network' | 'timeout' | 'server' | 'client';

/** Bridge -> storage-server link health. `available: false` = the storage server / Supabase is unreachable. */
export interface StorageStatus {
  available: boolean;
  /** Underlying error (Prisma/DB message or transport failure), when known. */
  reason?: string;
  /** Class of the failure that took the link down. Absent while available. */
  kind?: StorageErrorKind;
  /** Epoch ms the outage started, as WorkerStatus.since. Absent while available. */
  since?: number;
  /** Consecutive failed requests in this outage. */
  failures?: number;
  /**
   * What the cloud link is doing, for the sync indicator. `signedOut` = no token
   * to sync with (local window, expired Clerk session) — distinct from healthy,
   * which `available` alone cannot say. Absent on a bridge older than this field.
   * `since` above is the epoch ms this state began, for every state but `ok`.
   */
  cloud?: 'ok' | 'unreachable' | 'signedOut';
  /** Local writes storage has not confirmed yet. Absent on an older bridge. */
  pending?: SyncPending;
  /** Epoch ms of the last request storage accepted. */
  lastSyncedAt?: number;
}

/** Counts of local writes still waiting for storage, by kind. */
export interface SyncPending {
  sessions: number;
  deletes: number;
  workflows: number;
  steps: number;
  recipes: number;
  settings: number;
  memory: number;
}

/** Kinds whose deletes are queued until storage confirms them. */
export type SyncDeleteKind = 'session' | 'workflow' | 'step' | 'recipe';

/** Kinds that are re-pushed whole, so "dirty" is all the outbox has to remember. */
export type SyncDirtyKind = 'workflows' | 'steps' | 'recipes' | 'settings' | 'memory' | 'guard' | 'mcp' | 'projectKeys';

/**
 * The bridge's durable sync outbox (`sync-outbox.json`): every write storage has
 * not confirmed, so an outage or a restart loses none of them. Deletes carry the
 * ms epoch they were issued; whole-blob kinds only need a dirty mark, because
 * the flush re-pushes the current local copy.
 */
export interface SyncOutbox {
  deletes: Record<SyncDeleteKind, Record<string, number>>;
  dirty: Partial<Record<SyncDirtyKind, boolean>>;
}

/**
 * One row of the bridge's `sync-log.jsonl`, written only on a failed request or
 * an availability transition — the happy path costs no IO. Read back by the
 * `syncLog` file request so a user can see (and paste) why sync went down.
 */
export interface SyncLogEntry {
  /** ms epoch. */
  at: number;
  event: 'fail' | 'down' | 'up';
  kind?: StorageErrorKind;
  method?: string;
  /** Request path, query stripped (a `?since=` cursor says nothing useful here). */
  path?: string;
  /** HTTP status, when the server answered at all. */
  status?: number;
  /** Request duration in ms. */
  ms?: number;
  reason?: string;
  /** Consecutive failures counted at the time of the row. */
  failures?: number;
  /** `up` only: how long the outage lasted, ms. */
  downMs?: number;
}

/** Bridge->worker socket health. App-wide: one worker per bridge, not per session. */
export interface WorkerStatus {
  /** false once the socket has been down past WORKER_LOST_MS, or on a protocol mismatch. */
  connected: boolean;
  /** Epoch ms the socket went down. Absent while connected. */
  since?: number;
  /**
   * Present instead of a plain outage when a worker answered on a version this
   * bridge can't speak. The remedy differs (restart the *other* process), so the
   * copy differs.
   */
  mismatch?: { worker: number; bridge: number };
  /**
   * Package version of the connected worker. Absent on a worker too old to
   * report it, and while no worker has said hello. Worth carrying separately
   * from the bridge's own: the worker outlives bridge restarts, so a frozen
   * worker beside a hot bridge is a real (and confusing) state to be able to see.
   */
  version?: string;
}

// ---------------------------------------------------------------------------
// Server -> Client
// ---------------------------------------------------------------------------

/** A user-made sidebar group sessions can be parked in ("For future"). */
export interface SessionGroup {
  id: string;
  name: string;
  /** No alerts or pushes, no project tab dot, never auto-selected. Sessions still run. */
  muted?: boolean;
  /** Its colour in the tab strip and the sidebar. Absent until something is changed (`coloredGroups` picks one). */
  color?: ProjectColor;
}

/**
 * Every group of every project, flattened. Group ids are random UUIDs, so a
 * session's `groupId` resolves without first working out which project key its
 * cwd maps to — a work tree or extra root with no key still finds its group.
 */
/**
 * The sidebar's shape on a machine — groups and manual order — which a machine
 * guest sees and may edit. A slice of `UserUiSettings`; nothing else in the
 * owner's settings ever reaches a guest.
 */
export type SessionLayout = Pick<UserUiSettings, 'sessionGroups' | 'sessionOrder'>;

/** Caps on a layout written by a client, owner or guest. */
const LAYOUT_MAX_PROJECTS = 500;
const LAYOUT_MAX_GROUPS = 100;
const LAYOUT_MAX_NAME = 120;
const LAYOUT_MAX_ORDER = 5000;
const LAYOUT_MAX_ID = 200;

/**
 * The layout fields of `raw`, validated: only well-formed groups and id lists,
 * within the caps above, and only the two layout keys. Undefined for a field
 * that is absent or malformed, so a bad write can never clear what is stored.
 */
export function sanitizeSessionLayout(raw: unknown): SessionLayout {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: SessionLayout = {};
  const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= LAYOUT_MAX_ID;
  const entries = (v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v).slice(0, LAYOUT_MAX_PROJECTS) : null;
  const groups = entries(src.sessionGroups);
  if (groups) {
    out.sessionGroups = {};
    for (const [key, list] of groups) {
      if (!isId(key) || !Array.isArray(list)) continue;
      out.sessionGroups[key] = list
        .slice(0, LAYOUT_MAX_GROUPS)
        .filter((g): g is SessionGroup => !!g && isId(g.id) && typeof g.name === 'string')
        .map((g) => ({
          id: g.id,
          name: g.name.slice(0, LAYOUT_MAX_NAME),
          ...(g.muted === true ? { muted: true } : {}),
          ...(isProjectColor(g.color) ? { color: g.color } : {}),
        }));
    }
  }
  const order = entries(src.sessionOrder);
  if (order) {
    out.sessionOrder = {};
    for (const [key, ids] of order) {
      if (!isId(key) || !Array.isArray(ids)) continue;
      out.sessionOrder[key] = ids.filter(isId).slice(0, LAYOUT_MAX_ORDER);
    }
  }
  return out;
}

export interface ClipSound {
  volume: number;
  muted: boolean;
}

export function allSessionGroups(settings: Pick<UserUiSettings, 'sessionGroups'> | null | undefined): SessionGroup[] {
  return Object.values(settings?.sessionGroups ?? {}).flat();
}

/** Whether the session sits in a muted group. `groups` is the list to resolve `groupId` in. */
export function isSessionMuted(meta: Pick<SessionMeta, 'groupId'>, groups: readonly SessionGroup[] | undefined): boolean {
  if (!meta.groupId || !groups) return false;
  return groups.some((g) => g.id === meta.groupId && g.muted === true);
}

/** How the sidebar orders a session list. */
export type SessionSort = 'status' | 'activity' | 'created' | 'manual';

/** One project's sidebar session preferences; see `UserUiSettings.sessionPrefs`. */
export interface ProjectSessionPrefs {
  sort?: SessionSort;
  /** What the "New session" button starts: '' = a plain session, else a workflow id. */
  newSessionChoice?: string;
  /** Start new sessions in their own git worktree. */
  worktree?: boolean;
  /** What the left sidebar shows: the session list or the project file tree. */
  sidebarMode?: 'sessions' | 'files';
}

/** Per-user UI settings mirrored to the storage server; localStorage stays the offline cache. */
export interface UserUiSettings {
  newSessionDefaults?: {
    model: string;
    permissionMode: PermissionMode;
    /** Seed for a new session's `reasoningEffort`. Absent = provider default. */
    reasoningEffort?: ReasoningEffort;
  };
  /** Legacy browser-wide sidebar mode: the fallback for a project with no `sessionPrefs.sidebarMode`. */
  sidebarMode?: 'sessions' | 'files';
  /**
   * Resume a turn that died with the app instead of waiting for the Continue
   * banner to be clicked. On unless explicitly `false` — absent means enabled,
   * so a fresh install recovers without configuration. Only sessions flagged by
   * the reconcile that just ran are resumed: a flag left over from an earlier
   * crash still needs the click, so a restart can't fan out into a pile of
   * unattended turns.
   */
  autoContinueInterrupted?: boolean;
  /** In plan mode, deny any call not auto-approved as a read instead of asking.
   *  Off unless explicitly `true`. Global, read fresh on every call. */
  planModeRejectWrites?: boolean;
  /** In plan mode, ask Claude Haiku whether a shell command the read-only
   *  classifier can't place only reads, and approve it without a card if so.
   *  Off unless explicitly `true`. Global, read fresh on every call. */
  planModeAiReadCheck?: boolean;
  /**
   * Before raising an allow/deny card in Assist, Manual or Plan mode, ask an AI
   * judge: safe calls are allowed, unsafe ones denied with its reason, anything
   * else still raises the card. Hard-rule calls (always-ask tools, persistent
   * files, credentials, Lines writes, recipe ceilings, codex) never reach it.
   * Off unless explicitly `true`. Global, read fresh on every call.
   */
  aiPermissionJudge?: boolean;
  /** Claude model the AI permission judge runs on. Absent = `claude-sonnet-5-6`. */
  aiPermissionJudgeModel?: string;
  /** Warn a session, and its agent, when another running session edits the same
   *  files. On unless explicitly `false`. Global, read fresh on every overlap. */
  parallelAwareness?: boolean;
  /** Give GPT and Gemini what Claude Code keeps for the user: their rules, notes and own
   *  skills. A project's skills reach every engine either way. On unless explicitly `false`. Global, read fresh on every push. */
  shareClaudeNotes?: boolean;
  /** Offer short replies under the agent's last message when it stops and waits.
   *  On unless explicitly `false`; off also skips the model call. Global, read
   *  fresh on every settle. */
  suggestedReplies?: boolean;
  /** Request short versions of replies and plans and show them first, including
   *  on saved turns. Enabled unless explicitly false. */
  quickReplies?: boolean;
  /** The owner has opened a full reply and seen how to change the preference. */
  quickRepliesHintSeen?: boolean;
  /**
   * Experimental: start every Claude query with
   * `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1`, so the CLI may batch tool calls into
   * one script. Off unless explicitly `true`. Global and read fresh on every
   * push, so it applies the next time a
   * session's worker starts a fresh query. Ignored when the discovered CLI is
   * older than {@link CLAUDE_CODE_MODE_MIN_VERSION}, and never reaches codex.
   */
  claudeCodeMode?: boolean;
  /**
   * Effort plan-mode turns run at, whichever session they belong to. Global for
   * the same reason codex's own equivalent (`plan_mode_reasoning_effort`) is a
   * `config.toml` key rather than a per-thread one, and read fresh on every push
   * and nothing is cached on the session.
   *
   * Absent = plan mode runs at the session's own effort, or the provider's
   * default. A value the session's provider does not offer is ignored.
   */
  planReasoningEffort?: ReasoningEffort;
  /**
   * Per-turn model/effort routing through JEV. Absent or `mode: 'off'` = never
   * routed. One global rule per provider; a workflow step's own `routing`
   * overrides it while that step runs.
   */
  smartRouting?: {
    mode: RoutingMode;
    rules: Partial<Record<ModelProvider, RoutingRule>>;
  };
  alertsEnabled?: boolean;
  alertSound?: string;
  /**
   * Working directories the user has marked as "not one of my projects", so the
   * unlinked-checkout hint stops offering them. Purely a UI dismissal — it never
   * claims an identity for the path, so a real key arriving later still wins.
   */
  dismissedCheckouts?: string[];
  /** Gen AI models the user starred, and the last ones used, newest first. */
  genStars?: string[];
  genRecent?: string[];
  /** How loud the clips of Gen AI play, 0 to 1. */
  clipSound?: ClipSound;
  /**
   * User-made sidebar groups, keyed by project key (path when the project has
   * none). Array order is display order. Sessions join through `groupId`.
   */
  sessionGroups?: Record<string, SessionGroup[]>;
  /**
   * Groups that exist in the tab strip only, whatever the machine or project of the tabs
   * in them. Apart from `sessionGroups`, which guests and the sidebar are shown.
   */
  tabGroups?: SessionGroup[];
  /**
   * Hand-placed sidebar order for the `manual` sort, keyed like `sessionGroups`:
   * session ids, first on top. One list per project spans Active and every group;
   * each section shows its members in this relative order. Archived is not placed.
   */
  sessionOrder?: Record<string, string[]>;
  /**
   * Per-project sidebar session preferences, keyed like `sessionGroups`. A
   * project with no entry (or a missing field) falls back to the legacy
   * browser-wide values, then the built-in defaults.
   */
  sessionPrefs?: Record<string, ProjectSessionPrefs>;
  /** Dictation language: `auto` or an ISO 639-1 code. Absent = `auto`. Per user,
   *  not per machine — a guest dictating into a host's session uses their own. */
  voiceLanguage?: string;
  /** Turn dictation in any language into English text. Absent = off. */
  voiceTranslate?: boolean;
  /**
   * Open session tabs, in strip order, the same on every device of the user's.
   * Written only by a device whose "Sync open tabs across devices" switch is on;
   * absent means this blob says nothing about tabs yet.
   */
  sessionTabs?: SessionTabRef[];
  /**
   * When each closed tab was closed (ms epoch), by tab id: without it a device that
   * still has the tab would bring it back. Goes with `sessionTabs`; kept for 30
   * days, and the 300 newest.
   */
  closedTabs?: Record<string, number>;
  /** ms epoch of the last change — last-write-wins key. */
  updatedAt?: number;
}

/**
 * One open session tab. Name, project and machine are a cache of what the tab
 * last showed: a tab whose machine is unreachable is still drawn — marked
 * offline — from these, and is never dropped for being unreachable.
 */
export interface SessionTabRef {
  id: string;
  /** The session's name when last seen. */
  name?: string;
  /** The project's label (folder name) when last seen. */
  project?: string;
  /** The machine the session runs on — a device id, '' for a direct bridge. */
  deviceId?: string;
  /** The sidebar group the session was last seen in (`SessionMeta.groupId`). */
  groupId?: string;
  /**
   * Where the user put the tab in their own strip, over the session's own group: a group
   * id, or '' for none. Absent follows `groupId`. Never told to the session's machine.
   */
  tabGroup?: string;
  /**
   * Set when the tab is an open file rather than a session: the file's absolute
   * path on `deviceId`'s machine. Its `id` is `file:` + that path, and `name`
   * the file name. Files share the strip with sessions, in one order.
   */
  file?: string;
  /**
   * Set when the tab is a folder of the asset library (its id, or one of the lists
   * every library has: `all`, `starred`, `uploads`), or one asset of it. The tab's
   * `id` is `folder:` or `asset:` + that. On no machine: the library is on the server.
   */
  folder?: string;
  asset?: string;
  /**
   * A preview tab: opened by a plain click, replaced by the next one. At most
   * one per strip, never a file, and never synced. Kept once pinned (⌘-click,
   * double-click, drag, or a prompt sent in it).
   */
  preview?: true;
  /**
   * When the user last opened or moved it (ms epoch). Of two devices' lists the
   * later act on a tab counts, its close included (`UserUiSettings.closedTabs`).
   * Absent on a tab from before this field, and on a preview.
   */
  at?: number;
}

/**
 * Machine-independent project identity, keyed by working directory.
 *
 * A session's `cwd` is an absolute path on the machine that created it, so the
 * same repo checked out at `~/Projects/lines` and `~/Projects/lines-clone` looks
 * like two projects. Each bridge resolves the checkouts it can see to a stable
 * key (`<normalized git remote>#<path within the repo>`) and the map is synced,
 * so every machine can group sessions by repo even for paths it doesn't have.
 * A cwd with no resolvable key is absent here and falls back to path equality.
 */
export type ProjectKeyMap = Record<string, string>;

/**
 * One linked git work tree of a project's repo. A cache of git truth, not the
 * source of it: `git worktree list` is authoritative, and a record whose
 * directory is gone is dropped rather than repaired.
 *
 * An *attribution* path, never a capability root — see `projectPaths`.
 */
export interface WorktreeInfo {
  /** Absolute; unique across the whole projects list. */
  path: string;
  /** Absent when detached. */
  branch?: string;
  /** Display only — what the branch was cut from. */
  baseRef?: string;
  /** Absent when discovered from git rather than created here. */
  createdAt?: number;
  /** Set by auto-per-session, so an orphan is nameable. */
  sessionId?: string;
  /** Only then may removal offer to delete the branch. */
  createdByLines?: true;
}

/**
 * One project tab. `path` stays the project's identity — the tab key, the
 * `activeProject` value, every session's `cwd`, and the project-key anchor — so
 * spanning extra folders changes nothing that is persisted or synced elsewhere.
 *
 * `worktrees` is a third kind of path: attribution without capability. A worktree
 * session shows in this tab, but the worktree is never one of the tab's roots —
 * inheriting them would let the agent write in the parent checkout and undo the
 * isolation the worktree exists for.
 */
export interface Project {
  /** Absolute path; the project's identity — tab key, activeProject, session cwd, project-key anchor. */
  path: string;
  /** Extra absolute roots the agent may also work in. Never contains `path`. */
  extraRoots?: string[];
  /** Linked work trees of this repo. Not roots — see `projectRoots` vs `projectPaths`. */
  worktrees?: WorktreeInfo[];
  /** The sidebar chip's icon, one of PROJECT_ICONS. Absent: the folder. */
  icon?: ProjectIcon;
  /** The sidebar chip's colour, one of PROJECT_COLORS. Absent: neutral. */
  color?: ProjectColor;
}

/** Icons a project's chip may show. Names, not SVG: the client maps each to a glyph. */
export const PROJECT_ICONS = [
  'folder',
  'terminal',
  'code',
  'world',
  'device-mobile',
  'server',
  'database',
  'brush',
  'book',
  'flask',
  'rocket',
  'package',
  'robot',
  'shield',
  'chart',
  'bolt',
] as const;
export type ProjectIcon = (typeof PROJECT_ICONS)[number];

/** Colours a project's chip may take: Mantine palette names. */
export const PROJECT_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink'] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];

export function isProjectIcon(v: unknown): v is ProjectIcon {
  return typeof v === 'string' && (PROJECT_ICONS as readonly string[]).includes(v);
}

export function isProjectColor(v: unknown): v is ProjectColor {
  return typeof v === 'string' && (PROJECT_COLORS as readonly string[]).includes(v);
}

// A machine's rail icon and colour use the same sets: PROJECT_ICONS / PROJECT_COLORS.

/** Largest custom machine logo (SVG text, in characters) storage accepts. */
export const MACHINE_LOGO_MAX = 16 * 1024;

/**
 * Whether `svg` is acceptable as a machine's custom logo. Defence in depth only:
 * the client renders it through `<img>`, where scripts never run and nothing
 * external loads. Rejects anything scriptable or pointing outside the file.
 */
export function isSafeMachineLogo(svg: unknown): svg is string {
  if (typeof svg !== 'string') return false;
  if (svg.length > MACHINE_LOGO_MAX) return false;
  const text = svg.replace(/^\uFEFF/, '').trim();
  // An XML prolog or a comment may come first; the root must still be <svg.
  const body = text.replace(/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*/i, '');
  if (!/^<svg[\s>]/i.test(body)) return false;
  if (/<script/i.test(text) || /<foreignObject/i.test(text)) return false;
  if (/<!ENTITY/i.test(text)) return false;
  if (/\bon[a-z]+\s*=/i.test(text)) return false;
  if (/javascript:/i.test(text)) return false;
  for (const m of text.matchAll(/(?:xlink:)?href\s*=\s*(["'])(.*?)\1/gis)) {
    const ref = m[2].trim();
    if (!ref.startsWith('#') && !/^data:/i.test(ref)) return false;
  }
  // An unquoted href value, or one inside a CSS url(), must be local too.
  if (/(?:xlink:)?href\s*=\s*[^"'\s]/i.test(text)) return false;
  for (const m of text.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) {
    const ref = m[2].trim();
    if (!ref.startsWith('#') && !/^data:/i.test(ref)) return false;
  }
  if (/@import/i.test(text)) return false;
  return true;
}

/** Strip trailing slashes; '/' survives. The one normalizer every root path goes through. */
export function normalizeRootPath(raw: string): string {
  const trimmed = raw.trim();
  const stripped = trimmed.replace(/\/+$/, '');
  return stripped || (trimmed ? '/' : '');
}

/** Every root the project spans, primary first. */
export function projectRoots(p: Project): string[] {
  return [p.path, ...(p.extraRoots ?? [])];
}

/** Every linked work tree path of the project, in record order. */
export function worktreePaths(p: Project): string[] {
  return (p.worktrees ?? []).map((w) => w.path);
}

/**
 * Every path attributed to the project: its roots first, then its work trees.
 *
 * The counterpart to `projectRoots`, and deliberately not a superset of it in
 * meaning. `projectRoots` answers "what may a session here write to" (capability)
 * and must never grow a worktree path. `projectPaths` answers "which tab does
 * this directory belong to" (attribution) — session grouping, tab labels, the
 * unlinked-checkout hint. Never pass this to the guard or to
 * `additionalDirectories`.
 */
export function projectPaths(p: Project): string[] {
  return [...projectRoots(p), ...worktreePaths(p)];
}

/** The project whose work tree `cwd` is, plus that record. */
export function findWorktree(
  projects: Project[],
  cwd: string,
): { project: Project; worktree: WorktreeInfo } | null {
  for (const project of projects) {
    const worktree = (project.worktrees ?? []).find((w) => w.path === cwd);
    if (worktree) return { project, worktree };
  }
  return null;
}

/** The project owning `cwd` — primary match first, then extra-root match. */
export function findProject(projects: Project[], cwd: string): Project | null {
  return (
    projects.find((p) => p.path === cwd) ??
    projects.find((p) => (p.extraRoots ?? []).includes(cwd)) ??
    null
  );
}

/**
 * Roots a session at `cwd` may touch: its project's roots, else `[cwd]`. Never
 * empty — an empty list would make the guard escalate every single file call.
 */
export function rootsForCwd(projects: Project[], cwd: string): string[] {
  // A worktree session is deliberately confined to its own checkout; inheriting the
  // parent's roots would defeat the isolation. `[cwd]` keeps the never-empty rule.
  if (findWorktree(projects, cwd)) return [cwd];
  const project = findProject(projects, cwd);
  return project ? projectRoots(project) : [cwd];
}

/**
 * One synced agent-memory file. The SDK reads memory only off disk, so disk
 * stays the SDK-facing cache and this map is the cross-machine source of truth,
 * merged per-file last-write-wins on the storage server.
 */
export interface MemoryFileEntry {
  content: string; // utf8
  updatedAt: number; // ms epoch from file mtime — per-file LWW
  deleted?: true; // tombstone
}

/**
 * Keys are one of:
 *   "user/CLAUDE.md"                        — user-level memory
 *   "project/<projectKey>/memory/<rel>"     — per-repo auto-memory (machine-independent)
 *   "slug/<slug>/memory/<rel>"              — fallback for a dir with no resolvable key
 */
export type MemoryFileMap = Record<string, MemoryFileEntry>;

/**
 * One pending write a pulled memory blob wants to make to this machine's disk.
 *
 * Agent memory is read into the prompt of every session on the machine, so an
 * unreviewed remote write is prompt injection with a persistence guarantee —
 * `user/CLAUDE.md` in particular. Nothing is written until the user accepts, on
 * the same accept/reject shape the guard allowlist and MCP connections use.
 */
export interface MemoryReviewEntry {
  /** The sync key — see {@link MemoryFileMap} for the three forms. */
  key: string;
  /** Absolute path(s) on this machine the entry would land on. */
  targets: string[];
  change: 'add' | 'update' | 'delete';
  /** Remote content; empty string for a delete. */
  content: string;
  /** What is on disk now, so the modal can show a diff. Absent for an add. */
  local?: string;
  /** Remote mtime, as pulled. Clamped to now on accept — see the syncer. */
  updatedAt: number;
}

/** A pulled memory blob awaiting explicit accept/reject. */
export interface MemoryReview {
  entries: MemoryReviewEntry[];
  /** ms epoch the divergence was first staged; a stable client dedupe key. */
  detectedAt: number;
}

// ---------------------------------------------------------------------------
// Auto-mode guard allowlist
// ---------------------------------------------------------------------------

/** Tools that must always reach the user regardless of guard verdicts. */
export const ALWAYS_ASK_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

const DELETE_WORDS = new Set(['delete', 'destroy', 'erase', 'purge', 'truncate', 'wipe']);

/**
 * True when an MCP tool deletes something, by the name the agent calls it under:
 * `delete_step`, `d1_database_delete`, `deleteIssue`, `drop-collection`.
 */
export function mcpToolDeletes(toolName: string): boolean {
  if (!toolName.startsWith('mcp__')) return false;
  const words = toolName
    .split('__')
    .slice(2)
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  // `drop` only as the verb: `drag_and_drop` deletes nothing.
  return words[0] === 'drop' || words.some((w) => DELETE_WORDS.has(w));
}

/** User-built exception to the auto-mode guard. */
export interface GuardAllowEntry {
  tool: string;
  /** For Bash: command prefix, e.g. "npm run". Absent for every other tool. */
  prefix?: string;
  /**
   * Bash only. 'plan-read' marks the prefix as read-only for plan mode's
   * classifier ("Allow as read" on a plan-mode card). Such an entry never
   * widens the auto-mode guard, and an unscoped entry never counts as a
   * plan-mode read: the two lists answer different questions.
   */
  scope?: 'plan-read';
}

/** The synced form of the allowlist. `updatedAt` only orders writes at the storage row —
 *  divergence detection is a set difference, never a timestamp comparison. */
export interface GuardAllowlistBlob {
  entries: GuardAllowEntry[];
  updatedAt: number;
}

/** A remote allowlist awaiting explicit accept/reject. `entries` is what accept installs verbatim. */
export interface GuardAllowlistReview {
  entries: GuardAllowEntry[];
  /** In remote, not local — would become newly permitted. */
  added: GuardAllowEntry[];
  /** In local, not remote — would stop being permitted. */
  removed: GuardAllowEntry[];
  /** ms epoch the divergence was first staged; a stable client dedupe key. */
  detectedAt: number;
}

export type GuardEntryError =
  | 'empty-tool'
  | 'bad-tool'
  | 'always-ask'
  | 'bash-needs-prefix'
  | 'prefix-chained'
  | 'prefix-too-long';

/** Wide enough for `mcp__server__tool`, narrow enough that a row can't render markup. */
const GUARD_TOOL_RE = /^[A-Za-z][\w.-]{0,127}$/;
const GUARD_PREFIX_MAX_LEN = 200;

/**
 * Canonical form of an allowlist entry, or why it was refused. The single gate
 * every writer runs through — the permission card, the Settings form, the load
 * migration, and remote ingest — so a hand-typed entry can never end up in a
 * shape the guard's matching rules cannot match.
 */
export function normalizeAllowEntry(
  raw: { tool: string; prefix?: string; scope?: string },
): { entry: GuardAllowEntry } | { error: GuardEntryError } {
  // Untrusted callers (disk, a storage row) reach this too, so nothing is assumed.
  const src = (raw ?? {}) as { tool?: unknown; prefix?: unknown; scope?: unknown };
  const tool = typeof src.tool === 'string' ? src.tool.trim() : '';
  if (!tool) return { error: 'empty-tool' };
  if (!GUARD_TOOL_RE.test(tool)) return { error: 'bad-tool' };
  // The guard short-circuits on these *before* consulting the allowlist, so such
  // an entry would be permanently inert — a row that lies about what it does.
  if (ALWAYS_ASK_TOOLS.has(tool)) return { error: 'always-ask' };
  // Dropped rather than rejected: `{ tool }` is the only shape the tool-name
  // branch of the guard compares against.
  if (tool !== 'Bash') return { entry: { tool } };
  const rawPrefix = typeof src.prefix === 'string' ? src.prefix : '';
  // Dead by construction — the guard splits commands on exactly these before matching.
  if (/[|;&\n\r]/.test(rawPrefix)) return { error: 'prefix-chained' };
  // Same whitespace collapse the permission card applies, or `git   status`
  // could never match a real command segment.
  const prefix = rawPrefix.trim().split(/\s+/).filter(Boolean).join(' ');
  if (!prefix) return { error: 'bash-needs-prefix' };
  if (prefix.length > GUARD_PREFIX_MAX_LEN) return { error: 'prefix-too-long' };
  return { entry: src.scope === 'plan-read' ? { tool, prefix, scope: 'plan-read' } : { tool, prefix } };
}

export function sameAllowEntry(a: GuardAllowEntry, b: GuardAllowEntry): boolean {
  return a.tool === b.tool && (a.prefix ?? '') === (b.prefix ?? '') && (a.scope ?? '') === (b.scope ?? '');
}

/** Human-readable row label, e.g. "Bash: npm run" / "WebFetch" / "Bash: node -e (plan-mode read)". */
export function describeAllowEntry(e: GuardAllowEntry): string {
  const label = e.prefix ? `${e.tool}: ${e.prefix}` : e.tool;
  return e.scope === 'plan-read' ? `${label} (plan-mode read)` : label;
}

/** Set difference in both directions — what a remote list would widen and narrow. */
export function diffAllowlists(
  local: GuardAllowEntry[],
  remote: GuardAllowEntry[],
): { added: GuardAllowEntry[]; removed: GuardAllowEntry[] } {
  return {
    added: remote.filter((r) => !local.some((l) => sameAllowEntry(l, r))),
    removed: local.filter((l) => !remote.some((r) => sameAllowEntry(r, l))),
  };
}

// ---------------------------------------------------------------------------
// MCP connections
// ---------------------------------------------------------------------------

export type McpTransport = 'http' | 'sse' | 'stdio';

/**
 * A third-party MCP server the user added from Settings, spliced into every
 * session's query options.
 *
 * `headerKeys` and `envKeys` carry *names* only. Values are credentials (a
 * personal access token is exactly what a header on an HTTP MCP server is for,
 * and an API key exactly what a stdio server's environment is for), so they live
 * in local-only files on the bridge and never reach this shape — which is the
 * shape that is synced to storage and broadcast to browsers. The UI writes a
 * value and never reads one back, like a password field.
 */
export interface McpConnection {
  id: string;
  /** The MCP namespace: tools arrive as `mcp__<name>__<tool>`. */
  name: string;
  transport: McpTransport;
  /** http/sse only. */
  url?: string;
  /** stdio only. */
  command?: string;
  args?: string[];
  /** Names of environment variables whose values are held locally; stdio only. */
  envKeys?: string[];
  /**
   * Which `envKeys` *this* machine holds a value for — names, so a form can say
   * "saved" without ever being sent the value. Set by the bridge only on what it
   * sends its own browsers (hello, the `mcpConnections` broadcast). It is about
   * one machine, so it is never in the synced blob, and it is dropped on the way
   * in: no client or remote row can claim a value this machine does not hold.
   */
  envValuesHeld?: string[];
  /** Names of headers whose values are held locally; http/sse only. */
  headerKeys?: string[];
  /**
   * An OAuth app the user registered with the provider by hand, for servers
   * whose login service does not let clients register themselves; http/sse only,
   * and never beside `headerKeys`. The client ID is public. Its secret is not,
   * and is never here: it goes to the Claude CLI's own secure storage (see
   * server/src/mcpOAuthSecret.ts).
   */
  oauth?: McpOAuthClient;
  /** Per-server tool-call timeout in ms. */
  timeout?: number;
  /** Off keeps the row but ships no tool definitions into any session. */
  enabled: boolean;
}

/** A pre-registered OAuth client. The redirect URI to register is `mcpOAuthRedirectUri(callbackPort)`. */
export interface McpOAuthClient {
  clientId: string;
  /** Local port the Claude CLI listens on for the sign-in redirect. */
  callbackPort: number;
}

/** The CLI's own fallback port, so a redirect URI registered for it by hand works here too. */
export const MCP_OAUTH_DEFAULT_PORT = 3118;

/** The redirect URI the Claude CLI uses with a pre-registered client, verbatim: providers match it exactly. */
export function mcpOAuthRedirectUri(callbackPort: number): string {
  return `http://localhost:${callbackPort}/callback`;
}

/**
 * What a server that refuses self-registration reports, in place of the CLI's
 * raw error. Shared so the web can offer the client ID form next to it.
 */
export const MCP_NEEDS_CLIENT_ID_TEXT =
  'This server needs a client ID from its provider. Add one to this connection, then authorize again.';

/**
 * Credential values per connection id, keyed by name: header values in one
 * local file, stdio env values in another. Never synced, never broadcast.
 */
export type McpConnectionSecrets = Record<string, Record<string, string>>;

/** The synced form — names only, like every other place a connection travels.
 *  `updatedAt` only orders writes at the storage row; divergence detection is a
 *  set difference, never a timestamp comparison. */
export interface McpConnectionsBlob {
  connections: McpConnection[];
  updatedAt: number;
}

/** A remote list awaiting explicit accept/reject. `connections` is what accept installs verbatim. */
export interface McpConnectionsReview {
  connections: McpConnection[];
  /** In remote, not local — would be added or changed. */
  added: McpConnection[];
  /** In local, not remote — would be removed or replaced. */
  removed: McpConnection[];
  /** ms epoch the divergence was first staged; a stable client dedupe key. */
  detectedAt: number;
}

export type McpConnectionError =
  | 'empty-name'
  | 'bad-name'
  | 'reserved-name'
  | 'bad-transport'
  | 'bad-url'
  | 'empty-command'
  | 'bad-header-name'
  | 'too-many-headers'
  | 'bad-timeout'
  | 'bad-client-id'
  | 'bad-callback-port'
  | 'oauth-with-headers';

/**
 * Server names a user connection may not take. `lines` is the in-process
 * workflow-tools server (`LINES_MCP_SERVER` in server/src/mcpWorkflowTools.ts);
 * a connection under that name would shadow every `mcp__lines__*` tool.
 *
 * Duplicated here rather than imported because that module lives on the bridge
 * and pulls the whole bridge graph in with it. `mcpConnections.test.ts` asserts
 * the two agree, so the copy cannot drift.
 */
export const RESERVED_MCP_SERVER_NAMES = ['lines'];

/** MCP namespaces are used verbatim in tool names, so the charset is narrow. */
const MCP_NAME_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const MCP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MCP_HEADER_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MCP_HEADERS_MAX = 10;
/** Anything but `=` and NUL, which no platform allows in a variable name. */
const MCP_ENV_NAME_RE = /^[^=\0]{1,128}$/;
const MCP_CLIENT_ID_MAX = 512;
const MCP_CALLBACK_PORT_MIN = 1024;
const MCP_CALLBACK_PORT_MAX = 65_535;
const MCP_TIMEOUT_MIN = 1000;
const MCP_TIMEOUT_MAX = 600_000;

/** Cap on the stored list, shared by the add gate and the storage route. */
export const MCP_CONNECTIONS_MAX = 50;

/**
 * Whether a stdio env var name is one `normalizeConnection` keeps. It skips any
 * other silently (a row an older build accepted must not be dropped for one), so
 * a form checks first and says why, instead of losing the name on save.
 */
export function isMcpEnvName(name: string): boolean {
  return MCP_ENV_NAME_RE.test(name);
}

/**
 * Unvalidated connection as it arrives from a form, disk, or a storage row.
 *
 * `env` is the one field that may carry values: a stdio connection's
 * environment, on its way *into* the bridge from a client, or from a file or row
 * written before values stopped travelling. `normalizeConnection` keeps only its
 * names; the bridge reads the values off the raw input and stores them locally.
 */
export type McpConnectionInput = {
  id?: string;
  name?: unknown;
  transport?: unknown;
  url?: unknown;
  command?: unknown;
  args?: unknown;
  env?: unknown;
  envKeys?: unknown;
  headerKeys?: unknown;
  oauth?: unknown;
  timeout?: unknown;
  enabled?: unknown;
};

function randomConnectionId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function stringMap(raw: unknown, keyRe?: RegExp): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'string') continue;
    if (keyRe && !keyRe.test(k)) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The two fields of a pre-registered OAuth client, or why they were refused.
 * Copies nothing else, so a secret put here by mistake goes nowhere.
 */
function normalizeOAuthClient(raw: object): McpOAuthClient | { error: McpConnectionError } {
  const src = raw as { clientId?: unknown; callbackPort?: unknown };
  const clientId = (typeof src.clientId === 'string' ? src.clientId : '').trim();
  if (!clientId || clientId.length > MCP_CLIENT_ID_MAX || /[\x00-\x1f\x7f]/.test(clientId)) {
    return { error: 'bad-client-id' };
  }
  const port = src.callbackPort ?? MCP_OAUTH_DEFAULT_PORT;
  if (
    typeof port !== 'number' ||
    !Number.isInteger(port) ||
    port < MCP_CALLBACK_PORT_MIN ||
    port > MCP_CALLBACK_PORT_MAX
  ) {
    return { error: 'bad-callback-port' };
  }
  return { clientId, callbackPort: port };
}

/**
 * Canonical form of a connection, or why it was refused. The single gate every
 * writer runs through — the Settings form, the wire handler, the load migration
 * and remote ingest — so a hand-typed row can never reach the SDK in a shape it
 * cannot build a server from. Mints an id when the input has none, which is how
 * the add path and the client's pre-send check share one function.
 */
export function normalizeConnection(
  raw: McpConnectionInput,
): { connection: McpConnection } | { error: McpConnectionError } {
  const src = (raw ?? {}) as McpConnectionInput;
  const name = (typeof src.name === 'string' ? src.name : '').trim().toLowerCase();
  if (!name) return { error: 'empty-name' };
  if (!MCP_NAME_RE.test(name)) return { error: 'bad-name' };
  if (RESERVED_MCP_SERVER_NAMES.includes(name)) return { error: 'reserved-name' };

  const transport = src.transport;
  if (transport !== 'http' && transport !== 'sse' && transport !== 'stdio') {
    return { error: 'bad-transport' };
  }

  const id = typeof src.id === 'string' && MCP_ID_RE.test(src.id) ? src.id : randomConnectionId();
  const connection: McpConnection = { id, name, transport, enabled: src.enabled !== false };

  if (typeof src.timeout === 'number' && Number.isFinite(src.timeout)) {
    if (src.timeout < MCP_TIMEOUT_MIN || src.timeout > MCP_TIMEOUT_MAX) return { error: 'bad-timeout' };
    connection.timeout = Math.round(src.timeout);
  }

  if (transport === 'stdio') {
    const command = (typeof src.command === 'string' ? src.command : '').trim();
    if (!command) return { error: 'empty-command' };
    connection.command = command;
    if (Array.isArray(src.args)) {
      const args = src.args.filter((a): a is string => typeof a === 'string');
      if (args.length) connection.args = args;
    }
    // Names only, whatever arrived: declared `envKeys`, then the keys of an
    // `env` map. Dropping the values *here* is what keeps them off every shape
    // that travels — the synced blob, a broadcast, a staged review — however the
    // row got in. An odd name is skipped rather than refused, so a row an older
    // build accepted is never dropped wholesale for it.
    const envKeys = new Set<string>();
    if (Array.isArray(src.envKeys)) {
      for (const raw of src.envKeys) {
        if (typeof raw === 'string' && MCP_ENV_NAME_RE.test(raw)) envKeys.add(raw);
      }
    }
    for (const name of Object.keys(stringMap(src.env, MCP_ENV_NAME_RE) ?? {})) envKeys.add(name);
    if (envKeys.size) connection.envKeys = [...envKeys];
    return { connection };
  }

  const url = (typeof src.url === 'string' ? src.url : '').trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: 'bad-url' };
  }
  // Only the two schemes the SDK's HTTP/SSE transports can speak. A `file:` or
  // `javascript:` URL here would be a config that can never connect at best.
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { error: 'bad-url' };
  connection.url = parsed.toString();

  if (Array.isArray(src.headerKeys)) {
    const keys: string[] = [];
    for (const raw of src.headerKeys) {
      if (typeof raw !== 'string') continue;
      const key = raw.trim();
      if (!key) continue;
      if (!MCP_HEADER_RE.test(key)) return { error: 'bad-header-name' };
      if (!keys.includes(key)) keys.push(key);
    }
    if (keys.length > MCP_HEADERS_MAX) return { error: 'too-many-headers' };
    if (keys.length) connection.headerKeys = keys;
  }

  if (src.oauth && typeof src.oauth === 'object' && !Array.isArray(src.oauth)) {
    const oauth = normalizeOAuthClient(src.oauth);
    if ('error' in oauth) return oauth;
    // One or the other: a static `Authorization` header bypasses OAuth, and any
    // header changes the key the CLI files the client secret under.
    if (connection.headerKeys) return { error: 'oauth-with-headers' };
    connection.oauth = oauth;
  }
  return { connection };
}

/**
 * Content equality, ignoring key order — the only comparison divergence
 * detection uses. Ids are minted once and travel with the row, so an edited
 * connection is a remove plus an add in the diff, exactly as a re-typed guard
 * entry is.
 *
 * Credentials compare by name, which is all this shape holds: the values stay in
 * each machine's own files, so a connection that has them here and the same row
 * pulled from a machine without them are one connection, not an edit — anything
 * else would re-open the review on every pull.
 */
export function sameConnection(a: McpConnection, b: McpConnection): boolean {
  const key = (c: McpConnection) =>
    JSON.stringify([
      c.id,
      c.name,
      c.transport,
      c.url ?? '',
      c.command ?? '',
      c.args ?? [],
      [...(c.envKeys ?? [])].sort(),
      [...(c.headerKeys ?? [])].sort(),
      c.timeout ?? 0,
      c.enabled,
      c.oauth?.clientId ?? '',
      c.oauth?.callbackPort ?? 0,
    ]);
  return key(a) === key(b);
}

/** Human-readable row label, e.g. "figma · https://mcp.figma.com/mcp". */
export function describeConnection(c: McpConnection): string {
  return `${c.name} · ${c.transport === 'stdio' ? (c.command ?? '') : (c.url ?? '')}`;
}

/** Set difference in both directions — what a remote list would add and drop. */
export function diffConnections(
  local: McpConnection[],
  remote: McpConnection[],
): { added: McpConnection[]; removed: McpConnection[] } {
  return {
    added: remote.filter((r) => !local.some((l) => sameConnection(l, r))),
    removed: local.filter((l) => !remote.some((r) => sameConnection(r, l))),
  };
}

/**
 * One MCP server's connection state, as the SDK reports it. A trimmed
 * `McpServerStatus`: `serverInfo` and per-tool annotations are dropped, and
 * `tools` becomes names only — everything the Settings pane actually renders.
 */
export interface McpServerStatusInfo {
  name: string;
  status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled';
  error?: string;
  scope?: string;
  tools?: string[];
}

/**
 * An MCP server asking the user for something mid-turn. Only `mode: 'url'` is
 * rendered — that is the SDK's supported OAuth path, where the CLI owns the
 * token exchange and all Lines does is show the link and report accept/decline.
 * A `form` request is declined on the bridge and never reaches a card.
 */
export interface McpElicitation {
  serverName: string;
  message: string;
  mode: 'url';
  url: string;
}

/**
 * How much a proposed MCP server endpoint can be trusted, as assessed on the
 * bridge (see server/src/mcpVetting.ts) before the approval card is raised.
 *
 * Exists because an agent-proposed URL can come from a page the agent read, so
 * the user needs something to judge besides the domain string. Deliberately a
 * check and not a verdict: `known` changes the card's colour and copy and
 * nothing else — the decision is always the user's.
 */
export interface McpVetting {
  level: 'known' | 'unknown' | 'suspicious';
  /** One line, shown under the badge. */
  reason: string;
  /** Where the agent said it found the endpoint (a documentation URL). */
  source?: string;
}

export type ServerMessage =
  /** `bridge` is optional: once the web app is hosted it will meet bridges older
   *  than itself, and an absent field is exactly that case. */
  | {
      type: 'hello';
      bridge?: BridgeInfo;
      /**
       * The user id this bridge stamps its own writes with — the socket's
       * authenticated identity, which is `local` with bridge auth off. Owner
       * connections only (a guest is told nothing account-wide), and the client
       * prefers it over its Clerk id so the two sides cannot disagree about who
       * owns a step. */
      userId?: string;
      sessions: SessionMeta[];
      workflows: WorkflowDef[];
      sharedWorkflows: WorkflowDef[];
      steps: StepDef[];
      sharedSteps: StepDef[];
      pinnedSteps: StepDef[];
      recipes: RecipeDef[];
      sharedRecipes: RecipeDef[];
      recipeStats: Record<string, number>;
      models: ModelOption[];
      recentDirs: string[];
      projects: Project[];
      projectKeys: ProjectKeyMap;
      usage: UsageSnapshot | null;
      /** ChatGPT plan usage. Absent on a bridge older than this field. */
      openaiUsage?: UsageSnapshot | null;
      /** This machine's day-resolution spend ledger. Absent on a bridge older
       *  than this field; `null` for a guest, whose host's spend is none of
       *  their business. */
      spendHistory?: SpendHistoryBlob | null;
      auth: AuthStatus;
      /** The OpenAI (ChatGPT) account, for Codex sessions. Absent on a bridge
       *  older than this field; a guest is told `{ loggedIn: false }`, exactly as
       *  they are told nothing about the host's Claude account. */
      openaiAuth?: AuthStatus;
      antigravity?: {version:string;reason:string};
      storage: StorageStatus;
      worker?: WorkerStatus;
      /**
       * Desktop update state, so a browser opened *after* detection learns about
       * it — `updateStatus` is only pushed on a transition. Owner connections
       * only: a guest must not be nagged to update somebody else's machine.
       */
      update?: UpdateStatus;
      /**
       * The Claude Code CLI this machine runs turns with. Absent on a bridge
       * older than this field, and on a guest connection (like `update`, it
       * describes somebody else's machine). Never carries `path` — see
       * ClaudeCliStatus.
       */
      claudeCli?: ClaudeCliStatus;
      /** The other engine's CLI, on the same terms as `claudeCli` above: owner
       *  only, `path` stripped. Absent from a bridge older than this field. */
      codexCli?: CodexCliStatus;
      /** Voice input's whisper.cpp, `path`s stripped. Sent to guests too — see
       *  WhisperStatus. Absent from a bridge older than this field. */
      whisper?: WhisperStatus;
      /** Conversation mode's Kokoro helper, on the same terms as `whisper`:
       *  sent to guests too, since their answers are spoken on this machine.
       *  Absent from a bridge older than this field. */
      tts?: TtsStatus;
      /** Conversation mode's local speech pipeline, on the same terms as `tts`.
       *  Absent from a bridge older than this field. */
      voice?: VoicePipelineStatus;
      /** The runtime both run on. Owner only: a guest has no button that installs it. */
      voiceRuntime?: VoiceRuntimeStatus;
      /** A model download in progress (or failed), so a reopened pane picks it
       *  up. Owner only, like `update`. */
      whisperModelDownload?: WhisperModelDownload;
      settings?: UserUiSettings | null;
      /** Machine guests only: the owner's sidebar layout, in place of `settings`. */
      sessionLayout?: SessionLayout | null;
      /** Whether this user has a TypeSafe key saved on this machine, so smart
       *  routing can run. Owner only; absent from a bridge older than this field. */
      smartRoutingAvailable?: boolean;
      /** This bridge understands `registerPush`/`unregisterPush` on this link.
       *  Sent to owners and guests (a guest's pushes are scoped to their grant);
       *  absent from a bridge older than this field, which the client then
       *  leaves alone rather than drawing an "action not available" error. */
      pushAvailable?: boolean;
      guardAllowlist?: GuardAllowEntry[];
      guardAllowlistReview?: GuardAllowlistReview | null;
      /** Staged agent-memory writes, read from persisted state like the guard's
       *  review so a pending decision is on screen before the next pull. */
      memoryReview?: MemoryReview | null;
      mcpConnections?: McpConnection[];
      mcpConnectionsReview?: McpConnectionsReview | null;
      /** Owner only: this machine's signing key fingerprint and the machines it trusts. */
      syncSigning?: SyncSigningInfo;
      /**
       * Whether this particular link reaches the bridge from the machine the
       * bridge runs on. Only such a link may drive a host-side native dialog
       * (the Finder folder picker): from anywhere else the dialog opens on a
       * screen nobody is looking at.
       *
       * A property of the *link*, not of the app — a client holds several at
       * once — so it lives beside the machine, not in a global flag. Absent
       * means not local: a bridge older than this field cannot be asked, and
       * a control that opens a window on someone else's desk fails closed.
       */
      local?: boolean;
      /**
       * Whether this link is end-to-end encrypted against a key the machine
       * pinned itself, rather than merely TLS-protected between the browser and
       * a relay the machine has to trust. False on a direct socket (nothing in
       * the middle to distrust) and absent from a bridge older than the field.
       */
      encrypted?: boolean;
      /**
       * Present only on a guest connection, and the client's cue that this is
       * somebody else's machine: what it may do, and whose it is. Absent means
       * the owner's own connection, where everything above is fully populated.
       */
       access?: { scope: ShareScope; caps: ShareCaps; sessionIds?: string[]; ownerProfile: ShareProfile | null; deviceId: string | null };
    }
  | { type: 'projectKeys'; projectKeys: ProjectKeyMap }
  | { type: 'settings'; settings: UserUiSettings }
  /** A machine guest's cut of `settings`: the owner's sidebar layout only. */
  | { type: 'sessionLayout'; layout: SessionLayout }
  /** `hello.smartRoutingAvailable` after a key is saved or removed. Account-wide,
   *  so owner only like `settings`. */
  | { type: 'smartRoutingAvailable'; available: boolean }
  /** The whole auto-mode guard allowlist after any change (card, UI edit, accepted review). */
  | { type: 'guardAllowlist'; entries: GuardAllowEntry[] }
  /** A remote allowlist awaiting the user's accept/reject; null once resolved. */
  | { type: 'guardAllowlistReview'; review: GuardAllowlistReview | null }
  /** Pulled agent-memory writes awaiting the user's accept/reject; null once resolved. */
  | { type: 'memoryReview'; review: MemoryReview | null }
  /**
   * End-to-end encryption, bridge half. `e2eeAccept` answers a handshake,
   * `e2eeReady` says the channel is up (and carries the key the client should
   * now have pinned, for a mismatch check), `e2eeEnrolled` completes an
   * enrollment, and `e2eeError` explains a refusal — an unknown device key, a
   * bad proof, a replayed frame.
   */
  | { type: 'e2eeAccept'; accept: HandshakeAccept }
  | { type: 'e2eeReady'; bridgeKey: string }
  | { type: 'e2eeEnrolled'; bridgeKey: string; proof: string }
  | { type: 'e2eeError'; reason: string }
  /**
   * An encrypted `ServerMessage`. Same envelope as the client's `e2eeData`. With
   * `z`, the plaintext is base64 of the message gzipped: the first frame (`hello`)
   * only, and only to a client that offered `gzip`.
   */
  | { type: 'e2eeData'; n: number; d: string; z?: 1 }
  /**
   * Answer to `mintGuestGrant`, to the asking socket only. `token` goes into the
   * invite link's fragment with `bridgeKey`, which is how the invitee's browser
   * knows which machine key to hold the channel to.
   */
  | {
      type: 'guestGrantMinted';
      requestId: string;
      grantId?: string;
      token?: string;
      bridgeKey?: string;
      error?: string;
    }
  /** The whole MCP connection list after any change. Header *values* are never in it. */
  | { type: 'mcpConnections'; connections: McpConnection[] }
  /** A remote connection list awaiting the user's accept/reject; null once resolved. */
  | { type: 'mcpConnectionsReview'; review: McpConnectionsReview | null }
  /** The machine-trust state changed (or this machine's signing key came into being). */
  | { type: 'syncSigning'; info: SyncSigningInfo }
  /**
   * How each MCP server is doing in one session. Session-bearing so the scoped
   * fan-out delivers it to that session's viewers; `servers` is last-known when
   * no query is live, since the detailed read needs one.
   */
  | { type: 'mcpServerStatus'; sessionId: string; servers: McpServerStatusInfo[] }
  /**
   * The same readings for several sessions at once, after a connection edit was
   * pushed onto every live query.
   *
   * Deliberately keyed by session id inside the payload rather than sent as N
   * `mcpServerStatus` messages: carrying a top-level `sessionId` would make
   * `sessionIdOf` classify it as session-scoped, and the fan-out would hand a
   * session guest the names, errors and statuses of the host's third-party
   * servers. With no `sessionId` field it is account-wide, which is owner-only —
   * the same reasoning that keeps `mcpConnections` account-wide.
   */
  | { type: 'mcpStatuses'; statuses: Record<string, McpServerStatusInfo[]> }
  /**
   * Answer to `authorizeMcpConnection`. Exactly one of the three optional fields
   * is set. `authUrl` is where the user must go; `alreadyAuthorized` means the
   * CLI already holds a token for this server, so there is nothing to visit —
   * a success, not the "no authorization URL" failure it would otherwise read as;
   * `error` means the handshake could not start, including the case where this
   * SDK build no longer exposes the (untyped) OAuth methods at all, which is why
   * the copy is server-supplied rather than a client-side string.
   */
  /**
   * The session's agent called `render_design` / `read_design`: the owner's tabs
   * that show this session at desktop width claim it (`kubiDesignClaim`), and
   * the one the bridge grants (`kubiDesignClaimed`) hands it to its Design pane.
   * Owner-only (see mayReceive): a guest's tab would draw into their own Kubi.
   */
  | { type: 'kubiDesignRequest'; sessionId: string; request: KubiDesignRequest }
  /** The same for a `preview`, which only the desktop app's hidden Design worker claims (web lib/kubiWorker.ts). */
  | { type: 'kubiPreviewRequest'; sessionId: string; request: KubiDesignRequest }
  /** And for a `looks`: a tab from before it would run one as a canvas read. */
  | { type: 'kubiLooksRequest'; sessionId: string; request: KubiDesignRequest }
  /**
   * Kubi's runner for a repo changed (or was asked after). Deliberately no
   * `sessionId`: one runner serves every session of its repo, and without one the
   * fan-out treats this as account-wide, which keeps it from guests.
   * `forSession` says which session asked, so its pane learns its repo's root.
   */
  | { type: 'kubiRunnerStatus'; status: KubiRunnerStatus; forSession?: string; configured?: boolean }
  /** The claim on a relayed request went to the tab with this `tabId`; every other tab drops it. */
  | { type: 'kubiDesignClaimed'; sessionId: string; requestId: string; tabId: string }
  /** The agent stopped waiting (timed out, or the turn ended): drop the request if it has not started. */
  | { type: 'kubiDesignCancel'; sessionId: string; requestId: string }
  /**
   * Pictures of the session's designs are being taken (`kubiPreview`): the Design
   * worker is on its way while `total` is 0, then `done` of `total` are finished.
   * Owner-only, like every message about them (see mayReceive).
   */
  | { type: 'kubiPreviewProgress'; sessionId: string; done: number; total: number }
  /**
   * The pictures there are now, and why there are no newer ones (`problem`).
   * `error` says more, for a problem that has no words of its own.
   */
  | {
      type: 'kubiPreviewResult';
      sessionId: string;
      pictures: KubiPictures | null;
      problem?: KubiPreviewProblem;
      error?: string;
    }
  /** The shell sized or photographed the Design worker's window, or could not: the worker goes on. */
  | { type: 'kubiPreviewShotDone'; sessionId: string; requestId: string; shotId: string; ok: boolean; error?: string }
  | {
      type: 'mcpAuthStarted';
      sessionId: string;
      name: string;
      authUrl?: string;
      /**
       * With `authUrl`: no `mcpAuthCompleted` will follow. The Claude CLI finishes
       * this sign-in itself, and the server already read as connected, so Lines
       * cannot tell when it is done.
       */
      unconfirmed?: boolean;
      alreadyAuthorized?: boolean;
      error?: string;
    }
  /**
   * A connection was saved but its OAuth client could not be stored on the
   * bridge's machine. No `sessionId`, so it counts as account-wide (owner-only).
   */
  | { type: 'mcpConnectionError'; name: string; error: string }
  /** Fired once the browser redirect has been exchanged, with the resulting state. */
  | {
      type: 'mcpAuthCompleted';
      sessionId: string;
      name: string;
      ok: boolean;
      error?: string;
      servers?: McpServerStatusInfo[];
    }
  | { type: 'usage'; usage: UsageSnapshot | null }
  /**
   * One day row of the spend ledger, whole, after a turn added to it. Its own
   * message rather than a field on `usage`: that one is nullable and means "auth
   * is gone", and spend history has nothing to do with plan auth. Sending the
   * whole row rather than the delta makes it an idempotent replace, so a dropped
   * message self-heals on the next turn instead of leaving a permanent gap.
   */
  | { type: 'spendDay'; day: string; spend: ModelSpendMap }
  /**
   * The in-flight turn's estimated spend so far, priced live from its token
   * usage; `null` once the turn settles and the billed figure replaces it.
   * Transient: never persisted, never part of `totalCostUsd`. Its own message
   * rather than a `sessionUpsert` because an upsert bumps the LWW `updatedAt` and
   * writes sessions.json. Session-bearing, so the scoped fan-out delivers it to
   * that session's viewers only.
   */
  | {
      type: 'turnSpend';
      sessionId: string;
      spend: { costUsd: number; tokens: number } | null;
    }
  /** ChatGPT plan usage, the OpenAI mirror of `usage`. A separate message rather
   *  than a provider field, so a client that does not know about it simply never
   *  renders a second chip. */
  | { type: 'openaiUsage'; usage: UsageSnapshot | null }
  | { type: 'authStatus'; auth: AuthStatus }
  | { type: 'storageStatus'; storage: StorageStatus }
  /**
   * Who is watching one session. Session-bearing on purpose: the Phase 1 scoped
   * fan-out then delivers it to exactly that session's viewers and nobody else.
   */
  | { type: 'presence'; sessionId: string; viewers: PresenceViewer[] }
  /** Bridge->worker link health. No sessionId: one worker backs every session. */
  | { type: 'workerStatus'; worker: WorkerStatus }
  | { type: 'authLoginStarted'; authorizeUrl: string }
  | { type: 'authError'; message: string }
  /**
   * OpenAI account state. Deliberately NOT folded into `authStatus`, which is
   * wired to the Claude login modal — reusing it would force-open that modal
   * whenever the OpenAI account was disconnected.
   */
  | { type: 'modelCatalog'; models: ModelOption[] }
  | { type: 'antigravityChecked'; requestId: string; version: string; reason: string }
  | { type: 'agyQuota'; usage: UsageSnapshot }
  | { type: 'openaiAuthStatus'; auth: AuthStatus }
  /** Device-code login: where to go and what to type. Sent to the requesting
   *  socket only, like `authLoginStarted`. */
  | { type: 'openaiLoginStarted'; verificationUrl: string; userCode: string }
  | { type: 'openaiAuthError'; message: string }
  | { type: 'projects'; projects: Project[] }
  | { type: 'sessionUpsert'; session: SessionMeta }
  | { type: 'sessionDeleted'; sessionId: string }
  | { type: 'workflows'; workflows: WorkflowDef[] }
  | { type: 'sharedWorkflows'; workflows: WorkflowDef[] }
  /** This user's own published steps (library heads). */
  | { type: 'steps'; steps: StepDef[] }
  /** Other users' published steps (library) plus any versions this user's workflows pin. */
  | { type: 'sharedSteps'; sharedSteps: StepDef[]; pinnedSteps: StepDef[] }
  /** Version history for one step, newest first. Echoes the request keys so the store can slot it. */
  | { type: 'stepVersions'; ownerId: string; stepId: string; versions: StepDef[] }
  /** This user's own recipe heads. */
  | { type: 'recipes'; recipes: RecipeDef[] }
  /** Other users' published recipe heads — the browsable corpus. */
  | { type: 'sharedRecipes'; sharedRecipes: RecipeDef[] }
  /** Version history for one recipe, newest first. Echoes the request keys. */
  | { type: 'recipeVersions'; ownerId: string; recipeId: string; versions: RecipeDef[] }
  /** Run counts keyed `ownerId/recipeId`. A PARTIAL map — merge it, never replace. */
  | { type: 'recipeStats'; stats: Record<string, number> }
  | { type: 'recipeImageUploaded'; uploadId: string; url: string }
  /** Answer to one `transcribe`, on the asking link only. */
  /** `language`: what whisper detected, when asked for `auto` on a multilingual model. */
  | { type: 'transcription'; requestId: string; text: string; language?: string }
  | { type: 'transcription'; requestId: string; error: string }
  | { type: 'whisperModelDownload'; status: WhisperModelDownload }
  /**
   * One sentence of a `speak`, on the asking link only: raw base64 of 16-bit
   * little-endian mono PCM at `sampleRate`. `last` marks the final chunk; a
   * failure or a cancel ends the request with `last: true` and `error`/no audio.
   */
  | { type: 'speakChunk'; id: string; seq: number; audio: string; sampleRate: number; last: boolean; error?: string }
  /** Answer to `ttsStatus`, and broadcast while the model downloads. */
  | { type: 'ttsStatus'; status: TtsStatus }
  /**
   * What the bridge's speech pipeline heard on a stream, to the asking link only:
   * `speech` when speech starts (talk-over hushes playback), `partial` a caption
   * of the utterance so far, `utterance` the finished turn's text (the turn is
   * over), `discard` an utterance that was only noise, `error` the stream failed
   * (the browser falls back to its own path).
   */
  | {
      type: 'voiceEvent';
      streamId: string;
      event: 'speech' | 'partial' | 'utterance' | 'discard' | 'error';
      text?: string;
      /** The language the utterance was transcribed in, once known. */
      language?: string;
      message?: string;
    }
  /** The speech pipeline's status changed (a download's progress, a failure). */
  | { type: 'voiceStatus'; status: VoicePipelineStatus }
  /** The local voice runtime's install progressed or finished. */
  | { type: 'voiceRuntimeStatus'; status: VoiceRuntimeStatus }
  /** Answer to `runRecipe`, so the client can select the new session deterministically. */
  | { type: 'recipeRun'; runId: string; sessionId: string }
  /** `breakdown: null` = no live query or the control request failed — a state, not an error. */
  | { type: 'contextBreakdown'; sessionId: string; breakdown: ContextBreakdown | null }
  | { type: 'event'; sessionId: string; event: TranscriptEvent }
  /**
   * `page` absent = the response is the complete transcript. Present on a paged
   * answer: `floor` is the file's first seq, `prevSeq` the seq of the last event
   * *not* sent (null when the page reaches the start of the file).
   */
  | {
      type: 'transcript';
      sessionId: string;
      events: TranscriptEvent[];
      page?: { floor: number; prevSeq: number | null };
    }
  /**
   * Answer to a `rewindSession` that asked to edit, on the asking link only: the
   * rewound prompt, for the composer to prefill. The matching
   * `transcriptTruncated` goes to everyone, so a second tab drops the same tail
   * without also being handed the text.
   */
  | { type: 'rewound'; sessionId: string; seq: number; prompt: RewindPrompt }
  /** Everything at or after `seq` is gone from this session's transcript. */
  | { type: 'transcriptTruncated'; sessionId: string; seq: number }
  | { type: 'folderPicked'; path: string | null }
  | { type: 'error'; sessionId?: string; message: string; rejectedPrompt?: Extract<ClientMessage, { type: 'prompt' }> }
  /** Reply to one fileRequest. `status` mirrors the HTTP codes the client already
   *  maps to messages (403/404/413/415); `body` is absent on failure. */
  | { type: 'fileResponse'; reqId: string; status: number; body?: unknown }
  /** Reply to one `genRequest` or `genUpload`, with storage's own status and body. */
  | { type: 'genResponse'; reqId: string; status: number; body?: unknown }
  /** Reply to one `genSubmit`, to the connection that sent it: the run's id, or why there is none. */
  | { type: 'genSubmitted'; sessionId: string; clientKey: string; jobId?: string; error?: string }
  /** An agent has changed the asset library: read it again. */
  | { type: 'genLibraryChanged' }
  /** Reply to one `openaiConsumeResetCredit`, point-to-point. */
  | { type: 'openaiResetCreditResult'; reqId: string; outcome: ResetCreditOutcome; message?: string }
  | { type: 'updateStatus'; status: UpdateStatus }
  /** The machine's CLIs, re-sent when the answer changes — an install taken in
   *  response to "not found" has to reach the UI without a reconnect. Same
   *  `path`-stripped copies `hello` carries. */
  | { type: 'cliStatus'; claudeCli: ClaudeCliStatus; codexCli: CodexCliStatus; whisper?: WhisperStatus }
  | { type: 'pong' };

/** Path fragment shared by both plan directories. Cheap hint only — the server's
 *  permission decisions go through autoGuard's `isPlanPath`, which anchors to the
 *  real directories. Lives here because the web transcript needs the same hint and
 *  cannot import from `server/`. */
export const PLAN_DIR_MARKER = '.claude/plans/';

/** True when a tool's raw file path points inside a plan directory. Separator-insensitive
 *  so Windows backslash paths match too (`path` is not importable in the browser). */
export function isPlanFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  // Earlier versions kept UI mocks in a folder below it: old transcripts still name them, and they are not plans.
  return normalized.includes(PLAN_DIR_MARKER) && !normalized.includes(`${PLAN_DIR_MARKER}mocks/`);
}

/**
 * The `parent_tool_use_id` of an SDK message, when it names one — i.e. the message
 * was produced by a subagent spawned by that `Task` call, not by the main agent.
 * Null for main-agent messages (outbound user messages carry an explicit null).
 */
export function subagentParentId(msg: unknown): string | null {
  const p = (msg as { parent_tool_use_id?: string | null } | null)?.parent_tool_use_id;
  return typeof p === 'string' && p ? p : null;
}

export const DEFAULT_MODELS: ModelOption[] = [
  // `price` is the vendor list rate per 1M tokens — see ModelOption.price for what
  // it is (and is not) used for, and for when to re-check these numbers.
  // `cachedInput` is not a uniform ratio: Anthropic publishes 0.05x of `input`
  // for Opus 5.5 and Sonnet 5.5, 0.025x for Fable 5.2, and 0.1x for the rest.
  // These are the published cache-read rates, not typos. Opus 5.6 and Sonnet 5.6
  // keep the 5.5 input/output prices; their announcement states neither the
  // cache-read rate nor the context window, so both are carried over from 5.5.
  { id: 'claude-opus-5-6', label: 'Opus 5.6', description: 'Careful, strong at vision and front-end', contextWindow: 1_000_000, price: { input: 4, cachedInput: 0.2, output: 20 } },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', description: 'For demanding reasoning and long-horizon agentic work', contextWindow: 1_000_000, price: { input: 8, cachedInput: 0.2, output: 40 } },
  { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6', description: 'Balanced speed and capability', contextWindow: 1_000_000, price: { input: 2, cachedInput: 0.1, output: 10 } },
  // Haiku 5.5 is priced in tiers: these are the ≤100k-token rates. Calls over
  // 100k bill 5x higher ($0.50 input / $0.05 cached / $2.50 output), which a flat
  // ModelPrice cannot express — fine while `price` is only an estimate fallback.
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', description: 'Fastest and cheapest, for lightweight tasks', contextWindow: 1_000_000, price: { input: 0.1, cachedInput: 0.01, output: 0.5 } },
  // OpenAI models run through the `codex` CLI, not the Claude SDK. No
  // contextWindow on any of them — see ModelOption.contextWindow.
  //
  // All four need a ChatGPT sign-in, which is the only OpenAI credential Lines
  // holds. Deliberately omitted: `gpt-5.3-codex-spark` (a research preview gated
  // to ChatGPT Pro, so it would 404 for most accounts), `gpt-5.5`, `gpt-6.2-astra`,
  // `gpt-6-astra` and `gpt-6.1-sol` (previous generation), and `gpt-6-sol` (no
  // longer on the Codex models page, though still on API pricing). `gpt-5.6-terra`
  // was dropped from the Codex picker on 2026-12-02 in favour of `gpt-6.1-terra`;
  // it and the other retired ids resolve through LEGACY_MODEL_MAP. This list
  // mirrors the Claude one in showing current models only.
  //
  // These four are the only prices that are actually read today: OpenAI reports
  // no cost, so their spend is estimated from these (shared/estimateSpend.ts).
  // They are the short-context (≤272K) rates. Longer requests bill about 2x on
  // input and 1.5x on output, which a flat ModelPrice cannot express — same
  // caveat as Haiku above. Gemini's are Google's paid-tier list prices, read on 2027-01-02.
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', description: 'OpenAI — most capable, for complex reasoning and long agentic work', provider: 'openai', price: { input: 8, cachedInput: 0.4, output: 40 } },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', description: 'OpenAI — for complex coding and agentic work', provider: 'openai', price: { input: 2, cachedInput: 0.1, output: 10 } },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', description: 'OpenAI — balanced for everyday work', provider: 'openai', price: { input: 1, cachedInput: 0.05, output: 5 } },
  { id: 'agy:gemini-helium', label: 'Gemini Helium', provider: 'antigravity', autoEffort: 'high', contextWindow: 1048576, description: 'Google Antigravity', price: { input: 1.5, cachedInput: 0.075, output: 7.5 } },
  { id: 'agy:gemini-4-hydrogen', label: 'Gemini Hydrogen', provider: 'antigravity', autoEffort: 'high', contextWindow: 1048576, description: 'Google Antigravity', price: { input: 1.5, cachedInput: 0.075, output: 7.5 } },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', description: 'OpenAI — fastest, for focused high-volume tasks', provider: 'openai', price: { input: 0.1, cachedInput: 0.01, output: 0.5 } },
];

export interface ModelVersion {
  id: string;
  label: string;
  price?: ModelPrice;
  contextWindow?: number;
  reasoningEfforts?: ReasoningEffort[];
  /** See `ModelOption.autoEffort`. */
  autoEffort?: ReasoningEffort;
}

// Previous catalog rates only. Absence of a rate means no estimate.
export const MODEL_HISTORY: Record<string, ModelVersion[]> = {
  'claude-opus-5-6': [
    { id: 'claude-opus-5-5', label: 'Opus 5.5', contextWindow: 1_000_000, price: { input: 4, cachedInput: 0.2, output: 20 } },
  ],
  'claude-fable-5-2': [
    { id: 'claude-fable-5-1', label: 'Fable 5.1', contextWindow: 1_000_000, autoEffort: 'high', price: { input: 10, cachedInput: 0.25, output: 50 } },
  ],
  'claude-sonnet-5-6': [
    { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', contextWindow: 1_000_000, price: { input: 2, cachedInput: 0.1, output: 10 } },
  ],
  'gpt-6.3-astra': [
    { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
    { id: 'gpt-6-astra', label: 'GPT-6 Astra', price: { input: 10, cachedInput: 1, output: 50 } },
  ],
  'gpt-6.2-sol': [
    { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
    { id: 'gpt-6-sol', label: 'GPT-6 Sol', price: { input: 2, cachedInput: 0.2, output: 10 } },
  ],
  'gpt-6.1-terra': [
    { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra', price: { input: 2, cachedInput: 0.2, output: 12 } },
  ],
  'gpt-6-luna': [
    { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna', price: { input: 0.2, cachedInput: 0.02, output: 1.2 } },
  ],
};

export function effectiveModel(meta: Pick<SessionMeta, 'model' | 'modelVersion'>): string {
  return meta.modelVersion ?? resolveModelId(meta.model);
}

const historicalVersions = new Map(Object.values(MODEL_HISTORY).flat().map(version => [version.id, version]));

export function historicalModel(id: string): ModelVersion | undefined {
  return historicalVersions.get(id);
}

export const DEFAULT_MODEL = 'claude-opus-5-6';

/**
 * Maps removed/retired model ids to their logical current replacement. Only
 * explicit, deliberate remaps belong here — unknown ids pass through unchanged
 * so valid dated snapshots of current models are never downgraded.
 *
 * `resolveModelId` looks up exactly once and does not follow chains, so every
 * value must be an id still in DEFAULT_MODELS. When retiring a model, repoint
 * the entries that pointed *at* it too, or they resolve to an unknown id and
 * `priceFor`/`contextWindowFor` silently answer undefined.
 */
export const LEGACY_MODEL_MAP: Record<string, string> = {
  'claude-opus-4-8': 'claude-opus-5-6',
  'claude-opus-5': 'claude-opus-5-6',
  'claude-opus-5-5': 'claude-opus-5-6',
  'claude-sonnet-5': 'claude-sonnet-5-6',
  'claude-sonnet-5-5': 'claude-sonnet-5-6',
  'claude-fable-5': 'claude-fable-5-2',
  'claude-fable-5-1': 'claude-fable-5-2',
  'claude-haiku-4-5': 'claude-haiku-5-5',
  'gpt-5.6-sol': 'gpt-6.2-sol',
  'gpt-5.6-terra': 'gpt-6.1-terra',
  'gpt-5.6-luna': 'gpt-6-luna',
  'gpt-6-sol': 'gpt-6.2-sol',
  'gpt-6-astra': 'gpt-6.3-astra',
};

/** True when `id` is one of the currently offered models. */
export function isKnownModel(id: string): boolean {
  return DEFAULT_MODELS.some((m) => m.id === id);
}

/** The model the AI permission judge runs on when `aiPermissionJudgeModel` is absent. */
export const AI_PERMISSION_JUDGE_DEFAULT_MODEL = 'claude-sonnet-5-6';

/**
 * The AI permission judge's model: the saved one when it is a currently offered
 * Claude model, otherwise the default. The judge runs on a Claude token only.
 */
export function aiPermissionJudgeModel(saved: string | undefined): string {
  const known = saved ? DEFAULT_MODELS.find((m) => m.id === saved) : undefined;
  return known && (known.provider ?? 'anthropic') === 'anthropic' ? known.id : AI_PERMISSION_JUDGE_DEFAULT_MODEL;
}

/** Known ids pass through; otherwise apply the legacy map, else return as-is. */
export function resolveModelId(id: string): string {
  if (isKnownModel(id)) return id;
  return LEGACY_MODEL_MAP[id] ?? id;
}

/**
 * Which vendor's agent a model id runs on. Unknown ids answer `'anthropic'`
 * deliberately: that is what every id meant before OpenAI existed here, so a
 * dated snapshot, a legacy alias or a hand-typed id keeps behaving exactly as it
 * did. An OpenAI model has to be *listed* to be treated as one.
 */
export function providerForModel(id: string): ModelProvider {
  const resolved = resolveModelId(id);
  return DEFAULT_MODELS.find((m) => m.id === resolved || MODEL_HISTORY[m.id]?.some(v => v.id === id))?.provider ?? 'anthropic';
}

/**
 * The effort a turn runs at when nobody chose one, or undefined for a model not listed.
 *
 * GPT and Gemini are sent it: codex's own default is low on its top model. Claude is
 * sent nothing, so that a default of the user's own settings or organization still
 * counts; these are Claude Code's per model (code.claude.com/docs/en/model-config,
 * read on 2027-01-02), and `SessionMeta.autoEffort` is what a session was seen running at.
 */
export function autoEffort(modelId: string): ReasoningEffort | undefined {
  const resolved = resolveModelId(modelId);
  const row = historicalModel(modelId) ?? DEFAULT_MODELS.find((m) => m.id === resolved);
  return row && (row.autoEffort ?? 'medium');
}

/**
 * Context window of `modelId` in tokens, or undefined when the model isn't
 * listed or carries no window. Callers must not guess a denominator from
 * undefined — show raw counts instead.
 */
export function contextWindowFor(modelId: string, models: ModelOption[]): number | undefined {
  const resolved = resolveModelId(modelId);
  return models.find((m) => m.id === resolved)?.contextWindow;
}

/**
 * List price of `modelId`, or undefined when the model isn't listed or carries
 * no price. Resolves a retired id first, exactly as `contextWindowFor` does.
 *
 * Reads `DEFAULT_MODELS` directly rather than taking a list, unlike its sibling:
 * a price is never rendered from a client's copy of the model list — it is only
 * ever applied on the bridge, where this list is the one in force.
 */
export function priceFor(modelId: string): ModelPrice | undefined {
  const resolved = resolveModelId(modelId);
  return DEFAULT_MODELS.find((m) => m.id === resolved)?.price;
}

/**
 * True when the SDK breakdown should be rendered instead of the assistant-usage
 * fallback. Ties go to the summary: it is the source of truth, and both readings
 * are written at the same turn boundary.
 */
export function preferContextSummary(summary?: ContextSummary, usage?: ContextUsage): boolean {
  if (!summary) return false;
  return !usage || summary.at >= usage.at;
}

/**
 * Ring denominator. The SDK's own maxTokens wins whenever a breakdown exists —
 * it already accounts for 1M-context betas and the CLI's reserves, so mixing in
 * the hardcoded table would make our percentage disagree with `/context`.
 */
export function contextDenominator(
  summary: ContextSummary | undefined,
  modelId: string,
  models: ModelOption[],
  /** The last measured reading, which may carry a provider-reported window. */
  usage?: ContextUsage,
  modelVersion?: string,
): number | undefined {
  // A window the provider reported beats one from our own table: it came from the
  // engine that produced the numerator.
  return summary?.maxTokens ?? usage?.maxTokens ?? (modelId === modelVersion
    ? historicalModel(modelId)?.contextWindow
    : contextWindowFor(modelId, models));
}

/** Percent of the window at which the UI starts warning about the context filling up. */
export const CONTEXT_WARN_PCT = 80;

/**
 * Tokens currently in context, from the freshest source available. A compaction
 * that landed *after* the last turn's reading wins: the readings describe the
 * conversation that was just summarized away, so without this the ring keeps
 * showing the pre-compaction number until the next turn reports — which is
 * exactly what a CLI auto-compaction does to us.
 *
 * `fromCompaction` tells the caller the number came from compact_metadata rather
 * than from a measured turn, so it can be labelled as such.
 */
export function effectiveContextTokens(
  meta: Pick<SessionMeta, 'contextSummary' | 'contextUsage' | 'contextCompact'>,
): { used: number; fromCompaction: boolean } | undefined {
  const { contextSummary: summary, contextUsage: usage, contextCompact: compact } = meta;
  const base = preferContextSummary(summary, usage)
    ? { used: summary!.totalTokens, at: summary!.at }
    : usage
      ? {
          used:
            usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens + usage.outputTokens,
          at: usage.at,
        }
      : undefined;
  if (compact?.ok && compact.postTokens != null && (!base || compact.at > base.at)) {
    return { used: compact.postTokens, fromCompaction: true };
  }
  return base ? { used: base.used, fromCompaction: false } : undefined;
}

export type ContextCompactBlockCode =
  | 'turn-running'
  | 'step-advancing'
  | 'no-session'
  | 'no-reading'
  | 'unsupported';

/** Why compaction can't run right now — `reason` goes straight into a tooltip. */
export interface ContextCompactBlockInfo {
  code: ContextCompactBlockCode;
  reason: string;
}

const NOTHING_TO_COMPACT = "Send a message first — there's nothing to compact yet.";

/**
 * The single predicate behind the manual-compaction gate: the server guard, the
 * Compact now button's `disabled`, and its tooltip all read this, so a disabled
 * button can always say *why*. Returns null when compaction is allowed.
 *
 * Order is transient-first: a session that is merely busy shouldn't be reported
 * as permanently unsupported.
 */
export function contextCompactBlock(
  meta: Pick<
    SessionMeta,
    | 'status'
    | 'claudeSessionId'
    | 'codexThreadId'
    | 'antigravitySessionId'
    | 'contextSummary'
    | 'contextUsage'
    | 'contextCompact'
    | 'workflow'
  >,
): ContextCompactBlockInfo | null {
  if (meta.status === 'running' || meta.status === 'waiting-permission') {
    return { code: 'turn-running', reason: 'Finish the current turn first.' };
  }
  // A step parked at waiting-approval compacts fine: every hand-off reads the
  // on-disk transcript (withoutCompactSpans), never the CLI's live context, and the
  // park is put back when the compaction settles (see sessions.compactContext). A
  // *live advance* is the real conflict — it is consolidating the step's output and
  // is about to prompt the next step, which a compaction would race.
  if (meta.workflow?.advancing) {
    return {
      code: 'step-advancing',
      reason: "This step's output is being wrapped up — try again in a moment.",
    };
  }
  // A session that never ran has no conversation to compact — on either provider.
  // (Claude's query is created lazily, so '/compact' would spawn a fresh one with
  // `resume: undefined` and compact nothing; codex has no thread to name.)
  if (!meta.claudeSessionId && !meta.codexThreadId && !meta.antigravitySessionId) {
    return { code: 'no-session', reason: NOTHING_TO_COMPACT };
  }
  if (!effectiveContextTokens(meta)) return { code: 'no-reading', reason: NOTHING_TO_COMPACT };
  if (meta.contextCompact?.ok === false) {
    const why = meta.contextCompact.error;
    return {
      code: 'unsupported',
      reason: why
        ? `Compaction isn't available in this session — ${why}`
        : "Compaction isn't available in this session.",
    };
  }
  return null;
}

/** Server-side guard form of {@link contextCompactBlock}. */
export function canCompactContext(
  meta: Parameters<typeof contextCompactBlock>[0],
): boolean {
  return contextCompactBlock(meta) === null;
}

/**
 * The prompt a rewind hands back for the composer to prefill. Attachments are
 * rehydrated from disk exactly as a retry rehydrates them.
 *
 * `text` is the expanded form that was sent. The composer takes the block behind the
 * typed words apart again, and with `mentions` finds the pills in them (web/src/lib/promptDraft.ts).
 */
export interface RewindPrompt {
  text: string;
  mentions?: PromptMention[];
  /** With their close-ups inline again. */
  annotations?: Annotation[];
  attachments: PromptAttachment[];
}

export type RewindBlockCode = 'turn-running' | 'no-session' | 'no-message' | 'fork-failed';

/** Why a rewind can't run — `reason` goes straight into a tooltip or an error toast. */
export interface RewindBlockInfo {
  code: RewindBlockCode;
  reason: string;
}

/**
 * The single predicate behind the rewind gate, in the same shape as
 * {@link contextCompactBlock}: the server guard, the transcript affordance's
 * `disabled` and its tooltip all read this. Returns null when a rewind is allowed.
 *
 * The two block codes it cannot decide from the meta alone — `no-message` (the
 * seq is not a `'user'` event) and `fork-failed` — are raised by the server.
 *
 * A started workflow is deliberately NOT a blocker: changing your mind halfway
 * through a workflow is a main reason to rewind. The engine rolls its own step
 * bookkeeping back to whatever the truncated transcript still shows
 * (WorkflowEngine.rollbackToTranscript) and parks the session on that step.
 */
export function rewindBlock(
  meta: Pick<SessionMeta, 'status' | 'claudeSessionId' | 'codexThreadId' | 'antigravitySessionId' | 'workflow'>,
): RewindBlockInfo | null {
  // Only a *live* turn, exactly as contextCompactBlock decides it. Deliberately
  // not isSessionActive, which also folds in 'waiting-approval': a session parked
  // for approval has already settled its turn, and reporting it as "finish the
  // current turn first" made the affordance look permanently broken.
  if (meta.status === 'running' || meta.status === 'waiting-permission') {
    return { code: 'turn-running', reason: 'Finish the current turn first.' };
  }
  // No conversation to re-point at a truncated history until a turn has actually
  // run — on either provider. (Claude's query is created lazily; codex has no
  // thread to fork.)
  if (!meta.claudeSessionId && !meta.codexThreadId && !meta.antigravitySessionId) {
    return { code: 'no-session', reason: "Send a message first — there's nothing to rewind yet." };
  }
  return null;
}

export type ProviderSwitchBlockCode =
  | 'step-advancing'
  | 'advance-pending'
  | 'queued'
  /** Raised by the server only — see {@link providerSwitchBlock}. */
  | 'no-session'
  /** The target provider's CLI is missing or too old on this machine. */
  | 'cli-missing'
  | 'not-connected'
  | 'denied'
  | 'switching'
  /** The live turn was stopped but never settled, so nothing was switched. */
  | 'turn-running';

/** Why a provider switch can't run — `reason` goes into a tooltip or an error toast. */
export interface ProviderSwitchBlockInfo {
  code: ProviderSwitchBlockCode;
  reason: string;
}

/**
 * The single predicate behind the provider-switch gate, in the same shape as
 * {@link rewindBlock}: the server guard, the composer's disabled model options
 * and their tooltips all read this. Returns null when the switch is allowed.
 *
 * Deliberately says nothing about a *live turn*, unlike rewindBlock: a running
 * turn is stopped and then switched (see SessionManager.switchProvider), so
 * refusing here would hide the affordance from the state people most often ask
 * from. `turn-running` survives as a code, raised by the server alone, for the
 * one case it cannot handle — a stop the worker never acknowledges.
 *
 * Nor does it refuse a workflow session outright any more. What it cannot decide
 * and the server raises instead: whether the target provider's CLI is installed
 * on the machine (`cli-missing`), whether that provider has a connected account
 * (that needs OpenaiAuthManager, which `shared/` may not import —
 * `not-connected`), whether the caller holds the `setModel` capability
 * (`denied`), whether a switch is already running (`switching`), and whether the
 * stop settled (`turn-running`).
 *
 * Note this says nothing about *whether* the session has run: a switch before
 * the first turn is an ordinary `setModel` and never comes through here.
 */
export function providerSwitchBlock(
  meta: Pick<SessionMeta, 'workflow' | 'queued'>,
): ProviderSwitchBlockInfo | null {
  // The one workflow state with nothing to interrupt and no way to wait: the
  // step's output is being consolidated on the bridge and the next step is about
  // to be prompted. Same refusal contextCompactBlock makes, for the same reason.
  if (meta.workflow?.advancing) {
    return {
      code: 'step-advancing',
      reason: "This step's output is being wrapped up — try again in a moment.",
    };
  }
  // A force-advance or an approved plan is already waiting on this turn to
  // settle. Stopping it ourselves would consume that pending advance in a way
  // nobody asked for, so the switch waits for it instead.
  if (meta.workflow?.advanceOnComplete) {
    return {
      code: 'advance-pending',
      reason: 'This step is finishing and the workflow is about to move on — try again in a moment.',
    };
  }
  // Those prompts were written against the conversation that is about to be
  // dropped; replaying them at the new provider with no acknowledgement is worse
  // than asking for them to be sent or cancelled first.
  if (meta.queued?.length) {
    return {
      code: 'queued',
      reason: 'Send or cancel the queued messages first — they were written for this conversation.',
    };
  }
  return null;
}

/**
 * Per-model spend helpers, re-exported so callers get them alongside
 * `ModelSpendMap`. Safe above the cycle-sensitive block below: `usageByModel.ts`
 * imports only types from here, so nothing of ours is read at its top level.
 */
export {
  addSpend,
  dayKey,
  foldDays,
  mergeSpend,
  periodBounds,
  periodLabel,
  shiftPeriod,
  sortedSpend,
  type Granularity,
  type PeriodBounds,
} from './usageByModel.ts';

/**
 * How a `result` message's cumulative cost becomes one turn's spend, re-exported
 * beside the totals it feeds. Safe above the cycle-sensitive block below:
 * `resultSpend.ts` imports nothing at all.
 */
export {
  billRun,
  CostLineage,
  foldResultSpend,
  type ModelSpendDelta,
  type ResultSpend,
  type ResultSpendPayload,
} from './resultSpend.ts';

/**
 * Timestamp display, re-exported for the same reason: it formats the
 * `createdAt`/`updatedAt` fields declared here. Safe above the cycle-sensitive
 * block below — `formatTime.ts` imports nothing at all.
 */
export { formatTimestamp } from './formatTime.ts';

/**
 * Per-provider capability table, re-exported alongside `ModelProvider` so a call
 * site gets the question and the answer from one import. Safe above the
 * cycle-sensitive block below: `./providers.ts` imports only a type from here.
 */
export * from './providers.ts';

/**
 * Codex event shapes and their normalization into Claude SDK messages,
 * re-exported so callers reach them the same way they reach everything else in
 * this package. Safe above the cycle-sensitive block below: `./codex.ts` imports
 * only `./shellCommand.ts`, which imports nothing, so nothing of ours is read at
 * their top level.
 */
export * from './codex.ts';
export * from './shellCommand.ts';

/**
 * The end-to-end encryption layer, re-exported beside the wire messages that
 * carry it. Safe above the cycle-sensitive block below: `./e2ee.ts` imports
 * nothing at all — it is WebCrypto and this file's own message shapes only by
 * convention, never by import.
 */
export * from './e2ee.ts';

/**
 * The "What's new" notes and the version compare they rest on. Safe above the
 * cycle-sensitive block below: `./changelog.ts` imports nothing at all.
 */
export * from './changelog.ts';

/**
 * Newer content for a running session's pending workflow steps, shared by the
 * stepper that offers it and the bridge that applies it. Safe above the
 * cycle-sensitive block below: `./stepUpdates.ts` imports only types from here.
 */
export * from './stepUpdates.ts';
export * from './voiceTurn.ts';

/** Quick view: the short version of a reply. `./quickReply.ts` imports nothing. */
export * from './quickReply.ts';

/** The record of closed session tabs. `./sessionTabs.ts` imports only types from here. */
export * from './sessionTabs.ts';

/** The Kubi design pane's link and guard shapes. `./kubiDesign.ts` imports nothing. */
export * from './kubiDesign.ts';

/** Gen AI: models, drafts, prices, jobs and assets. `./genAi.ts` imports nothing. */
export * from './genAi.ts';

/** What a user draws on a design or a picture to say what to change. `./annotations.ts` imports nothing. */
export * from './annotations.ts';

/** A sent prompt taken apart: what was typed, and the block behind it. `./promptText.ts` imports nothing. */
export * from './promptText.ts';

/**
 * The estimator that stands in for a provider-reported cost, re-exported beside
 * the price table it reads. `./estimateSpend.ts` imports back from here, so the
 * two form a cycle — safe for the same reason `./workflowValidation.ts` below is:
 * it reads our bindings inside function bodies only, never at its own top level,
 * and this statement runs after `priceFor` and `DEFAULT_MODELS` are initialized.
 */
export {
  estimateClaudeCallUsd,
  estimateSpendUsd,
  hasEstimatedSpend,
  type ClaudeCallUsage,
  type EstimateUsage,
} from './estimateSpend.ts';

/**
 * Workflow/step validation, re-exported so a caller gets the rules from the same
 * module as the types they validate.
 *
 * MUST STAY THE LAST STATEMENT IN THIS FILE. `./workflowValidation.ts` imports
 * back from here, so the two form a cycle, and it is only safe because (1) that
 * module reads our bindings inside function bodies only, never at its own top
 * level, and (2) this re-export runs after every other top-level binding here is
 * initialized. Moving it up, or hoisting a top-level read over there, brings back
 * a TDZ failure that shows up only for whichever module happens to be imported
 * first.
 */
export {
  formatWorkflowIssues,
  GOAL_CONDITION_MAX,
  MAX_WORKFLOW_NAME_LEN,
  OUTPUT_NAME_HINT,
  OUTPUT_NAME_RE,
  sanitizeStepGoal,
  sanitizeStepOverrides,
  validateRoutingRule,
  validateStepContent,
  validateWorkflow,
  type StepForValidation,
  type ValidateOptions,
  type WorkflowIssue,
  type WorkflowIssueField,
} from './workflowValidation.ts';
