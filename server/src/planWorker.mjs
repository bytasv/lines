// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

/**
 * Reads a plan's file (PDF, DXF or DWG) as what it draws: plain shapes, x to the right and y down, in
 * the file's own unit (`RawPlan` in planShapes.ts). Nothing here knows what a wall is; plan.ts makes
 * sense of the shapes, and what it says is the answer.
 *
 * A disposable worker of its own (planFile.ts): the file is somebody else's, its readers are large, and
 * a drawing of sixty thousand lines takes a while to think about. One that hangs or eats memory must not
 * take the bridge with it. JavaScript, as the desktop app has it beside the bridge under this very name,
 * bundled with its libraries.
 */
import { parentPort, workerData } from 'node:worker_threads';

/**
 * Past this on one layer, in one kind of block or with one pen it is a hatching, a tree leaf by leaf or a map. Each has a
 * share of its own: whatever comes first in a file must not keep its walls out.
 */
const MAX_LINES = 60_000;
const MAX_SHAPES = 20_000;
/** And so many times that all together: more, and what makes sense of it would take minutes. */
const MAX_SHARES = 4;
const MAX_TEXTS = 5_000;
/** How deep blocks inside blocks are followed. */
const MAX_DEPTH = 8;

/** A reason to say to the agent as it is, unlike a library's own error. */
class PlanError extends Error {}
/** What to ask for when a file is not what its reader takes it for. */
const UNREADABLE = {
  pdf: 'This PDF could not be read. Ask for it exported again, or for the DWG or DXF it was made from.',
  dxf: 'This DXF could not be read. Ask for it saved again as DXF, or as DWG or PDF.',
  dwg: 'This DWG could not be read. Ask for the same drawing as DXF (every CAD program saves one) or as PDF.',
};

