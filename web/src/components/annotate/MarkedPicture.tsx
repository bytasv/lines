import { useEffect, useState } from 'react';
import { boxOf, type PictureMark } from '@lines/shared';
import { useAttachmentUrl } from '../../lib/files';
import type { PictureMarks } from '../../lib/pictureMarks';
import composer from '../Composer.module.css';
import { AnnotationLines } from './AnnotationLines';
import { AnnotationsLine } from './AnnotationsLine';
import { MarkStroke, NumberTile } from './NumberTile';
import styles from './annotate.module.css';

/** Points of a picture as they lie on one this wide and `HIGH` high. */
const HIGH = 100;
const laid = (marks: readonly PictureMark[], ratio: number) => marks.map((m) => ({ ...m, pts: m.pts.map(([x, y]) => [x * HIGH * ratio, y * HIGH]) }));

/** What is drawn on a picture, over a tile that shows the middle of it. */
export function TileMarks({ marks, ratio = 1 }: { marks: readonly PictureMark[] | undefined; ratio?: number }) {
  if (!marks?.length) return null;
  const side = Math.min(HIGH, HIGH * ratio);
  return (
    <svg className={styles.onTile} viewBox={`${(HIGH * ratio - side) / 2} ${(HIGH - side) / 2} ${side} ${side}`} aria-hidden>
      {laid(marks, ratio).map((m) =>
        m.kind === 'number' ? <circle key={m.id} cx={m.pts[0][0]} cy={m.pts[0][1]} r={side * 0.05} fill="#111" stroke="#fff" strokeWidth={side * 0.02} /> : <MarkStroke key={m.id} kind={m.kind} pts={m.pts} ink={1.4} />,
      )}
    </svg>
  );
}

const CLOSE = { width: 112, height: 72 };

/** The part of a picture that one of its annotations is on. */
export function MarkCloseUp({ src, mark, n }: { src: string; mark: PictureMark; n: number }) {
  const [ratio, setRatio] = useState<number | null>(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => img.naturalHeight && setRatio(img.naturalWidth / img.naturalHeight);
    img.src = src;
    return () => {
      img.onload = null;
    };
  }, [src]);
  if (!ratio) return <span className={styles.closeUp} />;
  const [it] = laid([mark], ratio);
  const b = boxOf(it.pts);
  // A number alone needs what is round it to mean anything.
  const room = mark.kind === 'number' ? 17 : 8;
  const shape = CLOSE.width / CLOSE.height;
  let h = Math.max(b.h + room * 2, (b.w + room * 2) / shape);
  h = Math.min(h, HIGH, (HIGH * ratio) / shape) || h;
  const w = h * shape;
  const stay = (middle: number, size: number, whole: number) => (size >= whole ? (whole - size) / 2 : Math.min(Math.max(middle - size / 2, 0), whole - size));
  const [x, y] = [stay(b.x + b.w / 2, w, HIGH * ratio), stay(b.y + b.h / 2, h, HIGH)];
  return (
    <span className={styles.closeUp}>
      <svg viewBox={`${x} ${y} ${w} ${h}`} width={CLOSE.width} height={CLOSE.height} aria-hidden>
        <image href={src} width={HIGH * ratio} height={HIGH} preserveAspectRatio="none" />
        <MarkStroke kind={it.kind} pts={it.pts} ink={2.2} />
      </svg>
      {/* A number alone stands on its spot, by its corner. */}
      <span className={styles.closeUpNumber} style={mark.kind === 'number' ? { left: `${((it.pts[0][0] - x) / w) * 100}%`, bottom: `${100 - ((it.pts[0][1] - y) / h) * 100}%` } : { left: 5, top: 5 }}>
        <NumberTile n={n} size={17} />
      </span>
    </span>
  );
}

/** One picture of a sent message or a run, with what is drawn on it. */
export interface SentPicture {
  id: string;
  label: string;
  /** Where its file can be read; none for somebody else's. */
  src?: string;
  marks: PictureMark[];
}

/** What was drawn on the pictures of a message or a run, folded to one line. */
export function PictureAnnotationsLine({ pictures }: { pictures: SentPicture[] }) {
  return (
    <AnnotationsLine
      items={pictures.flatMap((p) =>
        p.marks.map((m, i) => ({ id: `${p.id} ${m.id}`, n: i + 1, comment: m.comment, on: p.label, ...(p.src ? { picture: <MarkCloseUp src={p.src} mark={m} n={i + 1} /> } : {}) })),
      )}
    />
  );
}

/** The same of a chat message's attachments: their files are asked for once the line is drawn. */
export function AttachedAnnotationsLine({ attachments }: { attachments: readonly { name: string; url: string; marks?: PictureMark[] }[] | undefined }) {
  const drawn = attachments?.filter((a) => a.marks?.length) ?? [];
  const [srcs, setSrcs] = useState<Record<string, string>>({});
  if (!drawn.length) return null;
  return (
    <>
      {drawn.map((a) => (
        <AttachedSource key={a.url} url={a.url} onSrc={(src) => setSrcs((all) => (all[a.url] === src ? all : { ...all, [a.url]: src }))} />
      ))}
      <PictureAnnotationsLine pictures={drawn.map((a) => ({ id: a.url, label: a.name, src: srcs[a.url], marks: a.marks! }))} />
    </>
  );
}

function AttachedSource({ url: path, onSrc }: { url: string; onSrc: (src: string) => void }) {
  const { url } = useAttachmentUrl(decodeURIComponent(path.replace(/^\/attachments\//, '')));
  useEffect(() => {
    if (url) onSrc(url);
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** The lines to comment on what is drawn on the attached pictures, over the prompt. `hint`: one is being drawn on. */
export function PictureMarkLines({ held, hint, onDone, onShow }: { held: PictureMarks; hint?: boolean; onDone?: () => void; onShow?: (picture: string) => void }) {
  const drawn = held.pictures.filter((p) => p.marks.length);
  return (
    <div className={composer.palette} style={{ alignSelf: 'stretch', minWidth: 0 }}>
      <AnnotationLines
        rows={drawn.flatMap((p) => p.marks.map((m, i) => ({ id: m.id, n: i + 1, comment: m.comment, on: p.label, ...(drawn.length > 1 ? { among: p.label } : {}) })))}
        picked={held.picked}
        editing={held.editing}
        hint={hint}
        onEdit={held.edit}
        onComment={held.comment}
        onRemove={held.remove}
        onUndo={held.undo}
        onHot={held.setHot}
        onDone={onDone}
        onShow={(id) => {
          held.pick(id);
          const p = drawn.find((x) => x.marks.some((m) => m.id === id));
          if (p) onShow?.(p.id);
        }}
      />
    </div>
  );
}
