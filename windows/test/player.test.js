// The player, the saved pictures and the check of the finished film, in the hidden window. Every frame of the test film
// carries its own number as eight black or white bars, so what is on the screen can be told exactly.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, before } from 'node:test'
import { ffmpeg } from '../src/main/ffmpeg.js'
import { near } from './film.js'
import { PARTS, inPictures } from './pictures.js'

let dir, r
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montart-player-'))
  const v1 = path.join(dir, 'numbers.mp4')
  await ffmpeg(['-f', 'lavfi', '-i', "nullsrc=s=640x360:r=30:d=8,format=gray,geq=lum='if(mod(floor(N/pow(2,floor(X/80))),2),235,16)',format=yuv420p", '-f', 'lavfi', '-i', 'aevalsrc=0.2*sin(2*PI*440*t)|0.2*sin(2*PI*440*t):s=48000:d=8', '-c:v', 'libx264', '-preset', 'veryfast', '-g', '48', '-bf', '2', '-c:a', 'aac', '-t', '8', '-y', v1])
  const black = path.join(dir, 'black.png')
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=640x360', '-frames:v', '1', '-y', black])
  r = await inPictures(dir, { media: { v1 }, stills: { m1: black }, script: `${PARTS}
    const wait = ms => new Promise(d => setTimeout(d, ms)), out = {}
    // Everything that goes to the loudspeakers can also be measured.
    let ear = null
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (to, ...a) { if (to instanceof AudioDestinationNode && !(this instanceof AnalyserNode)) { ear = this.context.createAnalyser(); ear.fftSize = 8192; ear.smoothingTimeConstant = 0; connect.call(this, ear) } return connect.call(this, to, ...a) }
    const level = () => { const d = new Float32Array(ear.fftSize); ear.getFloatTimeDomainData(d); return Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length) }
    const pitch = () => { const d = new Float32Array(ear.frequencyBinCount); ear.getFloatFrequencyData(d); return d.indexOf(Math.max(...d)) * ear.context.sampleRate / ear.fftSize }
    const player = new Player(), look = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    look.canvas.width = 640; look.canvas.height = 360
    const number = from => { look.drawImage(from, 0, 0, 640, 360); let n = 0; for (let b = 0; b < 8; b++) if (look.getImageData(b * 80 + 40, 180, 1, 1).data[0] > 128) n += 2 ** b; return n }
    const states = [], shown = []
    player.on('state', s => states.push(s.playing)); 
    await player.load(film(), media, {})
    out.seeks = []
    for (const f of [0, 1, 47, 48, 49, 100, 99, 239, 7]) { const done = player.seek(f); await done; out.seeks.push([f, player.frame, number(player.canvas)]) }
    // Dragging: only the last wish counts.
    const drag = [10, 60, 110, 160, 210].map(f => player.seek(f)); await Promise.all(drag)
    out.drag = number(player.canvas)
    await player.step(1); await player.step(1); await player.step(-3); out.step = [player.frame, number(player.canvas)]
    // Playing.
    const off = player.on('frame', f => shown.push([f, number(player.canvas)]))
    const run = async (from, rate, ms) => { await player.seek(from); shown.length = 0; const t = performance.now(); player.play(rate); await wait(ms); const a = { frame: player.frame, level: level(), pitch: pitch(), rate: player.rate, shown: shown.slice(), took: performance.now() - t }; player.pause(); await wait(150); a.stood = [player.frame, number(player.canvas)]; return a }
    out.one = await run(30, 1, 1500)
    out.two = await run(0, 2, 1500)
    out.back = await run(120, -1, 1000)
    player.muted = true; out.quiet = await run(30, 1, 900); player.muted = false
    // Across a cut to an earlier place, with a clip at half speed after it and a held picture.
    const three = film([{ op: 'split', at: 60 }, { op: 'remove', from: 60, to: 150 }, { op: 'split', at: 90 }]), now = three.apply({ op: 'clip', clip: three.clips.at(-1).id, speed: 0.5 }).edit
    await player.load(now, media, {})
    out.want = Array.from({ length: now.total }, (_, i) => now.toSource(i)?.f ?? null)
    out.cut = await run(35, 1, 2200)
    player.loop = { from: 10, to: 40 }
    out.loop = await run(10, 1, 2500); player.loop = null
    // A film that ends stops on its last frame.
    out.end = await run(now.total - 15, 1, 1200)
    out.states = states; off()
    const blob = await player.snapshot(100, 320), picture = await createImageBitmap(blob)
    out.snap = [blob.type, picture.width, picture.height, number(picture), out.want[100]]
    out.png = [...(await player.png(20)).slice(0, 4)]
    // Two videos at once.
    const two = film([{ op: 'split', at: 90 }, { op: 'remove', from: 60, to: 120 }])
    await player.load(two.apply({ op: 'clip', clip: two.clips.at(-1).id, enter: { type: 'dissolve', dur: 20 } }).edit, media, {})
    await player.seek(60); out.joined = player.compositor.built.tail.length
    out.join = await run(40, 1, 1500)
    // The check of the finished picture.
    const { FilmCheck } = await import('./filmCheck.js')
    out.reads = FilmCheck.reads
    out.check = await FilmCheck.picture(input([{ op: 'overlay', src: 'm1', at: 60, dur: 30 }]))
    out.fade = await FilmCheck.picture(input([{ op: 'clip', clip: 'k1', enter: { type: 'black', dur: 20 } }]))
    out.peaks = [...(await FilmCheck.peaks('montart://media/v1', 8)).slice(100, 104)]
    // Finding people: an even picture has nobody in it.
    const { Person, Finder } = await import('./vision.js'), { Reframe } = await import('./reframe.js')
    await Person.ready()
    const c = new OffscreenCanvas(640, 360), x = c.getContext('2d'); x.fillStyle = '#335'; x.fillRect(0, 0, 640, 360)
    const mask = Person.mask(x.getImageData(0, 0, 640, 360))
    out.nobody = [await Reframe.glance(c), mask && mask.data.reduce((a, v, i) => i % 4 ? a : Math.max(a, v), 0)]
    x.fillStyle = '#fff'; x.beginPath(); x.arc(520, 180, 40, 0, 7); x.fill()
    out.eye = await Reframe.glance(c)
    await player.clear(); out.cleared = player.total
    player.close()
    return out` })
}, { timeout: 200000 })
after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

