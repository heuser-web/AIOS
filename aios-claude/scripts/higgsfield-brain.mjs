#!/usr/bin/env node
// Builds the J.A.R.V.I.S. brain mesh with the Higgsfield REST API: a clean reference
// render (Qwen Image 3), then image-to-3D (Tripo H3.1 or Hunyuan3D v3, geometry only).
// Raw outputs land in brand-candidates/brain; the chosen GLB is optimized into
// public/brand by scripts/brain-mesh.sh.
//
//   node --env-file=.env scripts/higgsfield-brain.mjs ref [--only=front34,lateral]
//   node --env-file=.env scripts/higgsfield-brain.mjs mesh --image=<url|file> --model=tripo|hunyuan [--tag=name]
//   node --env-file=.env scripts/higgsfield-brain.mjs resume --model=tripo|hunyuan --id=<request_id> [--tag=name]
//
// Request ids are written to brand-candidates/brain/manifest.json as soon as a job is
// accepted, so a slow job is resumed by id instead of being paid for twice.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'brand-candidates', 'brain-v2');
const MANIFEST_FILE = path.join(OUT, 'manifest.json');
const BASE = (process.env.HIGGSFIELD_API_BASE_URL || 'https://api.higgsfield.ai').replace(/\/$/, '');

const CLAY = 'cast in one uniform matte light-grey clay with no colour, hyper-detailed, very deep sharply carved gyri and sulci with crisp high ridges, dramatic heroic proportions, dense fine cortical folding, finely foliated cerebellum, anatomically accurate. The whole object is centred and fully inside the frame with a generous margin. Pure white seamless background, soft even diffuse studio lighting, no cast shadows, no props, no stand, no text.';
const NEGATIVE = 'colour, pink flesh, blood, wet, glossy, specular highlights, text, labels, stand, pedestal, hands, cropped object, multiple objects, background objects, dramatic shadows, cutaway, cross-section';

const REFS = [
  { key: 'front34', seed: 1207, prompt: `Studio product photograph of a sculpture of a complete human brain seen in three-quarter view from the front-left and slightly above, so both cerebral hemispheres and the longitudinal fissure are visible, with the frontal lobe, left temporal lobe, cerebellum and brainstem. Sculpture ${CLAY}` },
  { key: 'front34b', seed: 88421, prompt: `Studio product photograph of a sculpture of a complete human brain seen in three-quarter view from the front-left and slightly above, so both cerebral hemispheres and the longitudinal fissure are visible, with the frontal lobe, left temporal lobe, cerebellum and brainstem. Sculpture ${CLAY}` },
  { key: 'lateral', seed: 4409, prompt: `Studio product photograph of a sculpture of a complete human brain in exact left side view: frontal lobe pointing left, occipital lobe to the right, temporal lobe below the lateral sulcus, cerebellum and brainstem at the lower right. Sculpture ${CLAY}` },
];

const MESH_MODELS = {
  tripo: { path: '/tripo3d/h3.1/image-to-3d', body: { geometry_quality: 'detailed', texture: false, pbr: false, face_limit: 300000, orientation: 'default' } },
  hunyuan: { path: '/hunyuan3d/v3/image-to-3d', body: { generate_type: 'Geometry', face_count: 400000 } },
};

function credentials() {
  const combined = process.env.HF_CREDENTIALS?.trim();
  const id = process.env.HF_API_KEY_ID?.trim();
  const secret = process.env.HF_API_KEY_SECRET?.trim();
  const value = combined || (id && id.includes(':') ? id : id && secret ? `${id}:${secret}` : '');
  if (!value) throw new Error('No Higgsfield credentials in env (HF_CREDENTIALS or HF_API_KEY_ID/HF_API_KEY_SECRET).');
  return value;
}
const headers = (extra = {}) => ({ Authorization: `Key ${credentials()}`, 'Content-Type': 'application/json', ...extra });

function args() {
  const [command = 'help', ...rest] = process.argv.slice(2);
  const opts = { command };
  for (const a of rest) {
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) opts[m[1]] = m[2];
  }
  return opts;
}

async function record(entry) {
  await mkdir(OUT, { recursive: true });
  const data = existsSync(MANIFEST_FILE) ? JSON.parse(await readFile(MANIFEST_FILE, 'utf8')) : { jobs: [] };
  const i = data.jobs.findIndex((j) => j.request_id === entry.request_id);
  if (i >= 0) data.jobs[i] = { ...data.jobs[i], ...entry }; else data.jobs.push(entry);
  await writeFile(MANIFEST_FILE, JSON.stringify(data, null, 2) + '\n');
}

async function estimate(modelPath, body) {
  const res = await fetch(`${BASE}/estimate${modelPath}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  return res.ok ? res.json() : { error: `${res.status} ${await res.text()}` };
}

async function submit(modelPath, body, meta) {
  const est = await estimate(modelPath, body);
  const res = await fetch(`${BASE}${modelPath}`, { method: 'POST', headers: headers({ 'Idempotency-Key': randomUUID() }), body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${meta.tag}: submit failed ${res.status} ${text}`);
  const json = JSON.parse(text);
  await record({ ...meta, model_path: modelPath, body, request_id: json.request_id, submitted_at: new Date().toISOString(), estimate: est });
  console.log(`${meta.tag}: ${json.status} ${json.request_id} (estimate ${est.usd ?? '?'} USD)`);
  return { ...meta, request_id: json.request_id, status_url: json.status_url ?? `${BASE}/requests/${json.request_id}/status` };
}

