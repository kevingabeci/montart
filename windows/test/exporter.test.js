// ExportTests.swift: a four second film is edited, really exported, and what came out is looked at.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { JOINS } from '../src/core/edl.js'
import { ffmpeg, ffprobe } from '../src/main/ffmpeg.js'
import { Loudness } from '../src/main/export.js'
import { VersionMedia, samples } from '../src/main/media.js'
import { Exporter } from '../src/ui/exporter.js'
import { makeFilm, near } from './film.js'
import { PARTS, inPictures } from './pictures.js'

let dir, results
const op = (name, more) => ({ op: name, ...more }), split = at => op('split', { at }), clip = (id, more) => op('clip', { clip: id, ...more })
const m1 = (more = {}) => op('overlay', { src: 'm1', at: 0, dur: 60, ...more })
const square = { shape: 'square', side: 480, codec: 'hevc' }, path1 = Array.from({ length: 120 }, (_, i) => i < 90 ? 0.1 : 0.9)
const CASES = {
  cuts: ['youtube', [split(60), op('remove', { from: 0, to: 30 })]],
  double: ['draft', [clip('k1', { speed: 2 })]],
  half: ['draft', [clip('k1', { speed: 0.5 })]],
  zoom: ['draft', [clip('k1', { zoom: { scale: 2, x: 0, y: 0.5 } })]],
  left: ['short', [], { crop: 0.1, range: { from: 60, to: 120 } }],
  right: ['short', [], { crop: 0.9, range: { from: 60, to: 120 } }],
  muted: ['draft', [op('layer', { layer: 'voice', mute: true })]],
  picture: ['draft', [op('insert', { at: 60, src: 'm1', out: 30 }), op('overlay', { src: 'm1', at: 0, dur: 30, w: 0.4, x: 0.2 })]],
  clear: ['draft', [op('overlay', { src: 'm2', at: 0, dur: 60 })]],
  green: ['draft', [op('overlay', { src: 'm3', at: 0, dur: 60, key: { color: '#00b140' } })]],
  dissolve: ['draft', [split(60), clip('k2', { enter: { type: 'dissolve', dur: 30 } })]],
  dissolve2: ['draft', [split(30), split(60), op('remove', { from: 30, to: 60 }), clip('k3', { enter: { type: 'dissolve', dur: 30 } })]],
  held: ['draft', [op('freeze', { at: 30, dur: 90 })]],
  flip: ['draft', [clip('k1', { flip: true }), op('overlay', { kind: 'spot', at: 60, dur: 60, x: 0.8, w: 0.3, h: 0.9, amount: 1 })]],
  square: ['custom', [], { options: square }],
  prores: ['custom', [], { options: { ...square, shape: 'portrait', codec: 'prores' } }],
  follow: ['short', [], { path: path1, options: { fit: 'follow' } }],
  soft: ['short', [], { options: { fit: 'soft' } }],
  gif: ['gif', [], { range: { from: 0, to: 30 }, end: 'gif' }],
  sound: ['sound', [], { end: 'm4a' }],
  ...Object.fromEntries(JOINS.map(j => [`join-${j}`, ['draft', [split(60), clip('k2', { enter: { type: j, dur: 12 } })]]])),
}
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montart-exporter-'))
  const v1 = await makeFilm(path.join(dir, 'film.mp4')), still = async (name, filter) => { const f = path.join(dir, name); await ffmpeg(['-f', 'lavfi', '-i', filter, '-frames:v', '1', '-pix_fmt', 'rgba', '-y', f]); return f }
  const stills = { m1: await still('m1.png', 'color=c=0xffff00:s=640x360'), m2: await still('m2.png', "color=c=0xffff00:s=640x360,format=rgba,geq=r=255:g=255:b=0:a='if(gte(X,320),255,0)'"), m3: await still('m3.png', 'color=c=0x00b140:s=640x360') }
  results = await inPictures(dir, { media: { v1 }, stills, script: `${PARTS}
    const out = {}
    for (const [name, [kind, ops, o = {}]] of Object.entries(${JSON.stringify(CASES)})) {
      try { let last = 0; out[name] = { ...await Exporter.run(input(ops), kind, { ...o, to: dir + '/out-' + name + '.' + (o.end ?? 'mp4'), progress: x => { last = x } }), last } } catch (e) { out[name] = { failed: String(e.stack) } }
    }
    const no = async (kind, ops, o, sources = media) => { try { await Exporter.run(input(ops, { sources }), kind, { to: dir + '/no.mp4', ...o }); return 'made' } catch (e) { return e.message } }
    out.refusals = [await no('gif', [{ op: 'freeze', at: 30, dur: 900 }]), await no('short', Array(4).fill({ op: 'freeze', at: 30, dur: 1800 })).catch(String), await no('sound', [], {}, { v1: { ...media.v1, hasSound: false } })]
    const stop = new AbortController()
    out.stopped = await no('draft', [], { signal: stop.signal, progress: () => stop.abort() })
    return out` })
}, { timeout: 460000 })
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