test('going to a frame shows exactly that one', () => {
  for (const [f, at, seen] of r.result.seeks) { assert.equal(at, f); assert.equal(seen, f) }
  assert.equal(r.result.drag, 210); assert.deepEqual(r.result.step, [209, 209])
})
test('playing keeps time, pitch and picture together', () => {
  for (const [name, from, rate] of [['one', 30, 1], ['two', 0, 2]]) {
    const a = r.result[name]
    assert.equal(a.rate, rate); near(a.frame - from, a.took / 1000 * 30 * rate, 30 * rate * 0.35)
    near(a.pitch, 440, 12); near(a.level, 0.2 / Math.SQRT2, 0.03)
    const late = a.shown.slice(Math.floor(a.shown.length / 2)).map(([f, n]) => Math.abs(Math.floor(f) - n)); assert.ok(late.filter(x => x <= 3).length > late.length * 0.9, `${name}: ${late}`)
    assert.equal(a.stood[1], Math.floor(a.stood[0]))
  }
  assert.ok(r.result.back.frame < 115 && r.result.back.frame > 60, r.result.back.frame); assert.ok(r.result.quiet.level < 0.001)
})
test('a cut, a slower clip, a loop and the end', () => {
  const { cut, want, loop, end } = r.result
  const late = cut.shown.map(([f, n]) => Math.abs(want[Math.min(want.length - 1, Math.floor(f))] - n))
  assert.ok(late.filter(x => x <= 4).length > late.length * 0.85, JSON.stringify(cut.shown.map(([f, n], i) => [Math.floor(f), n, late[i]])))
  assert.ok(loop.frame >= 9 && loop.frame <= 41 && loop.rate === 1, loop.frame)
  assert.equal(end.rate, 0); assert.equal(end.frame, want.length - 1); assert.equal(r.result.states.at(-1), false)
})
test('saved pictures are exact, and a join plays with two videos', () => {
  const [type, w, h, n, wanted] = r.result.snap
  assert.deepEqual([type, w, h, n], ['image/png', 320, 180, wanted]); assert.deepEqual(r.result.png, [137, 80, 78, 71])
  assert.equal(r.result.joined, 1); assert.ok(r.result.join.frame > 65)
})
test('an empty stretch is found, a fade that was asked for is not', () => {
  assert.deepEqual(r.result.check.map(p => [p.from, p.to, p.text]), [[60, 90, 'The picture is empty for 30 frames.']])
  assert.deepEqual(r.result.fade, []); assert.equal(r.result.reads, true)
  for (const p of r.result.peaks) near(p, 0.2, 0.02)
})
test('nobody is seen in an even picture, and the eye goes to what stands out', () => {
  assert.equal(r.result.nobody[0], null); assert.ok(r.result.nobody[1] < 128)
  near(r.result.eye.x, 520 / 640, 0.08); assert.equal(r.result.eye.sure, 0.3)
  assert.equal(r.result.cleared, 0)
})
