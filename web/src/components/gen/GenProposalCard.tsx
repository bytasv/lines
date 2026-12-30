import { useMemo, useRef, useState } from 'react';
import { Collapse, Text, UnstyledButton } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import {
  costOf,
  genUsd,
  readGenProposal,
  readGenSummary,
  refOf,
  takesInWords,
  titleOf,
  viewOf,
  type GenDraft,
  type GenProposal,
  type PermissionRequestData,
} from '@lines/shared';
import { clockTime } from '../../lib/askLog';
import { wordsIn } from '../../lib/inbox';
import { useCanOnSession, useIsGuestOnSession } from '../../lib/can';
import { acceptProposal, asSent, canTake, cardKey, openGenTab, runGen, useGenDraft, useGenModel, useGenStore, usePressOn } from '../../lib/gen';
import { useIsPhone, useNarrow } from '../../lib/layout';
import { canRunProposal, type GenRun } from '../../lib/genCard';
import { useStore } from '../../store';
import { send } from '../../ws';
import { AskCard, AskFooter, AskHeader, AskRow, ByWhom, Indicator, askStyles } from '../AskCard';
import composer from '../Composer.module.css';
import { useAssetDrop } from './AssetDrop';
import { GenCard } from './GenCard';
import { GenRunCard, GenSetup, GenSpec, QuietAction } from './GenRunCard';
import { MakerMark } from './MakerMark';
import './gen.css';

/**
 * The agent's card: the Gen AI card filled in, waiting for a yes. One draft wherever the
 * app shows the request (the transcript, the inbox, a phone's dock), so an edit made in
 * one is there in the others, and a spoken yes runs what the card shows.
 */
