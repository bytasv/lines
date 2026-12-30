import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Menu, Modal, UnstyledButton } from '@mantine/core';
import { IconAdjustmentsHorizontal, IconDots, IconFolder, IconPhoto, IconPlayerPlayFilled, IconStar, IconStarFilled, IconWand, IconX } from '@tabler/icons-react';
import { genUsd, type AssetInfo } from '@lines/shared';
import { assetRatio, folderPath, isPicture, placeOf, runOf } from '../../lib/assets';
import { library, openGenTab, takeAsset, useGenEnabled, useGenSession, useGenStore, type AssetUse } from '../../lib/gen';
import { fitSize } from '../../lib/pictureZoom';
import { usePictureZoom } from '../../lib/usePictureZoom';
import { useStore } from '../../store';
import { MakerMark } from '../gen/MakerMark';
import { ClipPlayer } from '../gen/ClipPlayer';
import { AssetFace, AudioRow, onExpired } from '../gen/media';
import { PHONE_PALETTE, PhoneBar, PhoneIconButton } from '../PhoneBar';
import { AssetMenuItems } from './shared';
import css from '../DesignPreview.module.css';

const close = () => useGenStore.setState({ viewing: null });

/** As long as a layer takes to slide over the one under it (Phone.module.css), and a little. */
const LAYER_MS = 480;
/**
 * Something was taken on from Assets: it has done its part, so the way back from the
 * session is the sessions again. Only once the session has slid over it.
 */
const leaveAssets = () => setTimeout(() => useStore.getState().phoneView === 'session' && useStore.getState().setAssetsOpen(false), LAYER_MS);

interface SlideProps {
  asset: AssetInfo;
  /** It is the one in view. */
  shown: boolean;
  label: string;
}

/** A picture, and the fingers on it: a pinch or a double tap zooms it, as a design on a phone. */
function PictureSlide({ asset, shown, label }: SlideProps) {
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<string>();
  // Without its real size, a square, as everywhere.
  const real = asset.width && asset.height ? { width: asset.width, height: asset.height } : { width: 1, height: 1 };
  usePictureZoom(stage, image, real, shown, fitSize);
  return (
    <div ref={stage} className={css.slide} role="group" aria-label={label} aria-hidden={!shown}>
      {/* Stays through a failure, which a new address ends: the zoom is written on it. */}
      <img
        ref={image}
        className={`${css.picture} lines-gen-slide-picture`}
        src={asset.url}
        alt=""
        draggable={false}
        decoding="async"
        data-failed={failed === asset.url || undefined}
        onError={() => {
          setFailed(asset.url);
          onExpired(asset.url);
        }}
      />
    </div>
  );
}

function Slide({ asset, shown, label }: SlideProps) {
  if (asset.kind === 'image') return <PictureSlide asset={asset} shown={shown} label={label} />;
  return (
    <div className={`${css.slide} lines-gen-slide`} role="group" aria-label={label} aria-hidden={!shown} style={{ ['--gen-ratio' as string]: assetRatio(asset) }}>
      {asset.kind === 'audio' ? (
        <div className="lines-gen-slide-sound">
          {/* Unmounted once swiped past, which stops it. */}
          {shown && <AudioRow asset={asset} compact />}
        </div>
      ) : asset.kind === 'video' ? (
        <ClipPlayer asset={asset} className="lines-gen-slide-face" glyph={22} shown={shown} />
      ) : (
        <div className="lines-gen-slide-face">
          <AssetFace asset={asset} full />
        </div>
      )}
    </div>
  );
}

