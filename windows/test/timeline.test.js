import assert from 'node:assert/strict'
import test from 'node:test'
import { Edit } from '../src/core/edl.js'
import { modelExtension } from '../src/ui/mediaBin.js'
import { TimelineView } from '../src/ui/timeline.js'

const media = (id, frames, more = {}) => ({ id, label: id, url: `montart://media/${id}`, fps: 30, frames, duration: frames / 30, size: { width: 1920, height: 1080 }, picture: null, hasSound: true, ...more })
/** A film of 300 frames on a track of exactly 900 points: three points a frame. */
function setup(ops = []) {
  let edit = Edit.fresh('v1', 30, 300)
  for (const op of ops) edit = edit.apply(op, 'person').edit
  const model = {
    shown: edit, media: { v1: media('v1', 300), m1: media('m1', 90), m2: media('m2', 1800, { picture: 'p' }) }, viewing: 'v1', peaks: {}, words: {}, beats: {}, cuts: {}, chapters: [], shownNotes: [], notes: [],
    layers: ['voice'], layerName: () => 'Sound', canEdit: true, snapping: false, playing: false, liveFrame: 0, frame: 0, boundaries: [], zoomTick: { serial: 0, factor: 0 }, tab: 'notes', fps: 30, drawTick: 0,
    ops: [], seeks: [],
    get total() { return this.shown.total }, get current() { return this.media.v1 }, get project() { return { bin: [this.media.m1, this.media.m2] } },
    editedFrame: (n) => n.f, set(v) { Object.assign(this, v) }, pause() { this.playing = false }, seek(f) { this.frame = f; this.seeks.push(f) }, selectNote(n) { this.selectedNote = n.id },
    edit(op) { this.ops.push(op); this.shown = this.shown.apply(op, 'person').edit; return true },
  }
  Object.defineProperties(model, Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(modelExtension)).filter(([k]) => !(k in model))))
  const view = new TimelineView(model)
  view.bounds = { width: 92 + 900 + 12, height: 232 }
  const lane = (kind) => { const l = view.lanes().find((l) => l.kind === kind); return l.y + l.height / 2 }
  const go = (from, to, y, keys = {}) => { Object.assign(view.keys, { shift: false, command: false, option: false }, keys); view.mouseDown({ x: view.x(from), y }); for (const k of [0.3, 0.7, 1]) view.mouseDragged({ x: view.x(from + (to - from) * k), y }); view.mouseUp() }
  return { model, view, lane, go }
}
const split = (at) => ({ op: 'split', at })

