// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

// Node entry point for the bridge and storage. Never re-export from the browser barrel.
import { createHash } from 'node:crypto';
import {
  checkManifest,
  STUDIO_ID,
  type PackageFiles,
  type PackageManifest,
  type WorkflowPackage,
} from './workflowPackages.ts';

export const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export function pinFiles(ownerId: string, contents: PackageFiles): WorkflowPackage {
  if (
    !contents ||
    typeof contents !== 'object' ||
    Array.isArray(contents) ||
    !Object.hasOwn(contents, 'lines.package.json') ||
    Object.keys(contents).length > 256
  ) {
    throw Error('Select a folder containing lines.package.json.');
  }
  let size = 0;
  const files: Record<string, string> = Object.create(null);
  for (const name of Object.keys(contents).sort()) {
    const encoded = contents[name];
    if (typeof encoded !== 'string' || (size += encoded.length) > 5600000) throw Error('Package exceeds 4 MiB.');
    const buf = Buffer.from(encoded, 'base64');
    if (buf.toString('base64') !== encoded) throw Error('Invalid base64 package content.');
    files[name] = sha256(buf);
  }
  if (contents['lines.package.json'].length > 65536) throw Error('Manifest exceeds 48 KiB.');
  const manifest: PackageManifest = JSON.parse(
    Buffer.from(contents['lines.package.json'], 'base64').toString('utf8'),
  );
  checkManifest(manifest, files);
  if (manifest.id === STUDIO_ID) throw Error('Reserved package id.');
  // The manifest is itself a hashed file. Never let it set the pin or author.
  const { id, version, tools, inputs } = manifest;
  return {
    id,
    version,
    tools,
    ...(inputs ? { inputs } : {}),
    ownerId,
    files,
    digest: sha256(JSON.stringify(files)),
  };
}
