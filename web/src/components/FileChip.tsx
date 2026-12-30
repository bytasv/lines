import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Popover } from '@mantine/core';
import { IconFile, IconFileText, IconFolder, IconMovie, IconPhoto } from '@tabler/icons-react';
import { loadedPreview, useFilePreview, type FilePreview } from '../lib/filePreview';
import { mediaKindFor } from '../lib/language';
import { useNear } from '../lib/useNear';
import { resolveFileLink, useStore } from '../store';
import { FileCard } from './FileCard';
import { useFileDrag } from './gen/AssetDrop';
import classes from './FilePreviews.module.css';

/**
 * The settled reply this is drawn in, by a name of its own. Only there do a file's marks load
 * its picture: not in text still being written, nor in a plan, a card or a document.
 */
export const SettledReply = createContext<string | null>(null);

export type FileKind = 'video' | 'image' | 'audio' | 'pdf' | 'code' | 'folder';

export function fileKind(path: string): FileKind {
  const media = mediaKindFor(path);
  if (media) return media;
  return /(?:^|\/)[^/.]*$/.test(path) ? 'folder' : 'code';
}

const ICONS = { video: IconMovie, image: IconPhoto, pdf: IconFileText, code: IconFileText, folder: IconFolder };
/** The library's own hover cards have the same (AssetBrowser). */
const OPEN_MS = 300;
const CLOSE_MS = 60;

const BARS = [45, 90, 60, 100, 50];

/** The mark before a file's name: a very small picture of it, or an icon. */
export function FileMark({ kind, preview, loading, failed }: { kind: FileKind; preview?: FilePreview; loading?: boolean; failed?: boolean }) {
  if (!failed && (preview?.url || loading))
    return (
      <span className={classes.picture}>
        <span>{preview?.url && <img src={preview.url} alt="" draggable={false} />}</span>
      </span>
    );
  if (!failed && kind === 'audio')
    return (
      <span className={classes.icon}>
        <span className={classes.bars}>
          {BARS.map((height, i) => (
            <span key={i} style={{ height: `${height}%` }} />
          ))}
        </span>
      </span>
    );
  const Icon = failed || kind === 'audio' ? IconFile : ICONS[kind];
  return (
    <span className={classes.icon}>
      <Icon aria-hidden />
    </span>
  );
}

/**
 * A file named in a sentence, in the same box as a session (SessionChip): a small mark, the
 * agent's words or the path, a click that opens it, and with a mouse a card that shows what
 * is in it. `file` is as it was written, with its `:line` if it has one.
 *
 * `onLinkClick`: the host opens files itself, by paths of its own, so there is no card.
 */
export function FileChip({ file, onLinkClick, children }: { file: string; onLinkClick?: (file: string) => void; children: ReactNode }) {
  const reply = useContext(SettledReply);
  const link = useMemo(() => (onLinkClick ? null : resolveFileLink(useStore.getState(), file)), [file, onLinkClick]);
  const kind = fileKind(link?.rawPath ?? file);
  const media = kind === 'video' || kind === 'image' || kind === 'audio';
  const pictured = !!reply && media && !!link;

  const chip = useRef<HTMLAnchorElement>(null);
  const near = useNear(chip, { known: pictured && !!loadedPreview(link.resolved, reply) });
  const preview = useFilePreview(pictured && near ? link.resolved : undefined, reply ?? '');
  const [empty, setEmpty] = useState(false);
  const failed = empty || preview?.state === 'failed';

  // A finger has no hover: its tap opens the file. The card's own parts are made only once a
  // pointer has rested on the chip: a long chat has hundreds of chips.
  const [card, setCard] = useState<'open' | 'closed' | null>(null);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(rest.current), []);
  const hover = (over: boolean) => {
    clearTimeout(rest.current);
    if (!link || kind === 'pdf' || failed || !matchMedia('(hover: hover)').matches) return;
    rest.current = setTimeout(() => setCard((was) => (over ? 'open' : was && 'closed')), over ? OPEN_MS : CLOSE_MS);
  };

  /** The card is in the way of where it goes, or of what a click opened. */
  const closeCard = () => {
    clearTimeout(rest.current);
    setCard((was) => was && 'closed');
  };
  const drag = useFileDrag(failed ? undefined : link?.resolved, preview?.state === 'ready' ? preview.value : undefined, closeCard);

  return (
    <a
      ref={chip}
      className="file-link"
      href="#"
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
      {...drag}
      onClick={(e) => {
        e.preventDefault();
        closeCard();
        if (onLinkClick) onLinkClick(file);
        else useStore.getState().openFileLink(file);
      }}
    >
      <FileMark kind={kind} preview={preview?.state === 'ready' ? preview.value : undefined} loading={pictured && !preview && kind !== 'audio'} failed={failed} />
      <span className={classes.name}>{children}</span>
      {card && link && !failed && (
        // Inside the link for React, so the pointer going onto the card has not left the chip.
        <Popover opened={card === 'open'} onChange={(open) => !open && setCard('closed')} position="top-start" width={300} shadow="md" withinPortal>
          <Popover.Target>
            <span className={classes.place} />
          </Popover.Target>
          <Popover.Dropdown p={0} className={classes.card} data-testid="file-card" onClick={(e) => e.stopPropagation()}>
            <FileCard file={file} path={link.resolved} line={link.line} kind={kind} reply={reply ?? ''} onNothing={() => setEmpty(true)} />
          </Popover.Dropdown>
        </Popover>
      )}
    </a>
  );
}