async function made(name) {
  const r = results.result[name]
  assert.equal(r.failed, undefined, `${name}: ${r.failed}`)
  return r.media ??= await VersionMedia.load('o', '', r.path)
}
async function colour(m, t, x) {
  const { width: w, height: h } = m.size, raw = path.join(dir, 'spot.raw')
  await ffmpeg(['-ss', String(t), '-i', m.path, '-frames:v', '1', '-vf', `crop=2:2:${Math.min(w - 2, Math.floor(w * x / 2) * 2)}:${Math.floor(h / 4) * 2}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-y', raw])
  const d = fs.readFileSync(raw); return { r: d[0], g: d[1], b: d[2] }
}
const heard = async m => { const s = await samples(m.path), l = new Loudness(); l.add(s); return { loud: l.integrated, s } }
const more = (a, b, why) => assert.ok(a > b, `${a} should be more than ${b} ${why ?? ''}`), less = (a, b, why) => assert.ok(a < b, `${a} should be less than ${b} ${why ?? ''}`)

test('cuts and speed come out in the file', async () => {
  const m = await made('cuts')
  near(m.duration, 3, 0.05); assert.deepEqual(m.size, { width: 640, height: 360 })
  more((await colour(m, 0.5, 0.2)).r, 150); more((await colour(m, 1.5, 0.2)).b, 150)
  near((await heard(m)).loud, -14, 1); near(results.result.cuts.loudness, -14, 1); assert.equal(results.result.cuts.last, 1)
})
test('double speed halves the clip, half speed doubles it, and the tone keeps its pitch', async () => {
  const m = await made('double')
  near(m.duration, 2, 0.05); more((await colour(m, 0.5, 0.2)).r, 150); more((await colour(m, 1.5, 0.2)).b, 150)
  const slow = await made('half')
  near(slow.duration, 8, 0.05); more((await colour(slow, 3.8, 0.2)).r, 150); more((await colour(slow, 4.2, 0.2)).b, 150)
  for (const x of [m, slow]) { const { s } = await heard(x); let n = 0; for (let i = 24000; i < 72000; i++) if (s[i * 2] < 0 && s[i * 2 + 2] >= 0) n++; near(n, 440, 6) }
})
test('zoom fills the picture with the chosen side', async () => { const c = await colour(await made('zoom'), 3, 0.9); more(c.b, 150); less(c.g, 100) })
test('a Short is tall and follows the chosen side', async () => {
  const l = await made('left'), r = await made('right')
  assert.deepEqual(l.size, { width: 1080, height: 1920 }); near(l.duration, 2, 0.05)
  more((await colour(l, 1, 0.5)).b, 150); more((await colour(r, 1, 0.5)).g, 150)
})
test('a muted layer is silent and says so', async () => {
  const m = await made('muted')
  assert.equal(m.hasSound ? (await heard(m)).loud : null, null)
  assert.ok(results.result.muted.warnings.length)
})
test('a picture goes into the film and over it', async () => {
  const m = await made('picture')
  near(m.duration, 5, 0.05)
  const inside = await colour(m, 2.5, 0.8), over = await colour(m, 0.5, 0.2), beside = await colour(m, 0.5, 0.8), later = await colour(m, 1.5, 0.2)
  more(inside.g, 150); less(inside.b, 90); more(over.g, 150); less(beside.g, 90); less(later.g, 90)
})
test('clear parts of a picture show the film', async () => { const m = await made('clear'); less((await colour(m, 1, 0.2)).g, 90); more((await colour(m, 1, 0.8)).g, 150) })
test('a green screen goes', async () => { const c = await colour(await made('green'), 1, 0.5); more(c.r, 150); less(c.g, 90) })
test('a dissolve shows both pictures and keeps the length', async () => {
  const m = await made('dissolve'), a = await colour(m, 3.5, 0.2), mid = await colour(await made('dissolve2'), 1.5, 0.2)
  near(m.duration, 4, 0.05); more((await colour(m, 1.8, 0.2)).r, 150); more(a.b, 150); less(a.r, 90)
  more(mid.r, 70); more(mid.b, 70)
})
test('every join ends on the new picture', async () => { for (const j of JOINS) { const c = await colour(await made(`join-${j}`), 2.6, 0.2); more(c.b, 150, j); less(c.r, 90, j) } })
test('a held picture stays and is silent', async () => {
  const m = await made('held')
  near(m.duration, 7, 0.05); more((await colour(m, 3.5, 0.2)).r, 150)
  const { s } = await heard(m), top = (a, b) => { let v = 0; for (let i = a * 960; i < b * 960; i++) v = Math.max(v, Math.abs(s[i])); return v }
  less(top(200, 350), 0.02); more(top(450, 550), 0.05)
})
test('flip and spotlight', async () => { const m = await made('flip'); less((await colour(m, 3, 0.2)).g, 60); more((await colour(m, 3, 0.8)).b, 150) })
test('shapes, sizes and formats', async () => {
  const a = await made('square'), b = await made('prores')
  assert.deepEqual(a.size, { width: 480, height: 480 }); assert.equal(a.codec, 'hevc')
  assert.deepEqual(b.size, { width: 480, height: 600 }); assert.equal(b.codec, 'prores'); assert.equal(path.extname(b.path), '.mp4', 'the caller names the file')
})
test('a tall clip follows its path and can keep the whole picture', async () => {
  const m = await made('follow'), w = await made('soft')
  more((await colour(m, 2.5, 0.5)).b, 150); more((await colour(m, 3.5, 0.5)).g, 150)
  more((await colour(w, 3, 0.1)).b, 150); more((await colour(w, 3, 0.9)).g, 150)
})
test('a GIF and sound alone', async () => {
  for (const k of ['gif', 'sound']) assert.equal(results.result[k].failed, undefined, results.result[k].failed)
  const gif = await ffprobe(results.result.gif.path, { args: ['-count_frames'] }), n = path.join(dir, 'g-%03d.png')
  await ffmpeg(['-i', results.result.gif.path, '-fps_mode', 'passthrough', '-vf', 'scale=16:-2', '-y', n])
  assert.equal(fs.readdirSync(dir).filter(f => /^g-\d+\.png$/.test(f)).length, 15); assert.equal(gif.streams[0].codec_name, 'gif')
  const s = await ffprobe(results.result.sound.path)
  assert.ok(!s.streams.some(x => x.codec_type === 'video')); near(Number(s.format.duration), 4, 0.1)
})
test('what cannot be made is said, and stopping leaves nothing behind', () => {
  assert.deepEqual(results.result.refusals, ['a GIF can be at most 30 seconds; mark a stretch with I and O first', 'a Short can be at most 3 minutes; mark a stretch with I and O first', 'this film has no sound'])
  assert.notEqual(results.result.stopped, 'made'); assert.ok(!fs.existsSync(path.join(dir, 'no.mp4')))
})
test('the sizes are those of the Mac', () => {
  const s = { width: 1920, height: 1080 }, z = (k, o) => Object.values(Exporter.renderSize(k, o, s))
  assert.deepEqual([z('youtube'), z('short'), z('draft'), z('gif'), z('custom', { shape: '1:1' }), z('custom', { shape: 'cinema', side: 720 })], [[1920, 1080], [1080, 1920], [1280, 720], [480, 270], [1080, 1080], [1680, 720]])
})
