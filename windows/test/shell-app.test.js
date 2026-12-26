import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { deflateRawSync } from 'node:zlib'
import * as bridge from '../src/main/bridge.js'
import { Dialogs, fileName } from '../src/main/dialogs.js'
import { ffmpeg, ffprobe } from '../src/main/ffmpeg.js'
import { CSP, answerWith, appFile, rangeOf } from '../src/main/protocol.js'
import { clock, develop, nameFor, within } from '../src/main/record.js'
import { Settings } from '../src/main/settings.js'
import { Voice, spread, wordsFrom } from '../src/main/voice.js'
import { Words, unzip, wordsOfWhisper } from '../src/main/words.js'
import { folder, makeFilm, near } from './film.js'

test('the bridge answers with a value or an error in words', async t => {
  bridge.reset(); t.after(bridge.reset)
  bridge.handle('a.good', a => bridge.take(a, 'id', 'path').path)
  bridge.handle('a.bad', () => { throw new Error('no such thing') })
  assert.deepEqual(await bridge.answer('a.good', { id: 1, path: 'x' }), { value: 'x' }); assert.deepEqual(await bridge.answer('a.good', [1, 'x']), { value: 'x' })
  assert.equal((await bridge.answer('a.bad')).error, 'No such thing'); assert.match((await bridge.answer('a.none')).error, /a\.none/)
  assert.throws(() => bridge.handle('a.good', () => {}), /twice/)
  // Only Montart's own page is listened to.
  let door; bridge.connect({ handle: (_n, fn) => { door = fn } }, () => [], e => e.mine)
  assert.deepEqual(await door({ mine: false }, 'a.good', { id: 1, path: 'x' }), { error: 'Not allowed' }); assert.deepEqual(await door({ mine: true }, 'a.good', { id: 1, path: 'x' }), { value: 'x' })
})

test('the private addresses give ranges and only what the page may have', async t => {
  assert.equal(rangeOf(null, 10), null); assert.deepEqual(rangeOf('bytes=2-4', 10), { from: 2, to: 4 }); assert.deepEqual(rangeOf('bytes=7-', 10), { from: 7, to: 9 }); assert.deepEqual(rangeOf('bytes=-3', 10), { from: 7, to: 9 }); assert.equal(rangeOf('bytes=10-', 10), false)
  const dir = folder(t), file = path.join(dir, 'a.mp4'); fs.writeFileSync(file, '0123456789')
  for (const p of ['src/main/main.js', 'package.json', 'src/ui/../main/main.js', 'src/ui\\..\\main\\main.js', 'node_modules/electron/index.js', 'src/ui//x', 'src/ui/']) assert.equal(appFile(p, dir), null, p)
  assert.ok(appFile('src/ui/app.js', dir))
  const root = path.join(import.meta.dirname, '..'), ask = answerWith({ root, resolve: async ([id]) => id === 'v1' ? { file } : id === 'j' ? { data: Buffer.from('x'), type: 'image/jpeg' } : null })
  const r = await ask(new Request('http://media/v1', { headers: { range: 'bytes=2-4' } }))
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 2-4/10'); assert.equal(await r.text(), '234')
  assert.equal((await ask(new Request('http://media/v1', { headers: { range: 'bytes=50-' } }))).status, 416)
  assert.equal(await (await ask(new Request('http://media/v1'))).text(), '0123456789'); assert.equal((await ask(new Request('http://media/v9'))).status, 404); assert.equal((await ask(new Request('http://other/v1'))).status, 404)
  assert.equal((await ask(new Request('http://media/~app/src/main/main.js'))).status, 404); assert.equal((await ask(new Request('http://media/~app/src/ui/%2e%2e%2fmain/main.js'))).status, 404)
  const page = await ask(new Request('http://media/~app/src/ui/index.html'))
  assert.equal(page.headers.get('content-security-policy'), CSP); assert.doesNotMatch(CSP, /unsafe-eval'.*unsafe-eval'|https?:|\*/)
})

test('settings are kept, and only a chosen file may be written', async t => {
  const dir = folder(t), s = new Settings(dir)
  s.set('volume', 0.5); assert.equal(new Settings(dir).get('volume'), 0.5); assert.equal(s.get('constructor'), null); assert.throws(() => s.set('../x', 1))
  assert.equal(fileName('a/b:c?.mp4'), 'a b c .mp4'); assert.equal(fileName('CON.mp4'), '_CON.mp4'); assert.equal(fileName(' .. '), 'Film')
  const to = path.join(dir, 'chosen'), d = new Dialogs({ app: { getPath: () => dir }, window: () => null, dialog: { showSaveDialog: async () => ({ filePath: to }) } })
  assert.throws(() => d.write(to, 'x'), /choose where/)
  assert.equal(await d.save({ name: 'x', extensions: ['srt'], data: 'hello' }), `${to}.srt`); assert.equal(fs.readFileSync(`${to}.srt`, 'utf8'), 'hello')
  assert.ok(d.allowed(`${to}.srt`)); assert.ok(!d.allowed(path.join(dir, 'other.srt')))
})

