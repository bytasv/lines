// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission under GNU AGPL v3 section 7 — see LICENSE-EXCEPTION.

import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import { packagePathOk, type PackageFiles, type PackageTool } from '@lines/shared';

export interface ToolInput {
  task: string;
  inputs: Record<string, string[]>;
  outputs: Record<string, string>;
  previous: string;
  response: string;
}
export interface ToolOutput {
  text: string;
  files?: PackageFiles;
}
export function parseOutput(json: string): ToolOutput {
  if (typeof json !== 'string' || Buffer.byteLength(json) > 8 * 1024 * 1024)
    throw Error('Tool output must be JSON under 8 MiB.');
  const value = JSON.parse(json);
  if (!value || typeof value.text !== 'string' || value.text.length > 65536)
    throw Error('A tool returns {text, files?}.');
  if (
    value.files !== undefined &&
    (!value.files ||
      typeof value.files !== 'object' ||
      Array.isArray(value.files) ||
      Object.keys(value.files).length > 64 ||
      Object.entries(value.files).some(
        ([name, data]) =>
          !packagePathOk(name) ||
          typeof data !== 'string' ||
          Buffer.from(data, 'base64').toString('base64') !== data,
      ))
  ) {
    throw Error('Invalid artifact path or base64 content.');
  }
  return { text: value.text, files: value.files };
}

// WASM gets no WASI, filesystem, network or host callbacks. The worker bounds
// CPU time even for a module with an infinite start function.
const wasmRunner = `
  const {parentPort,workerData} = require('node:worker_threads');
  const mod = new WebAssembly.Module(workerData.bytes);
  const api = new WebAssembly.Instance(mod,{}).exports;
  const data = Buffer.from(workerData.json);
  if(typeof api.alloc !== 'function') {
    parentPort.postMessage(JSON.stringify({text:String(api.run())}));
  } else {
    const ptr=api.alloc(data.length);
    new Uint8Array(api.memory.buffer,ptr,data.length).set(data);
    const start=api.run(ptr,data.length), len=api.result_len();
    if(len<0||len>8388608) throw Error('WASM output exceeds limit');
    parentPort.postMessage(Buffer.from(api.memory.buffer,start,len).toString('utf8'));
  }
`;
async function wasm(bytes: Buffer, json: string, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const task = new Worker(wasmRunner, {
      eval: true,
      execArgv: [],
      workerData: { bytes, json },
      resourceLimits: { maxOldGenerationSizeMb: 48 },
    });
    const stop = () => {
      void task.terminate();
    };
    const timer = setTimeout(stop, 3000);
    signal.addEventListener('abort', stop, { once: true });
    task.once('error', reject);
    task.once('message', resolve);
    task.once('exit', () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      reject(signal.reason ?? Error('WASM stopped or timed out.'));
    });
  });
}
async function hostCommand(tool: PackageTool, files: PackageFiles, input: ToolInput, signal: AbortSignal) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lines-tool-'));
  try {
    const entry = tool.platforms?.[process.platform + '-' + process.arch] ?? tool.entry;
    for (const [name, data] of Object.entries(files)) {
      if (!packagePathOk(name)) throw Error('Unsafe package path.');
      const file = path.join(dir, name);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, Buffer.from(data, 'base64'), { mode: name === entry ? 0o700 : 0o600, flag: 'wx' });
    }
    signal.throwIfAborted();
    const file = path.join(dir, entry);
    const node = tool.runtime === 'node';
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(node ? process.execPath : file, node ? [file] : [], {
        cwd: dir,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          ...(node ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        },
        signal,
        windowsHide: true,
        timeout: 60000,
        killSignal: 'SIGKILL',
        shell: false,
      });
      const chunks: Buffer[] = [];
      let length = 0;
      child.stdout.on('data', (data: Buffer) => {
        length += data.length;
        if (length > 8388608) child.kill('SIGKILL');
        else chunks.push(data);
      });
      child.stderr.resume();
      child.on('error', reject);
      child.on('close', (code) =>
        code === 0 && length <= 8388608
          ? resolve(Buffer.concat(chunks).toString('utf8'))
          : reject(Error('Host tool failed, stopped or exceeded its output limit.')),
      );
      child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify(input));
    });
  } finally {
    await fs.rm(dir, { force: true, recursive: true, maxRetries: 3 });
  }
}

export async function executeTool(
  tool: PackageTool,
  files: PackageFiles,
  input: ToolInput,
  signal: AbortSignal,
  approve: () => Promise<void>,
) {
  signal.throwIfAborted();
  const entry = Buffer.from(files[tool.entry], 'base64');
  if (tool.runtime === 'js') {
    // No Node globals, loaders, host handles, promises or access to the project.
    const vm = await newQuickJSWASMModuleFromVariant(variant.default ?? variant);
    const deadline = Date.now() + 2000;
    const source =
      entry.toString('utf8') +
      '\n;JSON.stringify(run(' +
      JSON.stringify(input) +
      ',' +
      JSON.stringify(files) +
      '))';
    const value = vm.evalCode(source, {
      memoryLimitBytes: 48 * 1024 * 1024,
      maxStackSizeBytes: 512 * 1024,
      shouldInterrupt: () => signal.aborted || Date.now() > deadline,
    });
    if (typeof value !== 'string') throw Error('JavaScript tool must return a JSON result.');
    return parseOutput(value);
  }
  if (tool.runtime === 'wasm') return parseOutput(await wasm(entry, JSON.stringify({ input, files }), signal));
  if (tool.runtime !== 'native' && tool.runtime !== 'node') throw Error('Unsupported runtime.');
  await approve();
  signal.throwIfAborted();
  return parseOutput(await hostCommand(tool, files, input, signal));
}