function LiveProposal({ sessionId, data, proposal }: { sessionId: string; data: PermissionRequestData; proposal: GenProposal }) {
  const { requestId } = data;
  const start = useMemo((): GenDraft => {
    const { alternatives: _alternatives, ...draft } = proposal;
    return draft;
    // The request never changes; its object does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId]);
  const gen = useGenDraft(cardKey(requestId), start);
  const models = useGenStore((s) => s.models);
  const phone = useIsPhone();
  const root = useRef<HTMLDivElement>(null);
  // Without the room to name them, the others are first in the model picker.
  const slim = useNarrow(root, 660) || phone;
  // Beside a pane, dragged as narrow as the chat goes: the model's name before a word that a cross says too.
  const bare = useNarrow(root, 300);
  // Pressed in the inbox: this card is busy there, and the transcript's has become the run.
  const sending = !!usePressOn(requestId);

  const takes = !!gen && takesInWords(gen.model) !== null;
  const drop = useAssetDrop(
    gen ? (assets) => assets.forEach((a) => gen.addRef(refOf(a))) : null,
    takes ? undefined : () => `${gen?.model.name} takes no images`,
    (kind) => !!gen && (canTake(gen.model, kind) || (!takes && kind === 'image')),
  );

  if (!gen)
    return (
      <AskCard testId="gen-proposal-card" phone={phone}>
        <AskHeader mark="none" title={readGenSummary(data.input)?.title ?? 'A generation'} />
        <Text size="xs" c="dimmed" px={6} pb={4}>
          Loading the models…
        </Text>
      </AskCard>
    );
  const also = [proposal.model, ...proposal.alternatives]
    .flatMap((slug) => models.find((m) => m.slug === slug) ?? [])
    .filter((m, i, all) => m.slug !== gen.model.slug && all.indexOf(m) === i)
    .slice(0, 2);
  const dismiss = () => send({ type: 'permissionResponse', sessionId, requestId, allow: false });
  return (
    <div className={`${composer.palette} lines-gen-enter`} data-testid="gen-proposal-card" data-phone={slim || undefined} data-narrow={(slim && !phone) || undefined} style={{ marginInline: -2, position: 'relative' }} {...drop.handlers}>
      <GenCard
        sessionId={sessionId}
        gen={gen}
        sending={sending}
        suggested={also.map((m) => m.slug)}
        onGenerate={() => acceptProposal(sessionId, requestId, asSent(gen.model, gen.draft))}
        header={
          <div ref={root} className={askStyles.card} data-phone={phone || undefined} style={{ margin: 0 }}>
            <AskHeader
              mark="none"
              wrap
              title={titleOf(gen.model, gen.draft)}
              aside={
                also.length && !slim ? (
                  <span className="lines-gen-also">
                    Also good
                    {also.map((m) => (
                      <UnstyledButton key={m.slug} className={askStyles.asideButton} style={{ marginLeft: 0 }} onClick={() => gen.chooseModel(m.slug)}>
                        <MakerMark id={m.makerId} name={m.maker} size={12} />
                        {m.name}
                      </UnstyledButton>
                    ))}
                  </span>
                ) : undefined
              }
            />
          </div>
        }
        trailing={
          bare ? (
            <UnstyledButton className={composer.iconButton} aria-label="Dismiss" onClick={dismiss}>
              <IconX size={16} />
            </UnstyledButton>
          ) : (
            <UnstyledButton className={composer.picker} onClick={dismiss}>
              Dismiss
            </UnstyledButton>
          )
        }
      />
      {drop.cover}
    </div>
  );
}

/**
 * An agent's card that did not run: dismissed, or answered with something else. While
 * nothing has come in its place it still can, as a plan can be approved after a question
 * about it, with the settings it was left at.
 */
export function GenProposalLog({
  sessionId,
  data,
  resolution,
  resolvedTs,
  runnable,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution?: 'allow' | 'deny' | 'expired';
  resolvedTs?: number;
  runnable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const phone = useIsPhone();
  const root = useRef<HTMLDivElement>(null);
  const slim = useNarrow(root, 660) || phone;
  const held = useGenStore((s) => s.drafts[cardKey(data.requestId)]?.draft);
  // What it was left at: as the bridge heard it, else as this device has it.
  const left = readGenProposal(data.updatedInput) ?? held ?? readGenProposal(data.input);
  const draft = left && { model: left.model, values: left.values, prompt: left.prompt, refs: left.refs, folder: left.folder };
  const model = useGenModel(draft?.model);
  const summary = readGenSummary(data.input);
  const view = draft && model ? viewOf(model, draft) : null;
  const title = view?.title ?? summary?.title ?? 'A generation';
  const reply = wordsIn(data.denyMessage);
  const dropped = resolution !== 'deny' || data.resolvedBy === 'stop' || data.resolvedBy === 'cancel';
  const label = !resolution ? 'Waiting for the owner' : dropped ? 'No longer asked' : reply ? `“${reply}”` : 'Dismissed';
  return (
    <AskCard testId="gen-proposal-log" cardRef={root} phone={phone} label={`${title}: ${label}`}>
      <AskHeader mark="none" wrap dim title={title} aside={view ? <GenSetup view={view} slim={slim} /> : summary?.model} chevron={open ? 'open' : 'closed'} onToggle={() => setOpen((o) => !o)} />
      <div className={askStyles.rows}>
        <AskRow
          readOnly
          picked={!!resolution}
          indicator={<Indicator kind="glyph" glyph={!resolution || dropped ? '–' : reply ? '✎' : '✕'} />}
          label={label}
          description={reply && !dropped ? 'Your own answer' : undefined}
          aside={
            resolution === 'deny' && !dropped ? (
              <>
                <ByWhom verb="Answered" actor={data.resolvedActor} /> · {clockTime(resolvedTs)}
              </>
            ) : undefined
          }
        />
      </div>
      {draft && (
        <Collapse expanded={open} transitionDuration={150}>
          <GenSpec prompt={draft.prompt} settings={view?.settings ?? []} drawn={open ? draft.refs : undefined} />
        </Collapse>
      )}
      {runnable && draft && model && (
        <div className="lines-gen-edge">
          <AskFooter>
            <QuietAction label="Edit settings" tip={phone ? undefined : 'Load this prompt and its settings into the Gen AI tab'} onClick={() => openGenTab(sessionId, draft)} />
            <QuietAction
              label={`Generate · ${genUsd(costOf(model, draft).total)}`}
              spends={genUsd(costOf(model, draft).total)}
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void runGen(sessionId, draft, data.requestId).finally(() => setBusy(false));
              }}
            />
          </AskFooter>
        </div>
      )}
    </AskCard>
  );
}

/** A `gen_propose` request, wherever the app shows one. */
export function GenProposalCard({
  sessionId,
  data,
  resolution,
  resolvedTs,
  run,
  docked,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution?: 'allow' | 'deny' | 'expired';
  resolvedTs?: number;
  /** What it became, once it ran. */
  run?: GenRun;
  docked?: { more: number };
}) {
  const phone = useIsPhone();
  const guest = useIsGuestOnSession(sessionId);
  const canAnswer = useCanOnSession(sessionId, 'approvePermissions') && !guest;
  const proposal = readGenProposal(data.input);
  const runnable = useStore((s) => {
    if (!resolution || guest) return false;
    const session = s.sessions[sessionId];
    return !!session && canRunProposal(s.transcripts[sessionId] ?? [], session, data.requestId);
  });
  const press = usePressOn(data.requestId);
  if (run) return <GenRunCard sessionId={sessionId} run={run} actor={data.resolvedActor} />;
  if (press && !docked) return <GenRunCard sessionId={sessionId} run={press.run} />;
  if (resolution || !canAnswer || !proposal)
    return <GenProposalLog sessionId={sessionId} data={data} resolution={resolution} resolvedTs={resolvedTs} runnable={runnable} />;
  // A phone's stands over the composer instead, where the thumb is.
  if (phone && !docked) return null;
  return (
    <>
      <LiveProposal key={data.requestId} sessionId={sessionId} data={data} proposal={proposal} />
      {docked && docked.more > 0 && (
        <Text size="xs" c="dimmed" ta="center" pt={4}>
          {docked.more} more waiting
        </Text>
      )}
    </>
  );
}