const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const on = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const boxOf = (points) => {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
};
/** What both boxes cover: one box, or none. */
const meet = (a, b) => {
  const box = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return box[2] > box[0] && box[3] > box[1] ? [box] : [];
};
const holds = ([x0, y0, x1, y1], [x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
/** What of a line lies in a box: one line, or none. */
function within(box, a, b) {
  if (holds(box, a) && holds(box, b)) return [[a, b]];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  let [from, to] = [0, 1];
  for (const [way, room] of [[-dx, a[0] - box[0]], [dx, box[2] - a[0]], [-dy, a[1] - box[1]], [dy, box[3] - a[1]]]) {
    if (way === 0 && room < 0) return [];
    if (way < 0) from = Math.max(from, room / way);
    if (way > 0) to = Math.min(to, room / way);
  }
  return from < to ? [[from, to].map((t) => [a[0] + dx * t, a[1] + dy * t])] : [];
}
const hex = (rgb) => `#${Array.from(rgb, (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/** An empty answer, and how shapes get into it while there is room. */
function plan(format) {
  const out = { format, unitCm: null, fills: [], lines: [], curves: [], circles: [], rings: [], texts: [], dims: [], blocks: [], marks: [], images: [], layers: {}, hidden: {}, cut: [] };
  const taken = new Map();
  const room = (list, max, { layer, block, color, width }) => {
    const name = out.blocks[block]?.name ?? layer;
    const share = `${list} ${name} ${layer} ${layer === undefined ? `${color} ${width}` : ''}`;
    const count = taken.get(share) ?? 0;
    if (count < max && out[list].length < max * MAX_SHARES) return taken.set(share, count + 1);
    if (!out.cut.includes(name ?? '')) out.cut.push(name ?? '');
    return false;
  };
  return {
    out,
    line: (a, b, more) => (a[0] !== b[0] || a[1] !== b[1]) && room('lines', MAX_LINES, more) && out.lines.push({ a, b, ...more }),
    push: (list, item) => room(list, list === 'texts' ? MAX_TEXTS : MAX_SHAPES, item) && out[list].push(item),
  };
}

// ── PDF ──────────────────────────────────────────────────────────────────────────────────────────

/** Points on a Bézier curve after its start, close enough to tell an arc by. */
function curve(p0, p1, p2, p3) {
  const out = [];
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    const u = 1 - t;
    out.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
  }
  return out;
}

/** A path as the points of its parts, on the page. `round`: it has curves. */
function partsOf(OPS, [ops, args], ctm) {
  const parts = [];
  let k = 0;
  let at = [0, 0];
  let round = false;
  const put = (x, y) => {
    at = [x, y];
    parts.at(-1)?.points.push(on(ctm, x, y));
  };
  const bend = (c1, c2, to) => {
    round = true;
    for (const p of curve(at, c1, c2, to)) parts.at(-1)?.points.push(on(ctm, ...p));
    at = to;
  };
  for (const op of ops) {
    if (op === OPS.moveTo) {
      parts.push({ points: [], closed: false });
      put(args[k++], args[k++]);
    } else if (op === OPS.lineTo) put(args[k++], args[k++]);
    else if (op === OPS.curveTo) {
      bend([args[k], args[k + 1]], [args[k + 2], args[k + 3]], [args[k + 4], args[k + 5]]);
      k += 6;
    } else if (op === OPS.curveTo2) {
      bend(at, [args[k], args[k + 1]], [args[k + 2], args[k + 3]]);
      k += 4;
    } else if (op === OPS.curveTo3) {
      bend([args[k], args[k + 1]], [args[k + 2], args[k + 3]], [args[k + 2], args[k + 3]]);
      k += 4;
    } else if (op === OPS.rectangle) {
      const [x, y, w, h] = [args[k++], args[k++], args[k++], args[k++]];
      parts.push({ points: [on(ctm, x, y), on(ctm, x + w, y), on(ctm, x + w, y + h), on(ctm, x, y + h)], closed: true });
      at = [x, y];
    } else if (op === OPS.closePath && parts.length) parts.at(-1).closed = true;
  }
  return { parts: parts.filter((p) => p.points.length > 1), round };
}

/** The colour of the marks somebody drew over the plan, and where: their own drawing says both, whatever program made them. */
const MARKS = new Set(['Square', 'Circle', 'Polygon', 'PolyLine', 'Line', 'Ink', 'Highlight', 'FreeText', 'Stamp', 'Text']);

async function readPdf(bytes, wanted) {
  // First: it puts the reading half where the other one looks for it, so no second file is fetched.
  await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const { getDocument, OPS, AnnotationMode } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let doc;
  try {
    doc = await getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, stopAtErrors: false, verbosity: 0 }).promise;
  } catch (err) {
    if (err?.name === 'PasswordException') throw new PlanError('This PDF is locked with a password: ask for one without.');
    throw new PlanError('This file could not be read as a PDF: it is damaged, or not a PDF at all.');
  }
  if (wanted < 1 || wanted > doc.numPages) throw new PlanError(`There is no page ${wanted}: the PDF has ${doc.numPages}.`);
  const page = await doc.getPage(wanted);
  const view = page.getViewport({ scale: 1 });
  const { out, line, push } = plan('pdf');
  Object.assign(out, { unitCm: 2.54 / 72, page: wanted, pages: doc.numPages, size: [view.width, view.height] });

  /** Which layers are switched on when it is opened. */
  const layers = await doc.getOptionalContentConfig({ intent: 'display' }).catch(() => null);
  const annotations = new Map((await page.getAnnotations()).map((a) => [a.id, a]));
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: AnnotationMode.ENABLE });

  /** `clip`: the windows things are drawn through, as boxes: at first the page itself. */
  let s = { ctm: view.transform, fill: '#000000', stroke: '#000000', width: 1, clip: [[0, 0, view.width, view.height]] };
  const stack = [];
  const save = () => stack.push({ ...s });
  const restore = () => (s = stack.pop() ?? s);
  /** Marked content that is switched off, or inside of what is; and groups that only mask others. */
  const content = [];
  const masks = [];
  const isHidden = () => content.includes(true) || masks.includes(true);
  /** Every piece of marked content in the order they begin, as the page's text has them too. `form`: it may be a form's own mark. */
  const begun = [];
  const clipTo = (boxes) => {
    const seen = boxes.flatMap((b) => s.clip.flatMap((c) => meet(b, c)));
    s.clip = seen.length > 500 ? [boxOf(seen.flatMap(([x0, y0, x1, y1]) => [[x0, y0], [x1, y1]]))] : seen;
  };
  const clipToForm = (box, matrix) => {
    const ctm = matrix ? mul(s.ctm, matrix) : s.ctm;
    if (box) clipTo([boxOf([[0, 1], [2, 1], [2, 3], [0, 3]].map(([i, k]) => on(ctm, box[i], box[k])))]);
  };
  let path = null;
  let clipping = false;
  let mark = null;
  /** The marks that were drawn here, by their own look or the one their kind has. */
  const looked = new Set();

  /** `wound`: painted by the rule that asks which way round the parts of a path run. */
  const paint = ({ fill, stroke, wound }) => {
    if (clipping && path) {
      // As boxes, what windows in a plan's paint are; and only what the windows around them let through.
      clipTo(path.parts.map((p) => boxOf(p.points)));
      clipping = false;
    }
    if (path && (fill || stroke) && !isHidden()) {
      const { parts, round } = path;
      if (mark) {
        for (const p of parts) mark.points.push(...p.points);
        if (fill) mark.fill ??= s.fill;
        if (stroke) mark.stroke ??= s.stroke;
      } else {
        const pen = { color: s.stroke, width: s.width * Math.sqrt(Math.abs(s.ctm[0] * s.ctm[3] - s.ctm[1] * s.ctm[2])) };
        const shows = (points) => s.clip.some((c) => meet(c, boxOf(points)).length);
        const first = out.fills.length;
        if (fill) for (const p of parts) if (shows(p.points)) push('fills', { points: p.points, color: s.fill, clip: s.clip, ...(parts.length > 1 ? { of: first, wound } : {}) });
        if (stroke) {
          const draw = (a, b) => s.clip.forEach((c) => within(c, a, b).forEach(([p, q]) => line(p, q, pen)));
          for (const p of parts) {
            if ((round || p.points.length > 6) && p.points.some((q) => s.clip.some((c) => holds(c, q)))) push('curves', { points: p.points });
            for (let i = 1; i < p.points.length; i++) draw(p.points[i - 1], p.points[i]);
            const [first, last] = [p.points[0], p.points.at(-1)];
            // Closed, or drawn back to where it began.
            if (p.closed || Math.hypot(last[0] - first[0], last[1] - first[1]) < 0.05) {
              draw(last, first);
              if (!fill && p.points.length > 2 && shows(p.points)) push('rings', { points: p.points, color: s.stroke, clip: s.clip });
            }
          }
        }
      }
    }
    path = null;
  };

  const putMark = ({ known, points, ...rest }) => {
    const there = ([x0, y0, x1, y1]) => [on(view.transform, x0, y0), on(view.transform, x1, y1)];
    if (!points.length && !known?.rect) return;
    // As large as it was drawn: its paint leaves out the border.
    const whole = known?.rect && !known.lineCoordinates && rest.kind !== 'Ink' && rest.kind !== 'Polygon' && rest.kind !== 'PolyLine';
    push('marks', { ...rest, box: boxOf(points.length && !whole ? points : there(known.rect)), ...(known?.lineCoordinates ? { points: there(known.lineCoordinates) } : {}) });
  };

  for (let i = 0; i < fnArray.length; i++) {
    const a = argsArray[i];
    switch (fnArray[i]) {
      case OPS.save:
        save();
        break;
      case OPS.beginGroup:
        save();
        masks.push(!!a[0]?.smask);
        clipToForm(a[0]?.bbox, a[0]?.matrix);
        break;
      case OPS.endGroup:
        masks.pop();
        restore();
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        restore();
        break;
      case OPS.transform:
        s.ctm = mul(s.ctm, a);
        break;
      case OPS.paintFormXObjectBegin:
        save();
        if (a[0]) s.ctm = mul(s.ctm, a[0]);
        clipToForm(a[1]);
        break;
      case OPS.setLineWidth:
        s.width = a[0];
        break;
      case OPS.setFillRGBColor:
        s.fill = hex([a[0], a[1], a[2]]);
        break;
      case OPS.setStrokeRGBColor:
        s.stroke = hex([a[0], a[1], a[2]]);
        break;
      case OPS.setFillColorN:
      case OPS.shadingFill:
        // A pattern: hatching, or a gradient. There is no one colour to say.
        s.fill = 'pattern';
        break;
      case OPS.beginMarkedContentProps:
      case OPS.beginMarkedContent:
        content.push(a?.[0] === 'OC' && !!layers && !layers.isVisible(a[1]));
        begun.push({ hidden: content.includes(true), form: fnArray[i + 1] === OPS.beginGroup || fnArray[i + 1] === OPS.paintFormXObjectBegin });
        break;
      case OPS.endMarkedContent:
        content.pop();
        break;
      case OPS.clip:
      case OPS.eoClip:
        clipping = true;
        break;
      case OPS.constructPath:
        path = partsOf(OPS, a, s.ctm);
        break;
      case OPS.fill:
      case OPS.eoFill:
        paint({ fill: true, wound: fnArray[i] === OPS.fill });
        break;
      case OPS.stroke:
      case OPS.closeStroke:
        if (fnArray[i] === OPS.closeStroke && path?.parts.length) path.parts.at(-1).closed = true;
        paint({ stroke: true });
        break;
      case OPS.fillStroke:
      case OPS.eoFillStroke:
      case OPS.closeFillStroke:
      case OPS.closeEOFillStroke:
        paint({ fill: true, stroke: true, wound: fnArray[i] === OPS.fillStroke || fnArray[i] === OPS.closeFillStroke });
        break;
      case OPS.endPath:
        paint({});
        break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
        if (!isHidden()) push('images', boxOf([on(s.ctm, 0, 0), on(s.ctm, 1, 0), on(s.ctm, 1, 1), on(s.ctm, 0, 1)]));
        break;
      case OPS.beginAnnotation: {
        const known = annotations.get(a[0]);
        mark = { known, kind: known?.subtype ?? 'Mark', points: [], text: textOf(known) };
        save();
        s = { ...s, ctm: mul(mul(view.transform, a[2]), a[3]), fill: '#000000', stroke: '#000000', width: 1, clip: [[0, 0, view.width, view.height]] };
        break;
      }
      case OPS.endAnnotation:
        restore();
        if (mark && MARKS.has(mark.kind)) {
          looked.add(mark.known);
          putMark(mark);
        }
        mark = null;
        break;
    }
  }
  // One whose look is written nowhere: where it is, is all there is to say.
  for (const known of annotations.values()) {
    if (MARKS.has(known.subtype) && !looked.has(known)) putMark({ known, kind: known.subtype, points: [], text: textOf(known), ...(known.color ? { stroke: hex(known.color) } : {}) });
  }

  // Text says what marked content it is in by where it comes, not by its layer. The mark a form has of its own is missing there.
  const { items } = await page.getTextContent({ includeMarkedContent: true });
  const count = items.filter((item) => item.type?.startsWith('begin')).length;
  const marked = [begun, begun.filter((b) => !b.form)].find((some) => some.length === count) ?? [];
  const inside = [];
  let next = 0;
  for (const item of items) {
    if (item.type?.startsWith('begin')) inside.push(!!marked[next++]?.hidden);
    else if (item.type === 'endMarkedContent') inside.pop();
    if (!item.str?.trim() || inside.at(-1)) continue;
    const m = mul(view.transform, item.transform);
    const size = Math.hypot(m[2], m[3]);
    const run = Math.hypot(m[0], m[1]) || 1;
    push('texts', { text: item.str, at: [m[4], m[5]], dir: [m[0] / run, m[1] / run], length: item.width, size });
  }
  await doc.destroy();
  return out;
}

const textOf = (annotation) => (annotation?.contentsObj?.str || annotation?.textContent?.join(' ') || '').trim().slice(0, 200);

// ── CAD ──────────────────────────────────────────────────────────────────────────────────────────

/** Centimetres in one unit of a CAD file, by the number it says its unit with. */
const UNIT_CM = { 1: 2.54, 2: 30.48, 4: 0.1, 5: 1, 6: 100, 10: 91.44, 14: 10, 21: 30.48 };
const DRAWN = new Set(['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES']);
/** Entities whose points are in their own plane. All others say where they are in the drawing itself, whichever way they face. */
const FLAT = new Set(['LwPolyline', 'Polyline2D', 'Arc', 'Circle', 'Solid', 'Hatch', 'TextEntity', 'AttributeEntity', 'Insert']);

/**
 * A DXF without the sections that draw nothing, and without pairs whose number no DXF has. Programs
 * put data of their own there, and one odd pair among it made the reader give up the whole file.
 * A layer that is switched off, which a DXF says with a colour below zero, is frozen as well: the
 * reader takes such a colour for a large one, and the layer for one that is on.
 */
function trimDxf(bytes) {
  const latin = new TextDecoder('latin1');
  const out = [];
  let entry = '';
  let i = 0;
  const line = () => {
    const start = i;
    while (i < bytes.length && bytes[i] !== 10) i++;
    const text = latin.decode(bytes.subarray(start, i)).trim();
    if (i < bytes.length) i++;
    return text;
  };
  while (i < bytes.length) {
    const start = i;
    const code = Number(line());
    const value = line();
    if (code === 0 && value === 'SECTION') {
      const inside = i;
      line();
      const name = line();
      i = inside;
      if (!DRAWN.has(name)) {
        for (let end = false; i < bytes.length && !end; ) {
          const [c, v] = [line(), line()];
          end = Number(c) === 0 && v === 'ENDSEC';
        }
        continue;
      }
    }
    if (code === 0) entry = value;
    if (entry === 'LAYER' && code === 62 && Number(value) < 0) out.push(Buffer.from(`62\n${-value}\n70\n1\n`));
    else if (code >= -5 && code <= 1071) out.push(bytes.subarray(start, i));
  }
  return new Uint8Array(Buffer.concat(out));
}

async function openCad(bytes, format) {
  const { DwgReader, DxfReader } = await import('@node-projects/acad-ts');
  const quiet = () => undefined;
  try {
    if (format === 'dwg') return DwgReader.readFromStream(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), quiet);
    return DxfReader.readFromStream(DxfReader.isBinaryStream(bytes) ? bytes : trimDxf(bytes), quiet);
  } catch {
    throw new PlanError(UNREADABLE[format]);
  }
}

const TURN = Math.PI * 2;

/** Points on an arc, both ends included, one every ten degrees or so. */
function arcPoints([x, y], r, from, sweep) {
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 18)));
  return Array.from({ length: steps + 1 }, (_, i) => [x + r * Math.cos(from + (sweep * i) / steps), y + r * Math.sin(from + (sweep * i) / steps)]);
}

/** A polyline's points with its bulges drawn out, and whether it has any. */
function pointsOf(vertices, closed) {
  const points = [];
  let round = false;
  vertices.forEach(({ location: { x, y }, bulge }, i) => {
    points.push([x, y]);
    const next = vertices[i + 1] ?? (closed ? vertices[0] : null);
    if (!bulge || !next) return;
    round = true;
    const [dx, dy] = [next.location.x - x, next.location.y - y];
    const chord = Math.hypot(dx, dy);
    if (!chord) return;
    const sweep = 4 * Math.atan(bulge);
    const r = chord / 2 / Math.sin(Math.abs(sweep) / 2);
    const h = (r * Math.cos(sweep / 2) * Math.sign(bulge)) / chord;
    const c = [x + dx / 2 - dy * h, y + dy / 2 + dx * h];
    points.push(...arcPoints(c, r, Math.atan2(y - c[1], x - c[0]), sweep).slice(1, -1));
  });
  return { points, round };
}

async function readCad(bytes, format, show) {
  const doc = await openCad(bytes, format);
  const { out, line, push } = plan(format);
  const { insUnits } = doc.header ?? {};
  out.unitCm = UNIT_CM[insUnits] ?? null;

  const seen = new Map();
  const unread = {};
  /** `m`: from the entity's own space to the drawing's, y turned down. `via`: the layer and block it was placed by. */
  const walk = (entities, m, depth, via) => {
    for (const e of entities) {
      const own = e.layer?.name ?? '0';
      // What a block draws on layer 0 is on the layer the block was put on.
      const layer = own === '0' && via.layer ? via.layer : own;
      if (e.isInvisible) continue;
      if (!shown(e.layer) && !show.includes(own.toLowerCase())) {
        out.hidden[own] = (out.hidden[own] ?? 0) + 1;
        continue;
      }
      out.layers[layer] = (out.layers[layer] ?? 0) + 1;
      const color = colorOf(e, via.color);
      const tag = { layer, color, ...(via.block !== undefined ? { block: via.block } : {}) };
      // What is flat lies in a plane of its own. Seen from below, as some programs draw it, that is mirrored in x.
      const flip = FLAT.has(e.constructor.name) && e.normal && e.normal.z < 0 ? [-1, 0, 0, 1, 0, 0] : null;
      const t = flip ? mul(m, flip) : m;
      const put = (p) => on(t, p.x, p.y);
      const path = ({ points, round }, closed) => {
        const there = points.map(([x, y]) => on(t, x, y));
        if (round) push('curves', { points: there, ...tag });
        for (let i = 1; i < there.length; i++) line(there[i - 1], there[i], tag);
        if (closed && there.length > 2) {
          line(there.at(-1), there[0], tag);
          push('rings', { points: there, ...tag });
        }
      };
      switch (e.constructor.name) {
        case 'Line':
          line(put(e.startPoint), put(e.endPoint), tag);
          break;
        case 'LwPolyline':
          path(pointsOf(e.vertices, e.isClosed), e.isClosed);
          break;
        case 'Polyline2D':
        case 'Polyline3D':
          path(pointsOf([...e.vertices].filter((v) => v.location), e.isClosed), e.isClosed);
          break;
        case 'Arc': {
          let sweep = e.endAngle - e.startAngle;
          if (sweep <= 0) sweep += TURN;
          push('curves', { points: arcPoints([e.center.x, e.center.y], e.radius, e.startAngle, sweep).map(([x, y]) => on(t, x, y)), ...tag });
          break;
        }
        case 'Circle': {
          const scale = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2]));
          push('circles', { at: put(e.center), r: e.radius * scale, ...tag });
          break;
        }
        case 'Ellipse':
        case 'Spline': {
          const points = smooth(e);
          if (points.length > 2) path({ points, round: true }, e.constructor.name === 'Ellipse' ? e.isFullEllipse : e.isClosed);
          break;
        }
        case 'Solid':
          push('fills', { points: [e.firstCorner, e.secondCorner, e.fourthCorner, e.thirdCorner].map(put), ...tag });
          break;
        case 'Hatch': {
          const first = out.fills.length;
          for (const each of e.paths ?? []) {
            const points = hatchPoints(each).map(([x, y]) => on(t, x, y));
            if (points.length > 2) push('fills', { points, ...tag, of: first });
          }
          break;
        }
        case 'MLine':
          multiline(e).forEach((points) => path({ points }, false));
          break;
        case 'TextEntity':
        case 'MText':
        case 'AttributeEntity': {
          const text = (e.constructor.name === 'MText' ? e.plainText : e.value) ?? '';
          if (text.trim()) push('texts', cadText(e, text, t, layer));
          break;
        }
        case 'DimensionLinear':
        case 'DimensionAligned':
          dimension(e, t, tag);
          break;
        case 'Insert': {
          if (e.attributes) walk(e.attributes, m, depth, { ...via, layer });
          const block = e.block;
          if (!block || depth >= MAX_DEPTH) break;
          insert(e, block, t, layer, tag, depth);
          break;
        }
        case 'ProxyEntity':
        case 'UnknownEntity':
          unread[layer] = (unread[layer] ?? 0) + 1;
          break;
      }
    }
  };

  const insert = (e, block, t, layer, tag, depth) => {
    const origin = block.blockEntity?.basePoint ?? { x: 0, y: 0 };
    const [c, si] = [Math.cos(e.rotation), Math.sin(e.rotation)];
    for (let row = 0; row < Math.max(1, e.rowCount || 1); row++) {
      for (let column = 0; column < Math.max(1, e.columnCount || 1); column++) {
        const [ox, oy] = [column * (e.columnSpacing || 0), row * (e.rowSpacing || 0)];
        const at = mul(mul(t, [c, si, -si, c, e.insertPoint.x, e.insertPoint.y]), mul([1, 0, 0, 1, ox, oy], mul([e.xScale, 0, 0, e.yScale, 0, 0], [1, 0, 0, 1, -origin.x, -origin.y])));
        let index = tag.block;
        // The outermost is the thing: what is inside of it is how it is drawn.
        if (index === undefined && !block.isAnonymous) {
          const box = extent(block, seen);
          index = out.blocks.length;
          if (box) push('blocks', { name: block.name, layer, color: tag.color, at: on(at, origin.x, origin.y), corners: [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => on(at, x, y)) });
          if (out.blocks.length === index) index = undefined;
        }
        walk(block.entities, at, depth + 1, { layer, color: tag.color, ...(index !== undefined ? { block: index } : {}) });
      }
    }
  };

  const dimension = (e, t, tag) => {
    const [a, b] = [on(t, e.firstPoint.x, e.firstPoint.y), on(t, e.secondPoint.x, e.secondPoint.y)];
    // Along the line it is written on, which for an upright one is not from point to point.
    const angle = e.constructor.name === 'DimensionLinear' ? e.rotation : Math.atan2(e.secondPoint.y - e.firstPoint.y, e.secondPoint.x - e.firstPoint.x);
    const way = [t[0] * Math.cos(angle) + t[2] * Math.sin(angle), t[1] * Math.cos(angle) + t[3] * Math.sin(angle)];
    const long = Math.hypot(...way) || 1;
    const dir = [way[0] / long, way[1] / long];
    const own = (e.text ?? '').replace(/<>/g, '').trim();
    push('dims', { a, b, dir, drawn: Math.abs((b[0] - a[0]) * dir[0] + (b[1] - a[1]) * dir[1]), ...(own ? { text: own } : {}), layer: tag.layer });
  };

  const space = [...(doc.modelSpace?.entities ?? [])];
  walk(space.length ? space : (doc.paperSpace?.entities ?? []), [1, 0, 0, -1, 0, 0], 0, {});
  if (Object.keys(unread).length) out.unread = unread;
  return out;
}

const shown = (layer) => !layer || (layer.isOn !== false && !(Number(layer.layerFlags ?? 0) & 1));

function colorOf(e, placed) {
  try {
    if (e.color?.isByBlock) return placed ?? '#000000';
    return hex(e.getActiveColor().getRgb());
  } catch {
    return '#000000';
  }
}

function smooth(e) {
  try {
    return (e.polygonalVertexes(48) ?? []).map(({ x, y }) => [x, y]);
  } catch {
    return (e.fitPoints?.length ? e.fitPoints : (e.controlPoints ?? [])).map(({ x, y }) => [x, y]);
  }
}

function hatchPoints(path) {
  const out = [];
  for (const edge of path.edges ?? []) {
    if (edge.vertices) return pointsOf(edge.vertices.map((v) => ({ location: v, bulge: v.z })), true).points;
    if (edge.start && edge.end) out.push([edge.start.x, edge.start.y]);
    else {
      try {
        out.push(...edge.polygonalVertexes(24).map(({ x, y }) => [x, y]));
      } catch {
        // An edge of no shape: the others still go around.
      }
    }
  }
  return out;
}

/** The lines of a multiline: each runs beside the points at its own distance. */
function multiline({ vertices }) {
  const lines = [];
  for (const { position, miter, segments } of vertices ?? []) {
    segments.forEach(({ parameters }, i) => {
      const off = parameters[0] ?? 0;
      (lines[i] ??= []).push([position.x + miter.x * off, position.y + miter.y * off]);
    });
  }
  return lines;
}

/** A text's place as a PDF gives it: where its first line starts, which way it runs and how far. */
function cadText(e, text, t, layer) {
  const turn = e.rotation ?? 0;
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const size = e.height || 1;
  const wide = Math.max(...lines.map((l) => l.length)) * size * 0.75;
  // Nine places a text may hang from; 1–3 are its top, 1, 4 and 7 its left.
  const hang = e.constructor.name === 'MText' ? Number(e.attachmentPoint) || 1 : 7;
  const aligned = e.constructor.name !== 'MText' && Number(e.horizontalAlignment) > 0 && e.alignmentPoint;
  const from = aligned ? e.alignmentPoint : e.insertPoint;
  const back = aligned ? ({ 1: 0.5, 2: 1, 4: 0.5 }[Number(e.horizontalAlignment)] ?? 0) : ((hang - 1) % 3) / 2;
  const tall = lines.length * size * 1.6;
  const down = hang <= 3 ? size : hang <= 6 ? size - tall / 2 : size - tall;
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const start = [from.x - c * wide * back + s * down, from.y - s * wide * back - c * down];
  const at = on(t, ...start);
  const end = on(t, start[0] + c, start[1] + s);
  const scale = Math.hypot(end[0] - at[0], end[1] - at[1]) || 1;
  return { text: lines.join('\n'), at, dir: [(end[0] - at[0]) / scale, (end[1] - at[1]) / scale], length: wide * scale, size: size * scale, layer };
}

/** The box a block's drawing fills, in its own space. */
function extent(block, seen, depth = 0) {
  if (seen.has(block)) return seen.get(block);
  seen.set(block, null);
  const points = [];
  for (const e of block.entities) {
    const kind = e.constructor.name;
    if (kind === 'AttributeDefinition' || kind === 'MText' || kind === 'TextEntity' || kind.startsWith('Dimension')) continue;
    if (kind === 'Insert') {
      const inner = e.block && depth < MAX_DEPTH ? extent(e.block, seen, depth + 1) : null;
      if (!inner) continue;
      const origin = e.block.blockEntity?.basePoint ?? { x: 0, y: 0 };
      const [c, s] = [Math.cos(e.rotation), Math.sin(e.rotation)];
      for (const [x, y] of [[inner[0], inner[1]], [inner[2], inner[1]], [inner[2], inner[3]], [inner[0], inner[3]]]) {
        const [px, py] = [(x - origin.x) * e.xScale, (y - origin.y) * e.yScale];
        points.push([e.insertPoint.x + c * px - s * py, e.insertPoint.y + s * px + c * py]);
      }
      continue;
    }
    try {
      const { min, max } = e.getBoundingBox() ?? {};
      if (min && max && [min.x, min.y, max.x, max.y].every(Number.isFinite)) points.push([min.x, min.y], [max.x, max.y]);
    } catch {
      // It has no extent of its own.
    }
  }
  const box = points.length ? boxOf(points) : null;
  seen.set(block, box);
  return box;
}

// ── The one job ──────────────────────────────────────────────────────────────────────────────────

const { bytes, format, source, typescript } = workerData;
try {
  // Running from source, the modules beside this one are TypeScript, which on some versions of Node a
  // thread does not load just because the bridge does.
  if (typescript) (await import('tsx/esm/api')).register();
  const { makeSense } = await import('./plan.ts');
  const data = new Uint8Array(bytes);
  const raw = format === 'pdf' ? await readPdf(data, source.page ?? 1) : await readCad(data, format, (source.walls ?? []).map((l) => l.toLowerCase()));
  parentPort.postMessage({ reading: makeSense(raw, source) });
} catch (err) {
  // What went wrong inside is nothing an agent can act on: that is for the log.
  parentPort.postMessage(err instanceof PlanError ? { error: err.message } : { error: UNREADABLE[format], cause: String(err?.stack ?? err).slice(0, 2000) });
}