function Viewer({ among, start }: { among: string[]; start: string }) {
  const assets = useGenStore((s) => s.assets);
  const files = useGenStore((s) => s.files);
  const folders = useGenStore((s) => s.folders);
  const generates = useGenEnabled();
  const inSession = useGenSession();
  // What it is taken into: nothing, for who may not generate.
  const session = generates ? inSession : null;
  const shown = among.flatMap((id) => assets.find((a) => a.id === id) ?? files[id] ?? []);
  const [current, setCurrent] = useState(start);
  const at = Math.max(0, shown.findIndex((a) => a.id === current));
  const asset = shown[at] as AssetInfo | undefined;
  const own = !!asset && assets.includes(asset);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const go = (to: number, behavior: ScrollBehavior) => strip.current?.scrollTo({ left: to * strip.current.clientWidth, behavior });
  useLayoutEffect(() => {
    go(at, 'instant');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown.length]);
  useEffect(() => {
    if (!asset) close();
  }, [asset]);
  if (!asset) return null;

  const made = asset.made;
  const run = runOf(asset);
  const use = (how: AssetUse) => {
    if (!session) return;
    close();
    takeAsset(session.id, asset, how);
    leaveAssets();
  };
  const reuse = () => {
    if (!session || !run) return;
    close();
    openGenTab(session.id, run.draft);
    leaveAssets();
  };
  const picture = isPicture(asset);
  const button = (label: string, icon: ReactNode, onClick: () => void, main?: boolean) => (
    <Button radius="xl" size="md" px={0} variant={main ? 'filled' : 'default'} leftSection={icon} onClick={onClick}>
      {label}
    </Button>
  );
  return (
    <>
      <PhoneBar
        lead={
          <PhoneIconButton label="Close" onClick={close}>
            <IconX size={20} />
          </PhoneIconButton>
        }
        title={
          renaming ? (
            <input
              className="lines-gen-pname"
              style={{ marginLeft: 0, height: 26 }}
              autoFocus
              defaultValue={asset.name}
              aria-label="Name"
              enterKeyHint="done"
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                const name = e.currentTarget.value.trim();
                if (name && name !== asset.name) void library.rename(asset.id, name);
                setRenaming(false);
              }}
              onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
            />
          ) : (
            asset.name
          )
        }
        meta={own ? folderPath(folders, placeOf(asset)) : undefined}
      >
        {own && (
          <>
            <PhoneIconButton label={asset.starred ? 'Unstar' : 'Star'} onClick={() => void library.star(asset.id)}>
              {asset.starred ? <IconStarFilled size={17} /> : <IconStar size={18} />}
            </PhoneIconButton>
            <Menu position="bottom-end" width={220} returnFocus={false}>
              <Menu.Target>
                <PhoneIconButton label="More">
                  <IconDots size={18} />
                </PhoneIconButton>
              </Menu.Target>
              <Menu.Dropdown>
                {run && session && asset.kind !== 'audio' && (
                  <Menu.Item leftSection={<IconAdjustmentsHorizontal size={14} />} onClick={reuse}>
                    Reuse prompt and settings
                  </Menu.Item>
                )}
                <Menu.Item
                  leftSection={<IconFolder size={14} />}
                  onClick={() => {
                    close();
                    const app = useStore.getState();
                    app.setAssetsOpen(true, asset.folder);
                    app.setPhoneView('sessions');
                  }}
                >
                  Show in Assets
                </Menu.Item>
                <Menu.Divider />
                <AssetMenuItems asset={asset} onUse={null} rest onRename={() => setRenaming(true)} />
              </Menu.Dropdown>
            </Menu>
          </>
        )}
      </PhoneBar>
      <div className={css.stage}>
        <div
          ref={strip}
          className={css.strip}
          data-testid="asset-strip"
          onScroll={(e) => {
            const next = shown[Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth)];
            if (next && next.id !== current) {
              setCurrent(next.id);
              setOpen(false);
            }
          }}
        >
          {shown.map((a, i) => (
            <Slide key={a.id} asset={a} shown={i === at} label={`${a.name}, ${i + 1} of ${shown.length}`} />
          ))}
        </div>
      </div>
      <footer className={`${css.foot} lines-gen-viewer-foot`}>
        <p className={css.place}>
          {shown.length > 1 && `${at + 1} of ${shown.length} · `}
          {made && <MakerMark inline plain id={made.view.makerId} name={made.view.maker} size={12} />}
          {[made ? made.view.model : 'Upload', made?.view.brief, run && genUsd(run.costUsd)].filter(Boolean).join(' · ')}
        </p>
        {made?.draft.prompt && (
          <UnstyledButton className="lines-gen-said" data-open={open || undefined} aria-expanded={open} aria-label={`Prompt: ${made.draft.prompt}`} onClick={() => setOpen((o) => !o)}>
            {made.draft.prompt}
          </UnstyledButton>
        )}
        {/* A long folder's dots would be a line: the count above says it. */}
        {shown.length > 1 && shown.length <= 12 && (
          <div className={css.dots}>
            {shown.map((a, i) => (
              <UnstyledButton key={a.id} className={css.dot} aria-label={`Show ${a.name}`} aria-current={i === at || undefined} onClick={() => go(i, 'smooth')} />
            ))}
          </div>
        )}
        {own && session && (
          <div className="lines-gen-acts">
            {picture && (
              <>
                {button('Use', <IconPhoto size={16} />, () => use('reference'), true)}
                {button('Edit', <IconWand size={16} />, () => use('edit'))}
                {button('Animate', <IconPlayerPlayFilled size={13} />, () => use('animate'))}
              </>
            )}
            {!picture && asset.kind !== '3d' && button('Use as reference', <IconPhoto size={16} />, () => use('reference'), true)}
            {asset.kind === 'audio' && run && button('Reuse settings', <IconAdjustmentsHorizontal size={16} />, reuse)}
          </div>
        )}
      </footer>
    </>
  );
}

/** Full screen, over everything, as the app shows a design on a phone. What was open stays drawn while it fades. */
export function PhoneAssetViewer() {
  const viewing = useGenStore((s) => s.viewing);
  const last = useRef(viewing);
  if (viewing) last.current = viewing;
  const shown = last.current;
  return (
    <Modal.Root
      opened={viewing !== null}
      onClose={close}
      fullScreen
      // Over the library shown while the machine is off, which is over the splash.
      zIndex={270}
      lockScroll={false}
      returnFocus={false}
      transitionProps={{ transition: 'fade', duration: 160 }}
      classNames={{ content: `${PHONE_PALETTE} ${css.viewer}` }}
    >
      <Modal.Content aria-label="Asset" data-testid="asset-viewer">
        {shown && <Viewer key={`${shown.id} ${shown.among.join()}`} among={shown.among} start={shown.id} />}
      </Modal.Content>
    </Modal.Root>
  );
}
