# Annotations on designs and pictures

## Purpose

Let the user say what should change on a Kubi design, a 2D or 3D drawing, or a picture attached in Gen AI or
Chat, by pointing at it: a number, a line, a circle or a stroke, each with a comment. The list goes out with the
message, numbered, and the agent gets it in words, with close-ups for the spots it cannot settle from the words alone.

## Entry points

- `web/src/components/annotate/AnnotationLines.tsx` — the rows over the message box
- `web/src/components/annotate/AnnotationsLine.tsx` — the folded line in a sent message and its hover card
- `web/src/components/KubiPane.tsx` — the Design pane's messages from Kubi and its Annotate mode
- `web/src/lib/annotations.ts` — the list that waits to be sent, per session
- `shared/annotations.ts` — what an annotation is, its limits, validation and the words for the agent

## Files

- `shared/annotations.ts`, `shared/promptText.ts`
- `web/src/lib/annotations.ts`, `web/src/lib/promptDraft.ts`, `web/src/lib/pictureMarks.ts`
- `web/src/components/annotate/` (rows, folded line, number tile, picture annotator, marked picture)
- `server/src/sessions.ts`, `server/src/workflows.ts`, `server/src/index.ts`, `server/src/autoGuard.ts`
- `storage/src/gen/marked.ts` — draws the marked copy of a picture for a model
- `shared/genFal.ts` — `regionOf`: a mark as a region for a model that takes regions
- Kubi: `apps/web/utils/annotations/` and `apps/web/components/Annotations/`

## Symbols

- `Annotation`, `AnnotationKind`, `PictureMark`, `readAnnotations`, `readMarks`, `annotationsInWords`, `markPlace`
- `withReferences`, `saidOf`, `tailOf`, `saidIn` — the typed words, and the block that spells out what was pointed at
- `addAnnotation`, `removeAnnotation`, `undoAnnotation`, `takeAnnotations`, `restoreAnnotations`
- `filesSent`, `wholePrompt`, `annotates` — which pictures a model is sent, and how it is told of their marks
- `regionsOf`, `regionOf` — marks as regions, for a model whose provider takes them

## Data flow

- Kubi reports gestures (`annotation`, `annotationRemove`, `annotationPick`, `annotationUndo`, `annotationPicture`);
  Lines keeps the list. Kubi draws what Lines posts (`annotations`, `annotate`). Nothing is stored in the design.
- A send takes the whole list. The message carries `annotations` next to its text; the words for the agent follow
  the typed text in one block, and each close-up is stored with the message and named to the agent by its path.
- Queued, steered, retried, recovered and rewound messages keep their annotations; a queued message that is cut
  short or edited without them deletes their close-ups.
- A picture attached in Gen AI or Chat is drawn for the model in storage (or by the bridge for Chat) before anything
  is paid. A model that takes a markup sheet gets only the marks; one with room gets a marked copy beside the clean
  one; otherwise the positions go in words.

## Tests

- `server/src/annotations.test.ts`, `server/src/promptText.test.ts`, `server/src/sessions.annotations.test.ts`
- `server/src/sessions.pictureMarks.test.ts`, `server/src/kubiEmbed.test.ts`, `server/src/genSchema.test.ts`
- `storage/src/gen/marked.test.ts`
- Kubi: `utils/annotations/*.test.ts` and `components/Annotations/annotations.browser.test.ts`

## Business rules

- A list holds at most 50 annotations, 4,000 characters a comment, and about 64 KB together; a stroke keeps at most
  64 points. What is over the limit is refused, not cut.
- An annotation is on what it was drawn on: a frame, a layer, a drawing and its level. Where that is gone, the row says
  so and nothing is drawn.
- The bridge takes annotations from guests too. It accepts only inline close-up pictures, never an address.
- Annotate shows only when the Kubi document, the bridge and the storage server all support it. Otherwise an unsent
  list goes out as plain numbered text.
- Pictures are sent marked only for a model that follows marks (see `markedAlone` and the markup input in the
  model catalogue); a clip never gets a marked picture.
- Krea 3, FLUX 3.1 and MAI Image take the marked copy beside the picture. Krea's region form (marks as regions of
  the picture, with the high reasoning level) is built and switched off: fal failed every run that had one, so
  `regionsOf` and `regionOf` wait for it to work again.

## Architectural rules

- The Lines side owns the list, its order and its undo. Kubi never stores annotations in the design document.
- The words for the agent are in the text, so every path that copies a message's text carries them; the structured
  `annotations` field is for display and for re-editing.
- Keys inside an annotation are taken before Kubi's own: Delete and Backspace act on a picked annotation only, so
  a selected design layer is never removed by them.

## Related decisions

- None recorded yet.
