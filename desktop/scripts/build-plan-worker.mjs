/**
 * The worker that reads a user's plan (PDF, DXF, DWG), as one file with its libraries in it: the bridge
 * starts it by its name, beside its own file (server/src/planFile.ts).
 *
 * The CAD library looks its classes up by name, so the names have to survive the bundling: without them
 * a drawing comes out empty, and nothing says why. Left out is what the worker never gets to here: tsx
 * loads its TypeScript when it runs from source, and `canvas` and `path2d` are pdf.js' optional way to
 * draw pages.
 */
import { build } from 'esbuild';
import path from 'node:path';

const ENTRY = path.resolve(import.meta.dirname, '../../server/src/planWorker.mjs');

export const buildPlanWorker = (outfile) =>
  build({
    entryPoints: [ENTRY],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    keepNames: true,
    external: ['tsx/esm/api', 'canvas', 'path2d'],
    // pdf.js asks for `require` where it finds itself in Node (see ESM_REQUIRE_SHIM in build.mjs).
    banner: { js: "import{createRequire as __linesCreateRequire}from'node:module';const require=__linesCreateRequire(import.meta.url);" },
    logLevel: 'warning',
  });
