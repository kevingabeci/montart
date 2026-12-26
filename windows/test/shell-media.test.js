import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { Edit } from '../src/core/edl.js'
import { Cleaner } from '../src/main/cleaner.js'
import { Exporter, Loudness, place, plan, renderSize } from '../src/main/export.js'
import { FFPROBE, ffmpeg, ffprobe, run } from '../src/main/ffmpeg.js'
import { Bookmark, Library, Project } from '../src/main/library.js'
import { Analysis, Cache, Proxies, Thumbs, VersionMedia, movieAsset, samples } from '../src/main/media.js'
import { Projects } from '../src/main/project.js'
import { Reader, SoundReader } from '../src/main/source.js'
import { folder, makeFilm, near, spot } from './film.js'

test('videos come from this PC and pull in nothing else', async t => {
  for (const a of ['https://example.com/a.mp4', 'http://127.0.0.1/a.mp4', 'rtsp://host/a', 'concat:/tmp/a|/tmp/b', 'a.mp4', '']) assert.throws(() => movieAsset(a), a)
  const dir = folder(t), list = path.join(dir, 'list.mp4'), film = await makeFilm(path.join(dir, 'film.mp4'))
  // A playlist that names a real film is refused, whatever it is called.
  for (const text of [`#EXTM3U\n#EXTINF:4,\n${film}\n#EXT-X-ENDLIST\n`, `ffconcat version 1.0\nfile '${film}'\n`]) {
    fs.writeFileSync(list, text)
    await assert.rejects(VersionMedia.load('v1', '', list))
  }
})

test('a film is measured, read frame by frame and heard', async t => {
  // Closed before the folder goes: Windows keeps a file that is open.
  const sounds = new SoundReader()
  t.after(() => sounds.close())
  const dir = folder(t), film = await makeFilm(path.join(dir, 'film é 1.mp4')), m = await VersionMedia.load('v1', 'Version 1', film)
  near(m.duration, 4, 0.05); near(m.frames, 120, 1); assert.deepEqual(m.size, { width: 640, height: 360 }); assert.equal(m.fps, 30); assert.ok(m.hasSound); assert.ok(m.direct)
  for (const from of [0, 1, 58, 59, 60, 61, 119]) {
    const r = new Reader(m, { from, w: 64, h: 36 })
    const [a, , b] = spot(await r.next(), 64, 10, 18)
    assert.ok(from < 60 ? a > 150 && b < 90 : b > 150 && a < 90, `frame ${from} is ${a} ${b}`)
    r.close()
  }
  const all = new Reader(m, { from: 0, w: 64, h: 36 }); let n = 0
  while (await all.next()) n++
  all.close(); near(n, 120, 1)
  const sixty = new Reader(m, { from: 0, fps: 60, w: 64, h: 36 }); n = 0
  while (await sixty.next()) n++
  sixty.close(); near(n, 240, 2)
  // Stretch after stretch is the same as all at once, and so is a jump.
  const whole = await samples(film)
  for (const [from, count] of [[0, 4800], [4800, 4800], [9600, 7000], [100000, 4800]]) {
    const s = await sounds.read(film, from, count)
    assert.equal(s.length, count * 2)
    let worst = 0; for (let i = 0; i < s.length; i++) worst = Math.max(worst, Math.abs(s[i] - whole[from * 2 + i]))
    assert.ok(worst < 0.01, `from ${from} differs by ${worst}`)
  }
  const last = await sounds.read(film, 48000 * 4 - 100, 4800)
  assert.ok(last.length <= 9600 && last.length < 48000)
})

test('waveform, thumbnails and films Windows cannot play', async t => {
  const dir = folder(t), film = await makeFilm(path.join(dir, 'film.mp4')), cache = new Cache(path.join(dir, 'cache')), m = await VersionMedia.load('v1', '', film)
  const peaks = await new Analysis(cache).peaks(film)
  near(peaks.length, 400, 5); near(Math.max(...peaks), 0.1, 0.03)
  // A microphone's one channel is as loud on both sides, as on the Mac.
  const one = path.join(dir, 'one.wav')
  await ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*440*t):s=48000:d=1', '-y', one])
  near(Math.max(...(await samples(one)).slice(0, 9600)), 0.5, 0.01); near(Math.max(...await new Analysis(cache).peaks(one)), 0.5, 0.02)
  const cuts = await new Analysis(cache).cuts(m)
  assert.ok(cuts.some(c => Math.abs((c.t ?? c.at ?? c) - 2) < 0.1), JSON.stringify(cuts))
  const jpg = await new Thumbs(cache).image(m, 1, 160)
  assert.equal(jpg[0], 0xff); assert.equal(jpg[1], 0xd8)
  const odd = path.join(dir, 'odd.mov')
  await ffmpeg(['-i', film, '-c:v', 'prores_ks', '-c:a', 'pcm_s16le', '-y', odd])
  const p = await VersionMedia.load('v2', '', odd)
  assert.equal(p.direct, false)
  const got = []
  const made = await VersionMedia.load('x', '', await new Proxies(cache).get(p, v => got.push(v)))
  near(made.duration, 4, 0.05); near(made.frames, p.frames, 1); assert.ok(made.direct); assert.ok(got.length)
})

