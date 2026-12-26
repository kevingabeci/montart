// The test film of ExportTests.swift: two seconds red, then blue on the left and green on the right, with a tone.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ffmpeg } from '../src/main/ffmpeg.js'

export function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montart-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}
export async function makeFilm(file, { tone = 0.1 } = {}) {
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=#dc1414:s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'color=c=#1414dc:s=320x360:r=30:d=2', '-f', 'lavfi', '-i', 'color=c=#14dc14:s=320x360:r=30:d=2', '-f', 'lavfi', '-i', `aevalsrc=${tone}*sin(2*PI*440*t)|${tone}*sin(2*PI*440*t):s=48000:d=4`,
    '-filter_complex', '[1:v][2:v]hstack[b];[0:v][b]concat=n=2:v=1:a=0,format=yuv420p[v]', '-map', '[v]', '-map', '3:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-t', '4', '-y', file])
  return file
}
export const near = (a, b, by) => { if (!(Math.abs(a - b) <= by)) throw new Error(`${a} is not within ${by} of ${b}`) }
/** The colour of one spot of raw RGBA. */
export const spot = (d, w, x, y) => [...d.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)]
