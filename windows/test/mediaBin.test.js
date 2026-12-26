import assert from 'node:assert/strict'
import test from 'node:test'
import { Edit } from '../src/core/edl.js'
import { hexText, isPicture, isSound, modelExtension, movedOverlay, overlayBox, peaksOfSamples, pointsOf } from '../src/ui/mediaBin.js'
import { wordAt, wordPieces } from '../src/ui/wordsPanel.js'

const model = (over = {}) => Object.defineProperties({ ops: [], fps: 30, total: 300, frame: 10, tab: 'notes', peaks: {}, drawTick: 0, said: [], edit(o) { this.ops.push(o); return true }, seek() {}, set(v) { Object.assign(this, v) }, say(t) { this.said.push(String(t.message ?? t)) },
  pathOf: (f) => f, shown: Edit.fresh('v1', 30, 300), ...over }, Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(modelExtension)).filter(([k]) => !(k in over))))
const film = { size: { width: 1920, height: 1080 } }

test('a cutaway covers the film, a phone picture starts small', () => {
  const m = model({ current: film, media: { m1: { ...film, fps: 30, frames: 600, picture: null }, m2: { size: { width: 1080, height: 1920 }, picture: 'x', fps: 30, frames: 1800 }, m3: { size: { width: 1080, height: 1920 }, picture: null, fps: 60, frames: 60 } } })
  m.layMedia('m1'); m.layMedia('m2', 250); m.layMedia('m3', 0)
  assert.deepEqual(m.ops[0], { op: 'overlay', kind: 'media', src: 'm1', at: 10, dur: 290, w: 1, h: 1 })
  assert.deepEqual(m.ops[1], { op: 'overlay', kind: 'media', src: 'm2', at: 250, dur: 50, w: 0.32, round: 0.12, shadow: false })
  assert.equal(m.ops[2].dur, 30); assert.equal(m.ops[2].shadow, true)
  m.insertMedia('m2'); assert.deepEqual(m.ops[3], { op: 'insert', at: 10, src: 'm2', in: 0, out: 120 })
  m.frame = 299; m.insertMedia('m1'); assert.equal(m.ops[4].at, 300, 'at the end it is added behind')
})
test('files that are dropped become media, sounds go over the film, and trouble is said by name', async () => {
  const asked = [], m = model({ project: { ref: { id: 'p' }, bin: [] }, changeProject(v) { this.project = { ...this.project, ...v } }, addSound: async (...a) => { asked.push(a) }, peaksOf: async () => new Float32Array(3),
    api: { invoke: async (name, a) => { if (a.path.endsWith('bad.mov')) throw new Error('No picture'); return { id: `m${m.bin.length + 1}`, label: 'x', hasSound: true } } } })
  assert.deepEqual(await m.take(['C:\\a\\one.mp4', 'C:\\a\\song.MP3', 'C:\\a\\bad.mov', 'C:\\a\\two.png']), ['m1', 'm2'])
  assert.deepEqual(asked, [['music', '', { file: 'C:\\a\\song.MP3' }]]); assert.deepEqual(m.said, ['bad.mov: No picture']); assert.equal(m.tab, 'media'); assert.equal(m.bin.length, 2)
  assert.ok(isPicture('a.JPG') && isSound('b.wav') && !isSound('b.mp4'))
})
test('an overlay stands where the picture draws it, half way through a slow move too', () => {
  const v = { x: 0.5, y: 0.5, w: 0.5, h: null, dur: 101, to: { x: 0.7, y: 0.5, w: 1 } }, size = { width: 1000, height: 500 }
  assert.deepEqual(overlayBox(v, 0, { width: 200, height: 100 }, size), { midX: 500, midY: 250, width: 500, height: 250 })
  const mid = overlayBox({ ...v, h: 0.5 }, 50, null, size); assert.equal(Math.round(mid.midX), 600); assert.equal(mid.width, 750); assert.equal(mid.height, 375)
  assert.equal(overlayBox({ ...v, to: null }, 0, null, size).height, 175)
})
test('a drag sets the place, and past the middle of a slow move the end place', () => {
  const v = { x: 0.5, y: 0.5, w: 0.5, h: 0.4, dur: 100, to: null }, size = { width: 1000, height: 500 }
  assert.deepEqual(movedOverlay(v, 80, size, { x: 100, y: -50 }, 1), { x: 0.6, y: 0.4 })
  assert.deepEqual(movedOverlay(v, 0, size, { x: 0, y: 0 }, 2), { x: 0.5, y: 0.5, w: 1, h: 0.8 })
  assert.deepEqual(movedOverlay({ ...v, to: { x: 0.2, y: 0.2, w: 0.5 } }, 51, size, { x: 100, y: 0 }, 1), { to: { x: 0.3, y: 0.2, w: 0.5 } })
  assert.deepEqual(movedOverlay({ ...v, to: { x: 0.2, y: 0.2, w: 0.5 } }, 50, size, { x: 100, y: 0 }, 1), { x: 0.6, y: 0.5 })
})
test('colours, peaks and volume points', () => {
  assert.equal(hexText('#AABBCC'), '#aabbcc'); assert.equal(hexText({ r: 1, g: 0.5, b: 0 }), '#ff8000'); assert.equal(hexText('red'), '#ff6a5c')
  const l = new Float32Array(1000); l[10] = 0.5; l[700] = -2; assert.deepEqual([...peaksOfSamples({ l, r: l })], [0.5, 1])
  let e = Edit.fresh('v1', 30, 300)
  for (const [at, db] of [[200, -6], [50, 3]]) e = e.apply({ op: 'point', layer: 'voice', at, db }, 'person').edit
  assert.deepEqual(pointsOf(e, 'voice'), [{ at: 50, db: 3 }, { at: 200, db: -6 }])
})
test('long silences are written between the words, and the word being said is found', () => {
  const list = [{ t: 'One', at: 0, s: 0, e: 10 }, { t: 'two', at: 12, s: 12, e: 20 }, { t: 'three', at: 60, s: 60, e: 70 }]
  assert.deepEqual(wordPieces(list, 30).map((p) => p.text), ['One', ' ', 'two', '  [1.3s]  ', 'three'])
  assert.deepEqual([-1, 0, 11.4, 11.5, 59, 1000].map((f) => wordAt(list, f)), [-1, 0, 0, 1, 1, 2])
})
