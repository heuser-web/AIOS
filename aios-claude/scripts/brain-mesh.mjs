#!/usr/bin/env node
// Optimizes a generated brain GLB for the J.A.R.V.I.S. HUD and writes two detail levels to
// public/brand: brain.glb (full detail) and brain-lite.glb (low-power mode).
//
//   node scripts/brain-mesh.mjs brand-candidates/brain-v2/v2-hunyuan.glb
//
// The HUD recomputes normals and never textures the cortex, so only positions are kept.
// Dropping UVs and normals lets weld close the texture seams, which is what allows the
// simplifier to reach its target. Uses the gltf-transform CLI through npx; nothing is
// added to package.json.

import { readFile, writeFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'apps', 'web', 'public', 'brand');
const CLI = ['-y', '@gltf-transform/cli@4.5.1'];
const LEVELS = [
  { file: 'brain.glb', ratio: 0.5, error: 0.0006 },
  { file: 'brain-lite.glb', ratio: 0.17, error: 0.002 },
];

const gltf = (...args) => execFileSync('npx', [...CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();

function readGlb(buffer) {
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file');
  const jsonLength = buffer.readUInt32LE(12);
  const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  const bin = buffer.subarray(20 + jsonLength);
  return { json, bin };
}

function writeGlb(json, bin) {
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
  const header = Buffer.alloc(12), jsonHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + text.length + bin.length, 8);
  jsonHeader.writeUInt32LE(text.length, 0); jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, jsonHeader, text, bin]);
}

function triangles(buffer) {
  const { json } = readGlb(buffer);
  return json.meshes.flatMap((m) => m.primitives).reduce((sum, p) => sum + (p.indices !== undefined ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count) / 3, 0);
}

const input = process.argv[2];
if (!input) { console.error('usage: node scripts/brain-mesh.mjs <generated.glb>'); process.exit(1); }
const work = await mkdtemp(path.join(tmpdir(), 'brain-mesh-'));
try {
  const source = await readFile(input);
  const { json, bin } = readGlb(source);
  for (const mesh of json.meshes ?? []) for (const primitive of mesh.primitives) {
    primitive.attributes = { POSITION: primitive.attributes.POSITION };
    delete primitive.material;
  }
  delete json.materials; delete json.textures; delete json.images; delete json.samplers;
  const stripped = path.join(work, 'stripped.glb'), pruned = path.join(work, 'pruned.glb'), welded = path.join(work, 'welded.glb');
  await writeFile(stripped, writeGlb(json, bin));
  gltf('prune', stripped, pruned);
  gltf('weld', pruned, welded);
  console.log(`source: ${triangles(source).toLocaleString()} triangles, ${(source.length / 1e6).toFixed(1)} MB`);
  for (const level of LEVELS) {
    const simplified = path.join(work, `s-${level.file}`), out = path.join(OUT, level.file);
    gltf('simplify', welded, simplified, '--ratio', String(level.ratio), '--error', String(level.error));
    gltf('meshopt', simplified, out, '--level', 'medium');
    const result = await readFile(out);
    console.log(`${level.file}: ${triangles(result).toLocaleString()} triangles, ${((await stat(out)).size / 1e6).toFixed(2)} MB`);
  }
} finally {
  await rm(work, { recursive: true, force: true });
}
