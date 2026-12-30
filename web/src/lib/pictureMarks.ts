/**
 * What the user draws on the pictures attached to a prompt or a generation: the list being edited,
 * and the copy of a picture with it drawn on, which a chat message carries for the agent. For a
 * generation storage draws its own (storage/src/gen/marked.ts).
 */
import { useMemo, useRef, useState } from 'react';
import { ANNOTATIONS_MAX, ANNOTATION_COMMENT_MAX, markPath, type AnnotationPoint, type PictureMark, type PromptAttachment } from '@lines/shared';

/** An attached picture and what is drawn on it. */
export interface MarkedRef {
  /** Its own, among the ones attached. */
  id: string;
  /** What it is called: "Image 1". */
  label: string;
  marks: PictureMark[];
}

export interface PictureMarks {
  pictures: MarkedRef[];
  picked: string | null;
  editing: string | null;
  hot: string | null;
  setHot: (id: string | null) => void;
  pick: (id: string | null) => void;
  edit: (id: string | null) => void;
  /** False when that picture has as many as it takes. */
  add: (picture: string, mark: PictureMark) => boolean;
  move: (id: string, pts: AnnotationPoint[]) => void;
  comment: (id: string, comment: string) => void;
  remove: (id: string) => void;
  undo: () => void;
}

/** The marks of the attached pictures as one list to edit. `put` keeps a picture's new ones in its draft. */
export function usePictureMarks(pictures: MarkedRef[], put: (picture: string, marks: PictureMark[]) => void): PictureMarks {
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [hot, setHot] = useState<string | null>(null);
  const gone = useRef<{ picture: string; mark: PictureMark; at: number }[]>([]);
  const now = useRef({ pictures, put });
  now.current = { pictures, put };
  const does = useMemo(() => {
    const withMark = (id: string) => now.current.pictures.find((p) => p.marks.some((m) => m.id === id));
    const change = (id: string, to: Partial<PictureMark>) => {
      const p = withMark(id);
      if (p) now.current.put(p.id, p.marks.map((m) => (m.id === id ? { ...m, ...to } : m)));
    };
    const edit = (id: string | null) => {
      setEditing(id);
      setPicked(id);
    };
    return {
      setHot,
      edit,
      pick: (id: string | null) => {
        setPicked(id);
        setEditing(null);
      },
      add: (picture: string, mark: PictureMark) => {
        const p = now.current.pictures.find((x) => x.id === picture);
        if (!p || p.marks.length >= ANNOTATIONS_MAX) return false;
        now.current.put(picture, [...p.marks, mark]);
        edit(mark.id);
        return true;
      },
      move: (id: string, pts: AnnotationPoint[]) => change(id, { pts }),
      comment: (id: string, comment: string) => change(id, { comment: comment.slice(0, ANNOTATION_COMMENT_MAX) }),
      remove: (id: string) => {
        const p = withMark(id);
        if (!p) return;
        const at = p.marks.findIndex((m) => m.id === id);
        gone.current.push({ picture: p.id, mark: p.marks[at], at });
        now.current.put(p.id, p.marks.filter((m) => m.id !== id));
        edit(null);
        setHot(null);
      },
      undo: () => {
        const last = gone.current.pop();
        const p = last && now.current.pictures.find((x) => x.id === last.picture);
        if (!p) return;
        now.current.put(p.id, [...p.marks.slice(0, last.at), last.mark, ...p.marks.slice(last.at)]);
        setPicked(last.mark.id);
      },
    };
  }, []);
  return { pictures, picked, editing, hot, ...does };
}

// ---------------------------------------------------------------------------
// The copy a chat message carries

/** Decoded beforehand, since a send waits for nothing. By the picture's own bytes. */
const decoded = new Map<string, HTMLImageElement>();
/** Decode the pictures that are drawn on, and let go of the others. */
export function readyMarked(attachments: readonly PromptAttachment[]): void {
  const wanted = new Set(attachments.flatMap((a) => (a.marks?.length ? [a.data] : [])));
  for (const data of decoded.keys()) if (!wanted.has(data)) decoded.delete(data);
  for (const a of attachments) {
    if (!wanted.has(a.data) || decoded.has(a.data)) continue;
    const img = new Image();
    img.src = `data:${a.mediaType};base64,${a.data}`;
    decoded.set(a.data, img);
  }
}

/** An attachment as it is sent: with a copy that has its annotations drawn on it, unless its picture could not be read. */
export function withMarkedCopy(att: PromptAttachment): PromptAttachment {
  const img = att.marks?.length ? decoded.get(att.data) : undefined;
  if (!img?.complete || !img.naturalWidth) return att;
  const marked = drawMarked(img, att.marks!);
  return marked ? { ...att, marked } : att;
}

function drawMarked(img: HTMLImageElement, marks: readonly PictureMark[]): string | null {
  const { naturalWidth: w, naturalHeight: h } = img;
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const c = canvas.getContext('2d');
  if (!c) return null;
  // JPEG has no clear parts: they are white, not black.
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  c.drawImage(img, 0, 0, w, h);
  c.lineCap = c.lineJoin = 'round';
  // As large on every picture as in Lines, where one is about 640 px across.
  const unit = Math.max(1, Math.sqrt(w * h) / 640);
  for (const { kind, pts } of marks) {
    const path = new Path2D(markPath(kind, pts.map(([x, y]) => [x * w, y * h])));
    for (const [stroke, width] of [['#fff', 6.2], ['#111', 2.6]] as const) {
      c.strokeStyle = stroke;
      c.lineWidth = width * unit;
      c.stroke(path);
    }
  }
  const size = 22 * unit;
  c.font = `700 ${size * 0.62}px system-ui, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  marks.forEach(({ pts: [[px, py]] }, i) => {
    const wide = size * (i > 8 ? 1.28 : 1);
    const x = Math.min(Math.max(px * w, unit * 2), Math.max(0, w - wide - unit * 2));
    const y = Math.min(Math.max(py * h - size, unit * 2), Math.max(0, h - size - unit * 2));
    c.beginPath();
    c.roundRect(x, y, wide, size, [size * 0.28, size * 0.28, size * 0.28, unit]);
    c.fillStyle = '#111';
    c.fill();
    c.strokeStyle = '#fff';
    c.lineWidth = 1.6 * unit;
    c.stroke();
    c.fillStyle = '#fff';
    c.fillText(String(i + 1), x + wide / 2, y + size * 0.53);
  });
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1] ?? null;
}