const film = o => { const p = plan(o, { source: { width: 640, height: 360 }, fps: 30, total: 120 }); return p }
async function write(p, { level = 0.1 } = {}) {
  const x = new Exporter(p), d = new Uint8Array(p.width * p.height * 4)
  if (p.kind !== 'sound') for (let f = 0; f < p.frames; f++) { for (let i = 0; i < d.length; i += 4) { d[i] = f * 2; d[i + 1] = 120; d[i + 2] = 200; d[i + 3] = 255 } await x.frame(d) }
  if (p.kind !== 'gif' && level !== null) for (let at = p.from; at < p.to; at += 10) { const n = Math.min(10, p.to - at) * 1600, s = new Float32Array(n * 2); for (let i = 0; i < n; i++) s[i * 2] = s[i * 2 + 1] = Math.sin((at * 1600 + i) * 2 * Math.PI * 440 / 48000) * level; x.audio(s) }
  const r = await x.finish()
  assert.ok(!fs.existsSync(x.temp), 'its folder is gone')
  return r
}
const heard = async file => { const l = new Loudness(); l.add(await samples(file)); return l.integrated }

test('what is written has the right length, size, colours and loudness', async t => {
  const dir = folder(t), to = path.join(dir, 'a.mp4')
  const r = await write(film({ kind: 'YouTube', path: to }))
  assert.equal(r.path, to); assert.deepEqual(r.warnings, []); assert.equal(r.loudness, -14)
  const m = await VersionMedia.load('o', '', to)
  near(m.duration, 4, 0.05); assert.deepEqual(m.size, { width: 640, height: 360 }); near(await heard(to), -14, 1)
  const reader = new Reader(m, { from: 100 }), c = spot(await reader.next(), 640, 300, 100); reader.close()
  near(c[0], 200, 6); near(c[1], 120, 6); near(c[2], 200, 6)
  // Loud peaks are bent, never cut above the ceiling.
  const loud = path.join(dir, 'loud.mp4')
  await write(film({ kind: 'Draft', path: loud, range: { from: 60, to: 120 } }), { level: 3 })
  near((await VersionMedia.load('o', '', loud)).duration, 2, 0.05); near(await heard(loud), -14, 1)
})
test('a silent film says so', async t => {
  const r = await write(film({ kind: 'Draft', path: path.join(folder(t), 'a.mp4') }), { level: 0 })
  assert.equal(r.loudness, null); assert.ok(r.warnings.length)
})
test('shapes, sizes and formats', async t => {
  const dir = folder(t), a = path.join(dir, 'a.mp4'), b = path.join(dir, 'b.mp4')
  await write(film({ kind: 'Custom', path: a, range: { from: 0, to: 10 }, options: { shape: '1:1', side: 480, codec: 'HEVC' } }))
  const m = await VersionMedia.load('o', '', a)
  assert.deepEqual(m.size, { width: 480, height: 480 }); assert.equal(m.codec, 'hevc')
  await write(film({ kind: 'custom', path: b, range: { from: 0, to: 10 }, options: { shape: 'portrait', side: 480, codec: 'prores' } }))
  const p = await VersionMedia.load('o', '', b)
  assert.deepEqual(p.size, { width: 480, height: 600 }); assert.equal(p.codec, 'prores')
  assert.deepEqual(renderSize('Short', {}, { width: 640, height: 360 }), { width: 1080, height: 1920 })
  assert.deepEqual(renderSize('Draft', {}, { width: 1920, height: 1080 }), { width: 1280, height: 720 })
})
test('a GIF and sound alone', async t => {
  const dir = folder(t), gif = path.join(dir, 'a.gif'), sound = path.join(dir, 'a.m4a')
  await write(film({ kind: 'GIF', path: gif, range: { from: 0, to: 30 } }))
  const n = await run(FFPROBE, ['-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', gif])
  assert.equal(Number(n.out.toString().trim()), 15)
  await write(film({ kind: 'Sound Only', path: sound }))
  const info = await ffprobe(sound)
  assert.ok(info.streams.every(s => s.codec_type === 'audio')); near(Number(info.format.duration), 4, 0.1)
})
test('exports that cannot be are refused, and a stopped one leaves nothing', async t => {
  const dir = folder(t), to = path.join(dir, 'a.mp4')
  assert.throws(() => plan({ kind: 'Short', path: to }, { source: { width: 640, height: 360 }, fps: 30, total: 30 * 181 }), /at most 3 minutes/)
  assert.throws(() => plan({ kind: 'GIF', path: to }, { source: { width: 640, height: 360 }, fps: 30, total: 30 * 31 }), /at most 30 seconds/)
  assert.throws(() => film({ kind: 'Draft', path: to, range: { from: 9, to: 9 } }), /empty/)
  const x = new Exporter(film({ kind: 'Draft', path: to }))
  await x.frame(new Uint8Array(640 * 360 * 4)); await x.cancel()
  await assert.rejects(x.frame(new Uint8Array(640 * 360 * 4)), e => e.cancelled)
  assert.deepEqual(fs.readdirSync(dir), []); assert.ok(!fs.existsSync(x.temp))
  const short = new Exporter(film({ kind: 'Draft', path: to }))
  await short.frame(new Uint8Array(640 * 360 * 4)); await assert.rejects(short.finish(), /stopped after 1 of 120/)
  assert.deepEqual(fs.readdirSync(dir), [])
  assert.equal(typeof place, 'function')
})

