import { annotationOn } from '@lines/shared';
import { annotatedCanvas, commentAnnotation, editAnnotation, heatAnnotation, pickAnnotation, removeAnnotation, undoAnnotation, useAnnotations } from '../../lib/annotations';
import { focusKubiLayers } from '../../lib/kubiSelection';
import { AnnotationLines } from './AnnotationLines';

/** The annotations on the session's design that wait to be sent, over the prompt. */
export function DesignAnnotationLines({ sessionId }: { sessionId: string }) {
  const { items, picked, editing, drawing, lost } = useAnnotations(sessionId);
  return (
    <AnnotationLines
      rows={items.map((a, i) => ({ id: a.id, n: i + 1, comment: a.comment, on: annotationOn(a), gone: lost.includes(a.id) }))}
      picked={picked}
      editing={editing}
      hint={drawing}
      onEdit={(id) => editAnnotation(sessionId, id)}
      onComment={(id, comment) => commentAnnotation(sessionId, id, comment)}
      onRemove={(id) => removeAnnotation(sessionId, id)}
      onUndo={() => undoAnnotation(sessionId)}
      onHot={(id) => heatAnnotation(sessionId, id)}
      onDone={() => annotatedCanvas(sessionId)?.focus()}
      onShow={(id) => {
        const a = items.find((x) => x.id === id);
        if (!a) return;
        pickAnnotation(sessionId, id);
        // One on whole layers selects them again; any other is shown by opening its page.
        focusKubiLayers(sessionId, { pageId: a.pageId, items: a.kind === 'layer' ? a.layers : [] });
      }}
    />
  );
}