async function poll(job, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(job.status_url, { headers: headers() });
    const json = await res.json();
    if (json.status === 'completed') return json;
    if (['failed', 'nsfw', 'canceled'].includes(json.status)) throw new Error(`${job.tag}: ${json.status} ${json.error ?? ''}`);
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`${job.tag}: still running after ${Math.round(timeoutMs / 60000)} min; resume with --id=${job.request_id}`);
}

function urlsIn(value, found = []) {
  if (typeof value === 'string' && /^https?:\/\//.test(value)) found.push(value);
  else if (Array.isArray(value)) value.forEach((v) => urlsIn(v, found));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => urlsIn(v, found));
  return found;
}

async function fetchTo(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${res.status} ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(file, buf);
  return buf;
}

async function refs(only) {
  await mkdir(path.join(OUT, 'previews'), { recursive: true });
  const items = REFS.filter((r) => !only || only.includes(r.key));
  const jobs = await Promise.all(items.map((r) => submit('/alibaba/qwen-image-3/text-to-image', {
    prompt: r.prompt, negative_prompt: NEGATIVE, resolution: '2k', aspect_ratio: '1:1', seed: r.seed, prompt_extend: false, enable_thinking: false,
  }, { tag: `ref-${r.key}`, kind: 'ref' })));
  const results = await Promise.allSettled(jobs.map(collectRef));
  for (const r of results) if (r.status === 'rejected') console.error(r.reason instanceof Error ? r.reason.message : r.reason);
  if (results.some((r) => r.status === 'rejected')) process.exitCode = 1;
}

async function collectRef(job) {
  await mkdir(path.join(OUT, 'previews'), { recursive: true });
  const done = await poll(job, 8 * 60_000);
  const url = done.images?.[0]?.url;
  if (!url) throw new Error(`${job.tag}: no image in ${JSON.stringify(done)}`);
  const file = path.join(OUT, `${job.tag}.png`);
  const buf = await fetchTo(url, file);
  await sharp(buf).resize({ width: 768 }).jpeg({ quality: 80 }).toFile(path.join(OUT, 'previews', `${job.tag}.jpg`));
  await record({ request_id: job.request_id, status: 'completed', output_url: url, file: path.relative(ROOT, file) });
  console.log(`${job.tag}: saved ${path.relative(ROOT, file)}\n  url: ${url}`);
}

async function publicImageUrl(image) {
  if (/^https?:\/\//.test(image)) return image;
  const type = image.endsWith('.png') ? 'image/png' : 'image/jpeg';
  const res = await fetch(`${BASE}/files/generate-upload-url`, { method: 'POST', headers: headers(), body: JSON.stringify({ content_type: type }) });
  if (!res.ok) throw new Error(`upload url ${res.status} ${await res.text()}`);
  const up = await res.json();
  const put = await fetch(up.upload_url, { method: 'PUT', headers: up.upload_headers, body: await readFile(image) });
  if (!put.ok) throw new Error(`upload ${put.status}`);
  return up.public_url;
}

async function collectMesh(job, done) {
  const urls = urlsIn(done).filter((url) => !/\/requests\/[^/]+\/(status|cancel)$/.test(url.split('?')[0]));
  await record({ request_id: job.request_id, status: 'completed', output_urls: urls, completed_at: new Date().toISOString() });
  const files = [];
  for (const [i, url] of urls.entries()) {
    const ext = (url.split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? 'bin').toLowerCase();
    const file = path.join(OUT, `${job.tag}${urls.length > 1 ? `-${i + 1}` : ''}.${ext}`);
    await fetchTo(url, file);
    files.push(path.relative(ROOT, file));
  }
  await record({ request_id: job.request_id, files });
  console.log(`${job.tag}: saved ${files.join(', ')}`);
}

async function mesh({ image, model, tag }) {
  const spec = MESH_MODELS[model];
  if (!spec || !image) throw new Error('usage: mesh --image=<url|file> --model=tripo|hunyuan');
  const image_url = await publicImageUrl(image);
  const job = await submit(spec.path, { image_url, ...spec.body }, { tag: `${tag ?? 'brain'}-${model}`, kind: 'mesh', image_url });
  await collectMesh(job, await poll(job, 20 * 60_000));
}

async function resume({ model, id, tag }) {
  if (model === 'ref' && id) return collectRef({ tag: tag ?? 'ref', request_id: id, status_url: `${BASE}/requests/${id}/status` });
  if (!MESH_MODELS[model] || !id) throw new Error('usage: resume --model=tripo|hunyuan|ref --id=<request_id>');
  const job = { tag: `${tag ?? 'brain'}-${model}`, request_id: id, status_url: `${BASE}/requests/${id}/status` };
  await collectMesh(job, await poll(job, 20 * 60_000));
}

const opts = args();
try {
  if (opts.command === 'ref') await refs(opts.only?.split(','));
  else if (opts.command === 'mesh') await mesh(opts);
  else if (opts.command === 'resume') await resume(opts);
  else console.log('commands: ref | mesh --image= --model= | resume --model= --id=');
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