test('cleaning keeps the length and leaves the original', async t => {
  const dir = folder(t), file = await makeFilm(path.join(dir, 'film.mp4')), before = fs.readFileSync(file), c = new Cleaner(path.join(dir, 'clean'))
  const out = await c.clean(file, 0.8)
  near(Number((await ffprobe(out)).format.duration), 4, 0.03)
  assert.ok(before.equals(fs.readFileSync(file))); assert.equal(c.ready(file, 0.8), out)
  // Bursts of sound come out where they were: the cleaner's own delay is taken back out.
  const clicks = path.join(dir, 'c.wav')
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*700*t)*between(mod(t,1),0.5,0.6)+0.002*(random(0)-0.5)':s=48000:d=4", '-y', clicks])
  const a = await samples(clicks, { channels: 1 }), b = await samples(await c.clean(clicks, 0.8), { channels: 1 })
  const first = s => { for (let i = 0; i < s.length; i++) if (Math.abs(s[i]) > 0.1) return i }
  near(first(b), first(a), 480)
})

test('a project file cannot point Montart at a file', async t => {
  const dir = folder(t), file = await makeFilm(path.join(dir, 'film.mp4')), lib = new Library(path.join(dir, 'lib'))
  const projects = new Projects(lib, { thumbs: new Thumbs(), cleaner: new Cleaner(path.join(dir, 'clean')) }), other = path.join(dir, 'other.mp4')
  const r = await projects.take(file), shot = await projects.open(r.id), p = projects.now
  assert.equal(shot.state.edit.base ?? 'v1', 'v1'); assert.equal(shot.trouble, null)
  fs.copyFileSync(file, other)
  const m = await projects.addMedia(p, other)
  assert.equal(m.id, 'm1'); assert.equal((await projects.addMedia(p, other)).id, 'm1', 'the same file twice is the same media')
  assert.deepEqual((await lib.loadMedia(p.store, r.id)).found.map(x => x.id), ['m1'])
  assert.deepEqual((await lib.loadMedia(p.store, 'someone-elses')).found, [])
  p.store.write('media', { schema: 1, items: [{ id: 'm1', name: 'x', bookmark: Bookmark.make(other) }, { id: 'm2', name: 'y', path: other }, { id: 'm3', name: 'z', picture: '../../other.mp4' }, { id: 'm4', name: 'w', link: '../x' }] })
  const planted = await lib.loadMedia(p.store, r.id)
  assert.deepEqual(planted.found, []); assert.equal(planted.missing.length, 4)
})

test('a project is made, changed, kept and found again', async t => {
  const dir = folder(t), file = await makeFilm(path.join(dir, 'my film.mp4')), root = path.join(dir, 'lib'), make = () => new Projects(new Library(root), { thumbs: new Thumbs(), cleaner: new Cleaner(path.join(dir, 'clean')) })
  const a = make(), r = await a.take(file)
  assert.equal(r.name, 'my film'); assert.equal((await a.take(file)).id, r.id, 'the same film is the same project')
  await a.open(r.id)
  const png = path.join(dir, 'p.png')
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=yellow:s=321x201', '-frames:v', '1', '-y', png])
  const m = await a.addMedia(a.now, png)
  assert.ok(m.picture && m.framesAt(30) >= 1790)
  a.now.edits.apply({ op: 'insert', at: 60, src: 'm1', out: 30 }, 'person', a.now.sources)
  assert.throws(() => a.removeMedia(a.now, 'm1'), /so it stays/)
  a.keepWords(a.now, 'v1', [{ s: 0, e: 1, t: 'hello' }])
  a.now.book.create ; a.save(a.now, 'comments', [])
  assert.throws(() => a.save(a.now, 'edit', {})); assert.throws(() => a.save(a.now, '../x', {}))
  const b = make(), s = await b.open(r.id)
  assert.equal(s.ref.name, 'my film'); assert.deepEqual(s.bin.map(x => x.id), ['m1']); assert.equal(s.words.v1[0].t, 'hello')
  assert.equal(new Edit(s.state.edit).total, 150); assert.equal(b.film().total, 150); assert.ok(s.state.canUndo)
  const v = await b.addVersion(b.now, file); assert.equal(v, 'v2'); assert.equal(b.now.versions.at(-1).id, 'v2')
  assert.equal((await b.poster(r.id))[0], 0xff)
  // Only Montart's record goes; the video and picture stay.
  assert.deepEqual(b.forget(r.id), []); assert.ok(fs.existsSync(file) && fs.existsSync(png)); assert.ok(!fs.existsSync(b.library.documentURL(r.id)))
  await assert.rejects(b.take(dir), /Choose a video file/)
  assert.ok(Project)
})
