import { useEffect, useId, useState } from 'react';
import { Badge, Button, CopyButton, Progress, SegmentedControl, Select, Tooltip } from '@mantine/core';
import { IconCheck, IconCopy, IconDownload } from '@tabler/icons-react';
import {
  CONVERSATION_PAUSES,
  TTS_DEFAULT_VOICE,
  TTS_SPEEDS,
  VOICE_LANGUAGES,
  voiceModelReady,
  WHISPER_INSTALL_COMMAND,
  WHISPER_MODEL_DIR_HINT,
  whisperModelFor,
} from '@lines/shared';
import type { WhisperStatus } from '@lines/shared';
import { useStore } from '../store';
import { requestTtsStatus, send } from '../ws';
import type { ChecklistMode } from '../lib/speechSelector';
import { VersionRow } from './UpdatesSection';
import { SettingsGroup, SettingsRow, SettingsSwitchRow } from './SettingsLayout';

/**
 * Settings -> Voice input: the dictation language (which decides the model),
 * translation, and everything the machine needs for it — the whisper.cpp
 * binary and the one model that language uses, downloaded by the bridge.
 *
 * Host-only like Updates: it reads this machine's install and writes the
 * owner's settings, both of which the bridge refuses to a guest.
 */
export function VoiceSection() {
  const languageId = useId();
  const whisper = useStore((s) => s.whisper);
  const modelDownload = useStore((s) => s.whisperModelDownload);
  const downloading = modelDownload?.state === 'downloading' ? modelDownload : null;
  const voiceLanguage = useStore((s) => s.voiceLanguage);
  const setVoiceLanguage = useStore((s) => s.setVoiceLanguage);
  const voiceTranslate = useStore((s) => s.voiceTranslate);
  const setVoiceTranslate = useStore((s) => s.setVoiceTranslate);
  const model = whisperModelFor(voiceLanguage);
  // Installed, or covered anyway: the multilingual model handles English too.
  const modelReady = voiceModelReady(whisper?.models ?? [], voiceLanguage);
  /**
   * Clicked, and the bridge has not answered yet. A bridge that refuses the
   * message (one running older code does) answers with a generic `error` that
   * lands in the sidebar, not here — so without this the button just does
   * nothing. Cleared by the first `whisperModelDownload` push.
   */
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  const [unanswered, setUnanswered] = useState(false);
  useEffect(() => {
    setRequestedAt(null);
    setUnanswered(false);
  }, [modelDownload]);
  useEffect(() => {
    if (requestedAt === null) return;
    const timer = setTimeout(() => setUnanswered(true), 5_000);
    return () => clearTimeout(timer);
  }, [requestedAt]);
  const downloadError = unanswered
    ? 'The bridge did not start the download — it may be running older code. Restart it and try again.'
    : modelDownload?.state === 'error' && modelDownload.file === model.file
      ? modelDownload.message
      : null;
  const whisperCommand = whisper?.state === 'outdated' ? 'brew upgrade whisper-cpp' : WHISPER_INSTALL_COMMAND;

  return (
    <>
      <SettingsGroup title="Dictation">
        <SettingsRow
          label="Dictation language"
          description="Decides the model: English uses a small English-only one, anything else the full multilingual one."
          htmlFor={languageId}
          controlWidth={220}
          control={
            <Select
              id={languageId}
              size="xs"
              data={VOICE_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
              value={voiceLanguage}
              onChange={(v) => v && setVoiceLanguage(v)}
              allowDeselect={false}
              searchable
            />
          }
        />
        {voiceLanguage !== 'en' && (
          <SettingsSwitchRow
            label="Translate to English"
            description="Get the prompt in English whatever language you speak."
            checked={voiceTranslate}
            onChange={setVoiceTranslate}
          />
        )}
      </SettingsGroup>
      <ConversationSettingsGroup />
      <SettingsGroup title="On this machine">
        {/* The desktop app ships the binary, so the usual fix is the model —
            which the bridge downloads itself, from the row below. */}
        <VersionRow
          name="whisper.cpp"
          version={whisper?.version}
          detail={whisper ? `minimum ${whisper.minVersion}` : undefined}
          badge={<WhisperBadge status={whisper} />}
          action={
            whisper && (whisper.state === 'missing-binary' || whisper.state === 'outdated') ? (
              <CopyButton value={whisperCommand}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? 'Copied' : whisperCommand} withArrow>
                    <Button
                      size="xs"
                      variant="light"
                      onClick={copy}
                      leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                    >
                      {copied ? 'Copied' : whisper.state === 'outdated' ? 'Copy update command' : 'Copy install command'}
                    </Button>
                  </Tooltip>
                )}
              </CopyButton>
            ) : undefined
          }
        />
        {/* The one model this language needs, and nothing to choose. Hidden on a
            bridge too old to report whisper: nothing there would answer. */}
        {whisper && (
          <VersionRow
            name={`Model: ${model.label}`}
            detail={
              downloadError ?? `${model.sizeLabel}, stored in ${WHISPER_MODEL_DIR_HINT}/`
            }
            // As the action, not the badge: a row with no action shows the
            // "we don't know" dash, which an installed model is not.
            action={
              modelReady ? (
                <Badge size="xs" color="teal" variant="light">
                  installed
                </Badge>
              ) : (
                <Button
                  size="xs"
                  variant="light"
                  loading={downloading !== null || (requestedAt !== null && !unanswered)}
                  onClick={() => {
                    setUnanswered(false);
                    setRequestedAt(Date.now());
                    send({ type: 'installWhisperModel', file: model.file });
                  }}
                  leftSection={<IconDownload size={14} />}
                >
                  {downloadError ? 'Retry' : 'Download'}
                </Button>
              )
            }
          >
            {downloading && (
              <Progress
                size="sm"
                animated
                // Indeterminate-looking until the server says how big it is.
                value={downloading.total ? (downloading.received / downloading.total) * 100 : 100}
                aria-label="Model download progress"
              />
            )}
          </VersionRow>
        )}
      </SettingsGroup>
    </>
  );
}

