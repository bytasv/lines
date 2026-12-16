import { useEffect, useRef, useState } from 'react';
import { Button, Group, Progress, Text } from '@mantine/core';
import { IconDownload } from '@tabler/icons-react';
import { useStore } from '../store';
import { sendToMachine } from '../ws';
import { useSessionMachine } from '../lib/can';
import { fastEnglishOffer, type FastEnglishAnswer } from '../lib/fastEnglishOffer';
import type { VoiceState } from '../lib/useVoiceDictation';

const answerKey = (deviceId: string) => `lines:fast-english-dictation:${deviceId}`;

function readAnswer(deviceId: string): FastEnglishAnswer {
  try {
    const v = localStorage.getItem(answerKey(deviceId));
    return v === 'accepted' || v === 'declined' ? v : null;
  } catch {
    return null;
  }
}

/**
 * The one-time offer under the composer to download the local speech, so English
 * dictation runs on Parakeet (fast) rather than whisper; after a yes, the install's
 * progress until it is ready. See {@link fastEnglishOffer} for when it shows.
 */
export function FastEnglishOffer({ sessionId, voice }: { sessionId: string; voice: VoiceState }) {
  const remote = useSessionMachine(sessionId);
  const primary = useStore((s) => s.primaryDeviceId);
  const deviceId = remote.deviceId ?? primary ?? '';
  const ownMachine = useStore((s) => (s.access?.scope ?? 'owner') === 'owner') && !remote.isRemote;
  const runtime = useStore((s) => s.voiceRuntime[deviceId]);
  const speech = useStore((s) => s.voiceStatus[deviceId]);
  const language = useStore((s) => s.voiceLanguage);
  const translate = useStore((s) => s.voiceTranslate);
  const [answer, setAnswer] = useState<FastEnglishAnswer>(() => readAnswer(deviceId));
  useEffect(() => setAnswer(readAnswer(deviceId)), [deviceId]);
  // Asked after a dictation ends, not before the first one: the question only
  // makes sense to someone who dictates.
  const [dictated, setDictated] = useState(false);
  const wasActive = useRef(false);
  useEffect(() => {
    if (voice !== 'idle') wasActive.current = true;
    else if (wasActive.current) setDictated(true);
  }, [voice]);

  const offer = fastEnglishOffer({ ownMachine, language, translate, runtime, speech, answer, dictated });
  if (!offer || voice !== 'idle') return null;

  const answerWith = (value: 'accepted' | 'declined') => {
    try {
      localStorage.setItem(answerKey(deviceId), value);
    } catch {
      // Private mode: asked again next time, nothing worse.
    }
    setAnswer(value);
  };
  const install = (type: 'installVoiceRuntime' | 'installVoiceModels') => {
    if (sendToMachine(deviceId, { type })) answerWith('accepted');
  };

  if (offer.kind === 'installing') {
    return (
      <Group gap="xs" px={6} pb={6} wrap="nowrap">
        <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          {offer.phase ?? 'Setting up faster English dictation…'}
        </Text>
        <Progress
          size="sm"
          animated
          value={offer.progress !== undefined ? offer.progress * 100 : 100}
          style={{ flex: 1 }}
          aria-label="Faster dictation setup progress"
        />
      </Group>
    );
  }
  return (
    <Group gap="xs" px={6} pb={6} wrap="nowrap">
      <Text size="xs" c={offer.kind === 'failed' ? 'red' : 'dimmed'} style={{ flex: 1 }}>
        {offer.kind === 'failed'
          ? `Faster English dictation could not be set up: ${offer.message}`
          : `Faster English dictation: download local speech to this machine (about ${offer.sizeLabel}).`}
      </Text>
      <Button size="compact-xs" variant="light" leftSection={<IconDownload size={12} />} onClick={() => install(offer.install)}>
        {offer.kind === 'failed' ? 'Retry' : 'Download'}
      </Button>
      <Button size="compact-xs" variant="subtle" color="gray" onClick={() => answerWith('declined')}>
        No thanks
      </Button>
    </Group>
  );
}