function zip(files) {
  const parts = [], list = []; let at = 0
  for (const [name, text] of files) {
    const n = Buffer.from(name), d = Buffer.from(text), c = deflateRawSync(d), h = Buffer.alloc(30), e = Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(8, 8); h.writeUInt32LE(c.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26)
    e.writeUInt32LE(0x02014b50); e.writeUInt16LE(8, 10); e.writeUInt32LE(c.length, 20); e.writeUInt32LE(d.length, 24); e.writeUInt16LE(n.length, 28); e.writeUInt32LE(at, 42)
    parts.push(h, n, c); list.push(e, n); at += 30 + n.length + c.length
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16)
  return Buffer.concat([...parts, dir, end])
}
test('the speech program is asked for, checked, and unpacked only where it belongs', async t => {
  const dir = folder(t), z = zip([['Release/whisper-cli.exe', 'program'], ['../../evil.dll', 'x'], ['Release/ggml.dll', 'part'], ['Release/other.exe', 'no']]), weights = Buffer.from('weights')
  const sha = b => crypto.createHash('sha256').update(b).digest('hex'), what = (name, b) => ({ name, size: b.length, sha256: sha(b), url: `https://x/${name}` })
  assert.deepEqual(unzip(z, n => n.endsWith('.dll')).map(f => f.name), ['evil.dll', 'ggml.dll']); assert.throws(() => unzip(Buffer.from('nothing'.repeat(9)), () => true), /damaged/)
  let gets = 0, yes = false, wrong = true
  const w = new Words(dir, { platform: 'win32', ask: async bytes => { assert.equal(bytes, z.length + 7); return yes }, program: what('p.zip', z), model: what('m.bin', weights), get: async u => { gets++; return new Response(u.endsWith('zip') ? z : wrong ? 'WEIGHTS' : weights) } })
  const film = await makeFilm(path.join(dir, 'f.mp4'))
  await assert.rejects(w.find(film, 4), e => e.cancelled); assert.equal(gets, 0, 'nothing is fetched before a yes')
  yes = true; await assert.rejects(w.fetch(() => {}), /not the ones/); assert.ok(!w.ready)
  assert.deepEqual(fs.readdirSync(w.folder).sort(), ['ggml.dll', 'whisper-cli.exe'])
  wrong = false; await w.fetch(() => {}); assert.ok(w.ready)
  await assert.rejects(new Words(dir, { platform: 'darwin', model: { name: 'none', size: 1 } }).find(film, 4), /Windows only/)
})
test('whisper writes pieces; Montart keeps whole words', () => {
  const p = (text, from, to) => ({ text, offsets: { from, to } })
  assert.deepEqual(wordsOfWhisper({ transcription: [p('', 0, 0), p(' Hel', 0, 200), p('lo', 200, 400), p(',', 400, 400), p(' [Music]', 500, 600), p(' [', 600, 610), p('BLANK', 610, 620), p('_AUDIO]', 620, 630), p(' you', 700, 1000), p(' -', 1000, 1100)] }), [{ s: 0, e: 0.4, t: 'Hello,' }, { s: 0.7, e: 1, t: 'you' }])
  assert.deepEqual(wordsOfWhisper(null), [])
})
test('words are found by the real program, where it is here', async t => {
  const cli = '/opt/homebrew/bin/whisper-cli', model = process.env.WHISPER_MODEL
  if (!fs.existsSync(cli) || !model) return t.skip('set WHISPER_MODEL to a model file')
  const dir = folder(t), said = path.join(dir, 'said.aiff'), w = new Words(dir, { cli, model: { name: 'm.bin', size: 1 } })
  assert.equal(spawnSync('say', ['-o', said, 'The quick brown fox jumps over the lazy dog.']).status, 0)
  fs.mkdirSync(w.folder); fs.symlinkSync(model, path.join(w.folder, 'm.bin'))
  const found = await w.find(said, 10, { language: 'en' })
  assert.match(found.map(x => x.t).join(' ').toLowerCase(), /quick brown fox jumps over the lazy dog/); assert.ok(found.every((x, i) => x.e > x.s && (!i || x.s >= found[i - 1].s)))
  assert.deepEqual(fs.readdirSync(w.folder), ['m.bin'])
})

test('the voice gives words with their full stops', async () => {
  const text = 'Hello, big world.', marks = [[0, 0, 5], [0.5, 7, 3], [2.5, 11, 5]], w = wordsFrom(text, marks, 3)
  assert.deepEqual(w, [{ s: 0, e: 0.5, t: 'Hello,' }, { s: 0.5, e: 1.7, t: 'big' }, { s: 2.5, e: 3, t: 'world.' }])
  assert.deepEqual(wordsFrom(text, spread(text, 3), 3).map(x => x.t), ['Hello,', 'big', 'world.'])
  assert.deepEqual((await new Voice().speak('  ')).words, []); await assert.rejects(new Voice({ platform: 'darwin' }).speak('hi'), /Windows only/)
})

test('a recording is made into a steady film as long as it ran', async t => {
  assert.equal(nameFor(new Date(2026, 0, 2, 3, 4, 5)), 'Recording 2026-01-02 03.04.05'); assert.equal(clock(3725), '1:02:05'); assert.equal(clock(65), '1:05')
  assert.deepEqual(within(1, { x: 150, y: 50 }, { x: 100, y: 0, width: 100, height: 100 }), { t: 1, x: 0.5, y: 0.5 }); assert.equal(within(1, { x: 99, y: 0 }, { x: 100, y: 0, width: 9, height: 9 }), null)
  const dir = folder(t), raw = path.join(dir, 'r.webm'), out = path.join(dir, 'r.mp4')
  // A screen that stood still sends few pictures, at odd times, in an odd size.
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=641x361:r=7:d=1', '-f', 'lavfi', '-i', 'sine=d=3:r=48000', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-deadline', 'realtime', '-c:a', 'libopus', '-y', raw])
  assert.equal(await develop(raw, out, 3), out)
  const j = await ffprobe(out), v = j.streams.find(s => s.codec_type === 'video')
  assert.equal(v.r_frame_rate, '30/1'); near(Number(v.nb_frames), 90, 1); assert.equal(v.width, 640); assert.equal(v.height, 360); near(Number(j.format.duration), 3, 0.05)
  fs.writeFileSync(raw, ''); assert.equal(await develop(raw, out, 3), null)
})