/**
 * Conversation mode: how long a pause ends what you say, whether checklist
 * progress is read out, and the voice. These are this device's, not synced.
 * The Kokoro row says whether answers are spoken by this machine or, as a
 * fallback, by the browser's own voices.
 */
function ConversationSettingsGroup() {
  const voiceId = useId();
  const settings = useStore((s) => s.conversationSettings);
  const update = useStore((s) => s.setConversationSettings);
  const device = useStore((s) => s.primaryDeviceId);
  // Keyed like the hello that carries it: a link with no device id is ''.
  const tts = useStore((s) => s.ttsStatus[device ?? '']);
  const speech = useStore((s) => s.voiceStatus[device ?? '']);
  const runtime = useStore((s) => s.voiceRuntime[device ?? '']);
  const runtimeDetail = !runtime
    ? 'Not reported by this bridge.'
    : runtime.state === 'ready'
      ? runtime.gpu
        ? 'Installed. Listening runs on this Mac, and answers are spoken on its GPU.'
        : 'Installed. Listening and answers run on this machine.'
      : runtime.state === 'installing'
        ? (runtime.phase ?? 'Installing…')
        : runtime.state === 'error'
          ? `The install failed: ${runtime.message ?? 'unknown error'}`
          : runtime.outdated
            ? 'An update to the local voice is available.'
            : `Faster listening and a natural voice, all on this machine — about ${runtime.gpu ? '2' : '1.3'} GB with its models.`;
  const speechDetail = !speech
    ? 'Not reported by this bridge; conversation mode listens in the browser.'
    : speech.ready
      ? 'Silero finds your pauses, Parakeet transcribes English, Smart Turn decides when you are done — all on this machine.'
      : speech.downloading
        ? 'Downloading the speech models…'
        : speech.reason === 'missing-runtime'
          ? 'Set up the local voice above; until then conversation mode listens in the browser.'
          : speech.reason === 'error'
            ? `The speech models failed: ${speech.message ?? 'unknown error'}`
            : 'Download the speech models (about 680 MB) for faster, more accurate listening in conversation mode.';
  useEffect(() => {
    requestTtsStatus(device ?? undefined);
  }, [device]);
  const voices = tts?.voices.length ? tts.voices : [TTS_DEFAULT_VOICE];
  const ttsDetail = !tts
    ? 'Not reported by this bridge; answers use the browser’s voices.'
    : tts.ready
      ? 'Answers are spoken by Kokoro on this machine.'
      : tts.downloading
        ? 'Downloading the voice model…'
        : tts.reason === 'missing-runtime'
          ? 'Set up the local voice above; until then answers use the browser’s voices.'
          : tts.reason === 'error'
            ? `Kokoro failed to start: ${tts.message ?? 'unknown error'}`
            : 'Download the voice model (about 90 MB) to hear answers in Kokoro’s voice.';
  return (
    <SettingsGroup title="Conversation mode">
      <SettingsRow
        label="Pause to finish speaking"
        description="How long you stay quiet before what you said is sent. A sentence that trails off gets 1.5 s more, and talking again carries on the same message."
        controlWidth={220}
        control={
          <SegmentedControl
            size="xs"
            data={CONVERSATION_PAUSES.map((p) => ({ value: String(p), label: `${p} s` }))}
            value={String(settings.pauseSeconds)}
            onChange={(v) => update({ pauseSeconds: Number(v) })}
          />
        }
      />
      <SettingsSwitchRow
        label="Acknowledge right away"
        description="Say a short “On it.” the moment you finish speaking, before the agent answers."
        checked={settings.acknowledge}
        onChange={(on) => update({ acknowledge: on })}
      />
      <SettingsRow
        label="Read checklist progress"
        description="Say what the agent is doing as it starts each step, at most one line every 8 seconds. Plan only: just the steps of its own task list."
        controlWidth={260}
        control={
          <SegmentedControl
            size="xs"
            data={[
              { value: 'off', label: 'Off' },
              { value: 'tasks', label: 'Plan only' },
              { value: 'all', label: 'Every step' },
            ]}
            value={settings.checklistMode}
            onChange={(v) => update({ checklistMode: v as ChecklistMode })}
          />
        }
      />
      <SettingsRow
        label="Voice"
        htmlFor={voiceId}
        controlWidth={220}
        control={
          <Select
            id={voiceId}
            size="xs"
            data={voices}
            value={settings.voice ?? TTS_DEFAULT_VOICE}
            onChange={(v) => v && update({ voice: v })}
            allowDeselect={false}
            disabled={!tts?.ready}
          />
        }
      />
      <SettingsRow
        label="Speed"
        controlWidth={220}
        control={
          <SegmentedControl
            size="xs"
            data={TTS_SPEEDS.map((v) => ({ value: String(v), label: `${v}×` }))}
            value={String(settings.speed)}
            onChange={(v) => update({ speed: Number(v) })}
          />
        }
      />
      <VersionRow
        name="Local voice"
        detail={runtimeDetail}
        action={
          runtime?.state === 'ready' ? (
            <Badge size="xs" color="teal" variant="light">
              installed
            </Badge>
          ) : runtime ? (
            <Button
              size="xs"
              variant="light"
              loading={runtime.state === 'installing'}
              onClick={() => send({ type: 'installVoiceRuntime' })}
              leftSection={<IconDownload size={14} />}
            >
              {runtime.state === 'error' ? 'Retry' : runtime.outdated ? 'Update' : 'Set up'}
            </Button>
          ) : undefined
        }
      >
        {runtime?.state === 'installing' && (
          <Progress
            size="sm"
            animated
            value={runtime.progress !== undefined ? runtime.progress * 100 : 100}
            aria-label="Local voice install progress"
          />
        )}
      </VersionRow>
      <VersionRow
        name="Local speech"
        detail={speechDetail}
        action={
          speech?.ready ? (
            <Badge size="xs" color="teal" variant="light">
              installed
            </Badge>
          ) : speech && (speech.reason === 'missing-model' || speech.reason === 'error' || speech.downloading) ? (
            <Button
              size="xs"
              variant="light"
              loading={speech.downloading}
              onClick={() => send({ type: 'installVoiceModels' })}
              leftSection={<IconDownload size={14} />}
            >
              {speech.reason === 'error' ? 'Retry' : 'Download'}
            </Button>
          ) : undefined
        }
      >
        {speech?.downloading && (
          <Progress
            size="sm"
            animated
            value={speech.progress !== undefined ? speech.progress * 100 : 100}
            aria-label="Speech model download progress"
          />
        )}
      </VersionRow>
      <VersionRow
        name="Kokoro voice"
        detail={ttsDetail}
        action={
          tts?.ready ? (
            <Badge size="xs" color="teal" variant="light">
              installed
            </Badge>
          ) : tts && (tts.reason === 'missing-model' || tts.reason === 'error' || tts.downloading) ? (
            <Button
              size="xs"
              variant="light"
              loading={tts.downloading}
              onClick={() => send({ type: 'installTtsModel' })}
              leftSection={<IconDownload size={14} />}
            >
              {tts.reason === 'error' ? 'Retry' : 'Download'}
            </Button>
          ) : undefined
        }
      >
        {tts?.downloading && (
          <Progress
            size="sm"
            animated
            value={tts.progress !== undefined ? tts.progress * 100 : 100}
            aria-label="Voice model download progress"
          />
        )}
      </VersionRow>
    </SettingsGroup>
  );
}

/** CliBadge's counterpart for whisper, whose states are its own. */
function WhisperBadge({ status }: { status: WhisperStatus | null }) {
  if (!status) {
    return (
      <Badge size="xs" color="gray" variant="light">
        not reported by this bridge
      </Badge>
    );
  }
  if (status.state === 'ready') return null;
  return (
    <Badge size="xs" color={status.state === 'outdated' ? 'yellow' : 'gray'} variant="light">
      {status.state === 'missing-binary'
        ? 'not installed'
        : status.state === 'missing-model'
          ? 'no model'
          : `older than ${status.minVersion}`}
    </Badge>
  );
}
