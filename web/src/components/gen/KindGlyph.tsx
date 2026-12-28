import { IconCube, IconPhoto, IconVideo, IconVolume } from '@tabler/icons-react';
import type { AssetKind } from '@lines/shared';

/** Outlines that stay apart at 13px: a frame, a camera, a speaker, a cube. */
const GLYPHS = { image: IconPhoto, video: IconVideo, audio: IconVolume, '3d': IconCube };

export function KindGlyph({ kind, size = 14 }: { kind: AssetKind; size?: number }) {
  const Glyph = GLYPHS[kind];
  return <Glyph size={size} style={{ flexShrink: 0 }} aria-hidden />;
}

/** Type pills, each with its type's icon. "All" is no type and has none. Where there is little room the icon is all there is of the others (assets.css). */
export const kindPills = <V extends string>(items: { value: V; label: string }[]) =>
  items.map(({ value, label }) => ({
    value,
    'aria-label': label,
    label:
      value in GLYPHS ? (
        <>
          <KindGlyph kind={value as string as AssetKind} size={13} />
          <span className="lines-gen-kind-word">{label}</span>
        </>
      ) : (
        label
      ),
  }));
