// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import fs from 'node:fs/promises';
import path from 'node:path';
import { APP_ROOT } from './workerProtocol.ts';

// Never run npm, install hooks, or commands supplied by the registry. Read only
// the two exact files the encoder needs, from a hash-verified immutable archive.
const locks: Record<string, [string, string]> = {
  'linux-x64': [
    'https://registry.npmjs.org/@ffmpeg-installer/linux-x64/-/linux-x64-4.1.0.tgz',
    'Y5BWhGLU/WpQjOArNIgXD3z5mxxdV8c41C+U15nsE5yF8tVcdCGet5zPs5Zy3Ta6bU7haGpIzryutqCGQA/W8A==',
  ],
  'linux-arm64': [
    'https://registry.npmjs.org/@ffmpeg-installer/linux-arm64/-/linux-arm64-4.1.4.tgz',
    'dljEqAOD0oIM6O6DxBW9US/FkvqvQwgJ2lGHOwHDDwu/pX8+V0YsDL1xqHbj1DMX/+nP9rxw7G7gcUvGspSoKg==',
  ],
  'linux-arm': [
    'https://registry.npmjs.org/@ffmpeg-installer/linux-arm/-/linux-arm-4.1.3.tgz',
    'NDf5V6l8AfzZ8WzUGZ5mV8O/xMzRag2ETR6+TlGIsMHp81agx51cqpPItXPib/nAZYmo55Bl2L6/WOMI3A5YRg==',
  ],
  'linux-ia32': [
    'https://registry.npmjs.org/@ffmpeg-installer/linux-ia32/-/linux-ia32-4.1.0.tgz',
    '0LWyFQnPf+Ij9GQGD034hS6A90URNu9HCtQ5cTqo5MxOEc7Rd8gLXrJvn++UmxhU0J5RyRE9KRYstdCVUjkNOQ==',
  ],
  'win32-x64': [
    'https://registry.npmjs.org/@ffmpeg-installer/win32-x64/-/win32-x64-4.1.0.tgz',
    'Drt5u2vzDnIONf4ZEkKtFlbvwj6rI3kxw1Ck9fpudmtgaZIHD4ucsWB2lCZBXRxJgXR+2IMSti+4rtM4C4rXgg==',
  ],
  'win32-ia32': [
    'https://registry.npmjs.org/@ffmpeg-installer/win32-ia32/-/win32-ia32-4.1.0.tgz',
    'FV2D7RlaZv/lrtdhaQ4oETwoFUsUjlUiasiZLDxhEUPdNDWcH1OU9K1xTvqz+OXLdsmYelUDuBS/zkMOTtlUAw==',
  ],
  'darwin-x64': [
    'https://registry.npmjs.org/@ffmpeg-installer/darwin-x64/-/darwin-x64-4.1.0.tgz',
    'Z4EyG3cIFjdhlY8wI9aLUXuH8nVt7E9SlMVZtWvSPnm2sm37/yC2CwjUzyCQbJbySnef1tQwGG2Sx+uWhd9IAw==',
  ],
  'darwin-arm64': [
    'https://registry.npmjs.org/@ffmpeg-installer/darwin-arm64/-/darwin-arm64-4.1.5.tgz',
    'hYqTiP63mXz7wSQfuqfFwfLOfwwFChUedeCVKkBtl/cliaTM7/ePI9bVzfZ2c+dWu3TqCwLDRWNSJ5pqZl8otA==',
  ],
  wasm: [
    'https://registry.npmjs.org/@ffmpeg/core/-/core-0.12.10.tgz',
    'dzNplnn2Nxle2c2i2rrDhqcB19q9cglCkWnoMTDN9Q9l3PvdjZWd1HfSPjCNWc/p8Q3CT+Es9fWOR0UhAeYQZA==',
  ],
};

export function mediaTarget(platform: string, arch: string): string {
  const key = platform + '-' + (platform === 'win32' && arch === 'arm64' ? 'x64' : arch);
  return Object.hasOwn(locks, key) ? key : 'wasm';
}

export function tarMembers(archive: Buffer, names: string[]) {
  const tar = gunzipSync(archive, { maxOutputLength: 180 * 1024 * 1024 });
  const result = new Map<string, Buffer>();
  for (let i = 0; i + 512 <= tar.length && tar[i]; ) {
    const name = tar.toString('utf8', i, i + 100).split('\0')[0];
    const size = parseInt(tar.toString('ascii', i + 124, i + 136), 8);
    if (!Number.isSafeInteger(size) || size < 0 || size > tar.length - i - 512)
      throw Error('Invalid runtime archive');
    if (names.includes(name) && (tar[i + 156] === 48 || !tar[i + 156])) {
      result.set(name, tar.subarray(i + 512, i + 512 + size));
    }
    i += 512 + Math.ceil(size / 512) * 512;
  }
  if (result.size !== names.length) throw Error('Missing encoder files');
  return result;
}

const preparing = new Map<string, Promise<string>>();
const hash = (buf: Buffer) => createHash('sha512').update(buf).digest('base64');

async function install(target: string, root: string) {
  const [url, expected] = locks[target];
  const parent = path.join(root, 'media-runtime');
  const dir = path.join(parent, target + '-' + Buffer.from(expected, 'base64').toString('hex').slice(0, 20));
  const names =
    target === 'wasm'
      ? ['package/dist/umd/ffmpeg-core.js', 'package/dist/umd/ffmpeg-core.wasm']
      : ['package/ffmpeg' + (target.startsWith('win32') ? '.exe' : '')];
  const files = names.map((name) => path.basename(name).replace(/\.js$/, '.cjs'));
  const check = async () => {
    try {
      const stamp = JSON.parse(await fs.readFile(path.join(dir, 'installed.json'), 'utf8'));
      return (
        stamp.integrity === expected &&
        (
          await Promise.all(
            files.map(async (file) => hash(await fs.readFile(path.join(dir, file))) === stamp.files[file]),
          )
        ).every(Boolean)
      );
    } catch {
      return false;
    }
  };
  if (await check()) return path.join(dir, files[0]);
  const res = await fetch(url, { signal: AbortSignal.timeout(180000), redirect: 'error' });
  if (!res.ok) throw Error('Encoder setup failed (HTTP ' + res.status + '). Retry with network access.');
  const bytes = Buffer.from(await res.arrayBuffer());
  if (hash(bytes) !== expected) throw Error('Encoder checksum mismatch.');
  const members = tarMembers(bytes, names);
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  const temp = await fs.mkdtemp(path.join(parent, '.setup-'));
  try {
    const sums: Record<string, string> = {};
    for (const [i, name] of names.entries()) {
      const buf = members.get(name)!;
      await fs.writeFile(path.join(temp, files[i]), buf, { mode: 0o700 });
      sums[files[i]] = hash(buf);
    }
    await fs.writeFile(path.join(temp, 'installed.json'), JSON.stringify({ integrity: expected, files: sums }));
    if (!(await check())) {
      try {
        await fs.rename(dir, dir + '.invalid-' + randomUUID());
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
      try {
        await fs.rename(temp, dir);
      } catch (err) {
        if (!(await check())) throw err;
      }
    }
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
  return path.join(dir, files[0]);
}

export async function provisionEncoder(target = mediaTarget(process.platform, process.arch), root = APP_ROOT) {
  if (!Object.hasOwn(locks, target)) throw Error('Unknown encoder platform');
  const key = root + ':' + target;
  if (!preparing.has(key))
    preparing.set(
      key,
      install(target, root).finally(() => preparing.delete(key)),
    );
  return preparing.get(key)!;
}
