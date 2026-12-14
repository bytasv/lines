import { useState } from 'react';
import { createPortal } from 'react-dom';
import { IconPhotoPlus, IconUpload } from '@tabler/icons-react';
import { dragFilesLabel, type DragFiles, type DropZone } from '../lib/fileDrag';
import styles from './FileDrop.module.css';

/**
 * Dims the app while a file drag is over the window. The target lifts above it
 * (Composer.module.css), so it reads as where the files land. Never takes
 * pointer events.
 */
export function FileDropScrim({ active }: { active: boolean }) {
  return createPortal(<div className={styles.scrim} data-active={active || undefined} aria-hidden />, document.body);
}

/**
 * The target's own overlay: "Drop to attach" while the drag is elsewhere in the
 * window, "Release to attach" once it is over the target. Stays mounted and
 * fades; the last zone and files are kept so the text holds while fading out.
 */
export function FileDropPanel({ zone, files }: { zone: DropZone; files: DragFiles | null }) {
  const [shown, setShown] = useState({ zone, files });
  if (zone !== 'off' && (shown.zone !== zone || shown.files !== files)) setShown({ zone, files });
  const hot = shown.zone === 'target';
  const label = dragFilesLabel(shown.files);
  const Icon = shown.files?.images ? IconPhotoPlus : IconUpload;
  return (
    <div className={styles.panel} data-zone={zone} aria-hidden>
      <div className={styles.content}>
        <div className={styles.badge}>
          <Icon size={20} stroke={1.8} />
        </div>
        <div className={styles.text}>
          <div className={styles.titleRow}>
            <span key={hot ? 'hot' : 'ready'} className={styles.title}>
              {hot ? 'Release to attach' : 'Drop to attach'}
            </span>
            {label && <span className={styles.pill}>{label}</span>}
          </div>
          <span className={styles.hint}>{hot ? 'Adds to your next message' : 'Anywhere in the window works'}</span>
        </div>
      </div>
    </div>
  );
}
