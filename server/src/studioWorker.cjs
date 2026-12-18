// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

// Runs in a disposable worker. Only the shipped renderer is imported here.
// The scene is validated data. There is no eval or project file lookup.
const { workerData, parentPort } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { inflateSync } = require('node:zlib');
const local = (name) => path.join(__dirname, name);

// WOFF1 stores each sfnt table separately, optionally deflated.
function font(bytes) {
  const count = bytes.readUInt16BE(12);
  const out = Buffer.alloc(bytes.readUInt32BE(16));
  const exponent = Math.floor(Math.log2(count));
  bytes.copy(out, 0, 4, 8);
  out.writeUInt16BE(count, 4);
  out.writeUInt16BE(16 << exponent, 6);
  out.writeUInt16BE(exponent, 8);
  out.writeUInt16BE(count * 16 - (16 << exponent), 10);
  let offset = 12 + count * 16;
  for (let i = 0; i < count; i++) {
    const src = 44 + i * 20,
      dst = 12 + i * 16;
    const start = bytes.readUInt32BE(src + 4);
    const length = bytes.readUInt32BE(src + 8);
    const size = bytes.readUInt32BE(src + 12);
    bytes.copy(out, dst, src, src + 4);
    bytes.copy(out, dst + 4, src + 16, src + 20);
    out.writeUInt32BE(offset, dst + 8);
    out.writeUInt32BE(size, dst + 12);
    const data = bytes.subarray(start, start + length);
    (size === length ? data : inflateSync(data)).copy(out, offset);
    offset += (size + 3) & ~3;
  }
  return out;
}

async function draw({ dir, scene, format, preview, stills }) {
  const { frame, score } = await import('./studio.mjs');
  const packaged = fs.existsSync(local('resvg.cjs'));
  const { initWasm, Resvg } = require(packaged ? local('resvg.cjs') : '@resvg/resvg-wasm');
  await initWasm(
    fs.readFileSync(packaged ? local('index_bg.wasm') : require.resolve('@resvg/resvg-wasm/index_bg.wasm')),
  );
  const face = font(
    fs.readFileSync(
      fs.existsSync(local('studio.woff'))
        ? local('studio.woff')
        : require.resolve('@fontsource/nunito-sans/files/nunito-sans-latin-900-normal.woff'),
    ),
  );
  const options = { font: { fontBuffers: [face], defaultFontFamily: 'Nunito Sans' } };
  const count = scene.seconds * 12;
  for (const i of stills ?? Array.from({ length: count }, (_, i) => i)) {
    const svg = new Resvg(frame(scene, format, i, preview), options);
    try {
      const image = svg.render();
      try {
        fs.writeFileSync(path.join(dir, 'frame' + String(i).padStart(4, '0') + '.png'), image.asPng());
      } finally {
        image.free();
      }
    } finally {
      svg.free();
    }
    if (i % 24 === 0) parentPort?.postMessage(Math.round((100 * i) / count));
  }
  fs.writeFileSync(path.join(dir, 'sound.f32'), Buffer.from(score(scene).buffer));
}
async function encode({ encoder, dir, args }) {
  // The UMD build targets a Web Worker. Supply its script location only here.
  globalThis.self = { location: { href: 'file:///ffmpeg-core.cjs' } };
  const core = await require(encoder)({
    wasmBinary: fs.readFileSync(encoder.replace(/\.cjs$/, '.wasm')),
    mainScriptUrlOrBlob: 'file:///ffmpeg-core.cjs#e30=',
  });
  for (const file of fs.readdirSync(dir)) {
    if (/^(frame\d+\.png|sound\.f32)$/.test(file)) core.FS.writeFile(file, fs.readFileSync(path.join(dir, file)));
  }
  if (core.exec(...args) !== 0) throw Error('Portable video encoding failed.');
  fs.writeFileSync(path.join(dir, 'out.mp4'), core.FS.readFile('out.mp4'));
}
if (parentPort) {
  (workerData.encoder ? encode(workerData) : draw(workerData)).catch((error) => {
    throw error;
  });
} else {
  draw({
    dir: process.cwd(),
    scene: JSON.parse(fs.readFileSync(local('scene.json'))),
    format: process.argv[2] || 'landscape',
  }).catch((error) => {
    throw error;
  });
}
