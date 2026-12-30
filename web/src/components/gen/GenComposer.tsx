import { Text } from '@mantine/core';
import type { SessionMeta } from '@lines/shared';
import { asSent, composerKey, runGen, takeFiles, useGenDraft, useGenMarks, useGenStore } from '../../lib/gen';
import { useCanUpload } from '../../lib/genApi';
import { useIsPhone } from '../../lib/layout';
import styles from '../Composer.module.css';
import { GenCard } from './GenCard';

/** The composer in Gen AI mode: a draft of its own, per session. */
export function GenComposer({ session }: { session: SessionMeta }) {
  const gen = useGenDraft(composerKey(session.id));
  const canUpload = useCanUpload();
  // Drawing takes a pointer and room: on a phone a picture opens large, as ever.
  const phone = useIsPhone();
  const passedOn = useGenMarks(session.id);
  const loaded = useGenStore((s) => s.models.length > 0);
  if (!gen)
    return (
      <div className={styles.card} data-testid="gen-card">
        <Text size="sm" c="dimmed" px={6} py={8}>
          {loaded ? 'No model is on offer right now.' : 'Loading the models…'}
        </Text>
      </div>
    );
  return (
      <GenCard
        sessionId={session.id}
        gen={gen}
        draws={passedOn && !phone}
        onGenerate={() => void runGen(session.id, asSent(gen.model, gen.draft))}
        onFiles={canUpload ? (files) => void takeFiles(session.id, files) : undefined}
      />
  );
}