test('frames and points are each other\'s opposite, and the view stays inside the film', () => {
  const { view } = setup()
  assert.equal(view.perFrame, 3); assert.equal(view.x(100), 392); assert.equal(view.frameAt(392), 100)
  assert.equal(view.clampOffset(-5), 0); assert.equal(view.clampOffset(5), 0)
  view.setZoom(4, 100); assert.ok(Math.abs(view.x(100) - 392) < 1e-9)
  view.setZoom(1e9, 100); assert.equal(view.zoomLevel, 8, 'up to 24 points a frame')
  view.setZoom(0.01, 100); assert.equal(view.zoomLevel, 1); assert.equal(view.offset, 0)
})
test('the zoom keys zoom around the playhead and fit the film', () => {
  const { model, view } = setup()
  model.liveFrame = 150; model.zoomTick = { serial: 1, factor: 1.5 }; view.refresh(); assert.equal(view.zoomLevel, 1.5)
  view.refresh(); assert.equal(view.zoomLevel, 1.5, 'once for each press')
  model.zoomTick = { serial: 2, factor: 0 }; view.refresh(); assert.equal(view.zoomLevel, 1)
})
test('a wheel scrolls, a pinch zooms around the pointer', () => {
  const { view } = setup()
  view.setZoom(2, 0); const p = { x: 500, y: 60 }, under = view.frameAt(500)
  view.scrollWheel(p, 0, -10, true); assert.ok(Math.abs(view.zoomLevel - 2 * Math.exp(0.1)) < 1e-9); assert.ok(Math.abs(view.frameAt(500) - under) < 1e-9)
  view.setZoom(2, 0); view.scrollWheel(p, 3, 60, false); assert.equal(view.offset, 10)
  view.scrollWheel(p, -120, 60, false); assert.equal(view.offset, 0)
  view.scrollWheel(p, 0, 1e6, false); assert.equal(view.offset, 150)
})
test('the page turns when the playhead leaves the view', () => {
  const { model, view } = setup()
  view.setZoom(3, 0); model.playing = true; model.liveFrame = 99; view.step(null); assert.equal(view.offset, 94)
})
test('lanes stand as on the Mac', () => {
  const { model, view } = setup([{ op: 'overlay', kind: 'box', at: 10, dur: 60 }, { op: 'overlay', kind: 'ring', at: 40, dur: 60 }, { op: 'text', at: 0, text: 'Hi', style: 'title', dur: 30 }])
  assert.deepEqual(view.lanes().map((l) => [l.kind, l.name, l.y, l.height]), [['over:1', 'Over', 34, 14], ['over:0', '', 54, 14], ['picture', 'Picture', 74, 60], ['text', 'Text', 140, 16], ['layer:voice', 'Sound', 162, 58]])
  model.layers = ['voice', 'music', 'beds', 'fx']
  assert.ok(view.lanes().every((l) => l.height >= 14))
})
test('overlays never cover each other and stop at four rows', () => {
  const { view } = setup([0, 5, 10, 15, 20, 25].map((at) => ({ op: 'overlay', kind: 'box', at, dur: 60 })))
  assert.deepEqual(view.overRows().map((r) => r.length), [1, 1, 1, 3])
})
test('pressing beside the clips scrubs, on a clip selects it', () => {
  const { model, view, lane, go } = setup([split(100)])
  go(50, 80, 10); assert.deepEqual(model.seeks, [50, 59, 71, 80]); assert.equal(model.ops.length, 0)
  view.mouseDown({ x: view.x(150), y: lane('picture') }); view.mouseUp()
  assert.equal(model.selectedClip, model.shown.clips[1].id); assert.equal(model.frame, 150)
  model.seeks = []; view.mouseDown({ x: 50, y: 60 }); assert.equal(view.drag, null, 'the names are not the film')
})
test('the edges of a clip trim it', () => {
  const { model, lane, go } = setup([split(100)])
  const [a, b] = model.shown.clips
  go(101, 121, lane('picture'))
  assert.deepEqual(model.ops, [{ op: 'trim', clip: b.id, edge: 'in', to: 121 }])
  model.ops = []; go(99, 80, lane('picture'))
  assert.deepEqual(model.ops, [{ op: 'trim', clip: a.id, edge: 'out', to: 80 }])
  model.ops = []; go(79, 79, lane('picture')); assert.equal(model.ops.length, 1, 'pressing one frame beside the edge brings it to the pointer')
})
test('a trim stops at the ends of the video', () => {
  const { model, lane, go } = setup()
  go(299, 400, lane('picture')); assert.equal(model.ops.length, 0)
  go(1, 299, lane('picture')); assert.deepEqual(model.ops.map((o) => o.to), [299])
})
test('a trim reads out how much is gained or lost', () => {
  const { view, lane } = setup([split(100)])
  view.mouseDown({ x: view.x(101), y: lane('picture') }); view.mouseDragged({ x: view.x(130), y: 60 })
  assert.equal(view.readout, '-1.00s'); assert.equal(view.snapLine, 130)
})
test('Alt slips a clip, Ctrl on a cut rolls it', () => {
  const { model, lane, go } = setup([split(100), { op: 'trim', clip: 'k1', edge: 'in', to: 40 }])
  const [a] = model.shown.clips; model.ops = []
  go(30, 20, lane('picture'), { option: true }); assert.deepEqual(model.ops, [{ op: 'slip', clip: a.id, by: 10 }])
  model.ops = []; go(60, 50, lane('picture'), { command: true }); assert.deepEqual(model.ops, [{ op: 'roll', clip: a.id, by: -10 }])
  model.ops = []; go(30, 30, lane('picture'), { option: true }); assert.equal(model.ops.length, 0)
})
test('a clip is carried to its new place, and a shaking click moves nothing', () => {
  const { model, lane, go } = setup([split(100), split(200)])
  const [a] = model.shown.clips
  go(50, 53, lane('picture')); assert.equal(model.ops.length, 0)
  go(50, 240, lane('picture')); assert.deepEqual(model.ops, [{ op: 'move', clip: a.id, index: 1 }])
  model.ops = []; go(150, 152, lane('picture')); assert.equal(model.ops.length, 0)
  go(150, 140, lane('picture')); assert.equal(model.ops.length, 0, 'put back where it was')
})
test('Shift marks a stretch in either direction', () => {
  const { model, go } = setup()
  go(50, 80, 60, { shift: true }); assert.deepEqual([model.markIn, model.markOut], [50, 81])
  go(50, 20, 60, { shift: true }); assert.deepEqual([model.markIn, model.markOut], [20, 51])
})
test('snapping holds within seven points, not with Ctrl, and not to the edge that is dragged', () => {
  const { model, view } = setup()
  Object.assign(model, { snapping: true, boundaries: [100, 200], frame: 0 })
  assert.equal(view.snap(102), 100); assert.equal(view.snapLine, 100)
  assert.equal(view.snap(103), 103); assert.equal(view.snapLine, null)
  assert.equal(view.snap(102, 100), 102)
  view.keys.command = true; assert.equal(view.snap(102), 102)
})
test('an overlay is moved, and its edges make it longer or shorter', () => {
  const { model, lane, go } = setup([{ op: 'overlay', kind: 'media', src: 'm1', at: 60, dur: 60, in: 10 }])
  const { id } = model.shown.overlays[0], y = lane('over:0')
  go(90, 91, y); assert.equal(model.ops.length, 0); assert.equal(model.selectedOverlay, id); assert.equal(model.tab, 'media')
  go(90, 100, y); assert.deepEqual(model.ops, [{ op: 'overlay', id, at: 70 }])
  model.ops = []; go(130, 300, y); assert.deepEqual(model.ops, [{ op: 'overlay', id, dur: 80 }], 'no longer than the video itself')
  model.ops = []; go(70, 10, y); assert.deepEqual(model.ops, [{ op: 'overlay', id, dur: 90, at: 60, in: 0 }], 'no earlier than its first frame')
})
test('a sound is carried; music is held by its lower half', () => {
  const file = `${'0'.repeat(24)}.mp3`
  const { model, view, go } = setup([{ op: 'sound', kind: 'music', file, name: 'Piano', at: 0, dur: 300, db: -8 }, { op: 'sound', kind: 'fx', file, name: 'Door', at: 100, dur: 30, db: 0 }])
  model.api = { invoke: async () => ({ l: new Float32Array(0) }) }; model.redraw = () => {}
  const [music, door] = model.shown.sounds, y = view.lanes().find((l) => l.kind === 'sounds').y
  go(110, 150, y + 4); assert.deepEqual(model.ops, [{ op: 'sound', id: door.id, at: 140 }])
  model.ops = []; go(110, 112, y + 14); assert.deepEqual(model.ops, [{ op: 'sound', id: music.id, at: 2 }])
})
test('a note is chosen by its marker', () => {
  const { model, view } = setup()
  model.shownNotes = [{ id: 'n1', f: 100 }]
  view.mouseDown({ x: view.x(101), y: 28 }); assert.equal(model.selectedNote, 'n1'); assert.equal(model.tab, 'notes'); assert.equal(view.drag, null)
})
test('what is dropped on the picture goes into the film at the nearest cut, elsewhere over it', async () => {
  const { model, view, lane } = setup([split(100)])
  assert.deepEqual(view.place({ x: view.x(103), y: lane('picture') }), { at: 100, into: true })
  assert.deepEqual(view.place({ x: view.x(110), y: lane('picture') }), { at: 110, into: true })
  assert.deepEqual(view.place({ x: view.x(103), y: 200 }), { at: 103, into: false })
  assert.ok(view.draggingUpdated({ x: view.x(103), y: 200 })); assert.equal(view.readout, 'Over the Film')
  await view.drop({ x: view.x(103), y: lane('picture') }, 'montart-media:m1', [])
  assert.deepEqual(model.ops, [{ op: 'insert', at: 100, src: 'm1', in: 0, out: 90 }]); assert.equal(view.readout, null)
  model.ops = []; model.take = async () => ['m1', 'm2']
  await view.drop({ x: view.x(200.5), y: 200 }, '', ['a.mp4', 'b.png']); assert.deepEqual(model.ops.map((o) => [o.src, o.at, o.dur]), [['m2', 200, 120], ['m1', 200, 90]])
})
test('nothing is changed when the pointer is taken away', () => {
  const { model, view, lane } = setup([split(100)])
  view.mouseDown({ x: view.x(101), y: lane('picture') }); view.mouseDragged({ x: view.x(150), y: 60 }); view.mouseLost(); view.mouseUp()
  assert.equal(model.ops.length, 0); assert.equal(view.readout, null)
})
