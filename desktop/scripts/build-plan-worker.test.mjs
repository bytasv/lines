import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { buildPlanWorker } from './build-plan-worker.mjs';

/** The bundle by itself, as it is in the app: no source and no `node_modules` beside it. */
const read = async (worker, format, text) => {
  const bytes = new Uint8Array(Buffer.from(text, 'latin1')).buffer;
  const task = new Worker(worker, { workerData: { bytes, format, source: {} }, transferList: [bytes], execArgv: [] });
  const [answer] = await once(task, 'message');
  await task.terminate();
  return answer;
};

test('the bundled worker reads CAD files and PDFs without anything beside it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-plan-worker-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const worker = path.join(dir, 'planWorker.mjs');
  await buildPlanWorker(worker);

  // A room of 5 by 4 metres, drawn with every kind of thing walls come in: lines and closed polylines.
  const line = (x0, y0, x1, y1) => `0\nLINE\n8\nWALLS\n10\n${x0}\n20\n${-y0}\n11\n${x1}\n21\n${-y1}\n`;
  const box = (x0, y0, x1, y1) => `0\nLWPOLYLINE\n8\nWALLS\n90\n4\n70\n1\n${[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => `10\n${x}\n20\n${-y}\n`).join('')}`;
  const room = [line(0, 0, 5, 0), line(0, 0.2, 5, 0.2), box(0, 3.8, 5, 4), box(0, 0.2, 0.2, 3.8), box(4.8, 0.2, 5, 3.8)].join('');
  const cad = await read(worker, 'dxf', `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n6\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${room}0\nENDSEC\n0\nEOF\n`);
  assert.deepEqual([cad.reading?.walls.length, cad.reading?.areas.map((a) => a.area)], [4, [16.56]], cad.error);

  const page = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF';
  assert.match((await read(worker, 'pdf', page)).reading?.approximate, /next to no lines/);
});
