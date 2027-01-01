# Plan drawings

## Purpose

The user gives an architect's or surveyor's plan of a house, flat or garden (PDF, DXF or DWG), and the agent
builds it to scale in the session's Kubi document, where both of them move, measure and furnish it. `read_plan`
measures the file; `edit_3d` makes and changes the drawing. A drawing can also be made without a plan.

Kubi's side (the drawing page, its tools and views) is documented in the Kubi repo, `docs/codebase/features/drawings.md`.

## Entry points

- `server/src/mcpWorkflowTools.ts`: the `read_plan` tool, and `edit_3d` with `drawing` or `plan`
- `server/src/planFile.ts` (`readPlan`): finds the file and reads it in a worker thread
- `server/src/planWorker.mjs`: takes lines, fills and texts out of a PDF, DXF or DWG
- `server/src/plan.ts` (`makeSense`): turns them into walls, openings, rooms, things and marks

## Files

- `server/src/planShapes.ts`: what a file draws (`RawPlan`) and plane geometry
- `server/src/planWalls.ts`: walls and what is let into them
- `server/src/planNumbers.ts`: the scale, and the simplest numbers that explain the printed lengths
- `server/src/planBuild.ts`: a reading as `edit_3d` objects, and as text for the agent, with the same ids
- `server/src/kubiScene.ts` (`sceneFromPlan`, `buildFromPlan`): the drawing first, the call's own changes to it second
- `shared/kubiDesign.ts`: kinds, fields, limits and checks shared with the web app
- `server/src/sessions.ts` (`attachmentBlocks`): a CAD attachment reaches the agent as its name, a PDF with its title
- `web/src/lib/kubiSelection.ts`: things picked in a drawing, sent with a message by their ids
- `web/src/lib/kubiEmbed.ts`: the `drawing` feature flag
- `desktop/scripts/build-plan-worker.mjs`: bundles the worker into the desktop app

## Data flow

1. The agent calls `read_plan`, with a file or for the plan attached last. `findPlan` accepts files in the session's
   folders and the chat's own attachments, nothing else.
2. A worker reads the file. `makeSense` finds the scale from the printed lengths (or a CAD file's unit from its doors),
   then walls, openings and rooms, and lists what was checked, what does not add up and what was assumed.
3. `edit_3d` with `plan` reads the file again the same way and sends the objects to Kubi, so no number passes through
   the model. What was read comes locked, with guessed heights marked.
4. Later changes name single objects by id. What the user moved stays where it is.

## Business rules

- A plan may be 64 MB, takes at most 60 seconds and 1.5 GB of memory to read, and may hold up to 1,000 m and 1,000 things.
- A scan or a sheet without a scale is `approximate`: its texts and lengths come back, and nothing is built from it.
- Heights are not on a plan. They are guesses, marked `guessed` until somebody sets them, and the agent is told to say so.
- Without `drawing` in Kubi's `ready.features`, drawing calls are refused with a request to reload the Design pane.
- A drawing is not kept in the asset library; a 3D picture is.
- While the agent changes things in a drawing, the things it names are marked on the drawing (out of focus, with dots
  on them and where new ones will be). The marks are view state only; see [kubi-design-pane](kubi-design-pane.md#what-the-agent-is-working-on).

## Architectural rules

- `plan.ts` and its helpers know no file format and no agent, so Claude and GPT sessions get the same numbers.
- The readers (`pdfjs-dist`, `@node-projects/acad-ts`) load only in the worker, which is thrown away after each read.
- The worker bundle keeps class names: the CAD library looks its classes up by name, and without them a drawing is
  empty with no error.

## Tests

- `server/src/plan.test.ts`, `server/src/kubiScene.test.ts`, `server/src/kubiSelection.test.ts`
- `server/src/providerParity.test.ts` (how CAD files and PDFs reach both providers)
- `desktop/scripts/build-plan-worker.test.mjs` (the bundled worker still reads)

Not tried by a machine: a turn of a real model with a plan attached.

## Related

- [kubi-design-pane](kubi-design-pane.md), [workflow-mcp-tools](workflow-mcp-tools.md)
