// Fetches the models that find faces and people, once, before the app is packed. Each is checked by its SHA-256.
// Usage: node tools/fetch-models.js          --check only looks whether they are there and right.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FROM = 'https://storage.googleapis.com/mediapipe-models/';
/** All from Google's MediaPipe, under the Apache 2.0 licence. */
export const MODELS = [
  { file: 'face-near.tflite', path: 'face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite', sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f' },
  { file: 'face-far.tflite', path: 'face_detector/blaze_face_full_range/float16/1/blaze_face_full_range.tflite', sha256: '3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b' },
  { file: 'person.tflite', path: 'image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite', sha256: '191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b' },
  { file: 'body.tflite', path: 'object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite', sha256: '0720bf247bd76e6594ea28fa9c6f7c5242be774818997dbbeffc4da460c723bb' },
];
const sum = d => createHash('sha256').update(d).digest('hex');

export async function fetchModels(folder, { check = false, get = fetch, say = () => {} } = {}) {
  await mkdir(folder, { recursive: true });
  for (const m of MODELS) {
    const to = path.join(folder, m.file), have = await readFile(to).catch(() => null);
    if (have && sum(have) === m.sha256) { say(`${m.file} is there`); continue; }
    if (check) throw new Error(`${m.file} is ${have ? 'not the right file' : 'missing'}; run node tools/fetch-models.js`);
    const answer = await get(FROM + m.path);
    if (!answer.ok) throw new Error(`${m.file} could not be fetched (${answer.status})`);
    const data = Buffer.from(await answer.arrayBuffer());
    if (sum(data) !== m.sha256) throw new Error(`${m.file} is not the file Montart expects, so it was not kept`);
    const temp = `${to}.${randomUUID()}`;
    try { await writeFile(temp, data); await rename(temp, to); } finally { await rm(temp, { force: true }); }
    say(`${m.file} fetched, ${Math.round(data.length / 1024)} KB`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'models');
  await fetchModels(folder, { check: process.argv.includes('--check'), say: console.log }).catch(e => { console.error(e.message); process.exitCode = 1; });
}
