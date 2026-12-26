import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { main, model as plain, until, wait } from './storyFakes.js'
import { SceneHelper, ScriptDraft, Studio } from '../src/ui/studio.js'
import { extendModel } from '../src/ui/model.js'
import { ShapeKeys } from '../src/ui/shapeEditor.js'

// The guide is the scene engine's own text; where it is not there yet, one word of it is enough here.
if (!await import('../src/scene/guide.js').catch(() => null)) registerHooks({ resolve: (s, c, next) => s.endsWith('scene/guide.js') ? { url: 'fake:guide', format: 'module', shortCircuit: true } : next(s, c),
  load: (u, c, next) => u === 'fake:guide' ? { format: 'module', source: "export const Guide = { topics: ['start'], text: t => t === 'start' ? 'film({}); draw(t => {})' : null }", shortCircuit: true } : next(u, c) })
const { StudioTools } = await import('../src/ui/studioTools.js')

const red = "film({ size: [320, 180], length: 1 }); const c = color('main', '#ff0000'); draw(t => rect({ x: 160, y: 90, w: 320, h: 180, fill: c }));"
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')
globalThis.createImageBitmap ??= async () => ({ width: 320, height: 180 })
/** The scene engine's side of the bridge: it runs the script, with nothing that draws. */
function engine() {
  const none = () => {}, hung = new Map()
  // As the engine tells it.
  const told = f => { try { return f() } catch (e) { throw new Error(`${e} (line 1)`) } }
  const run = a => {
    let f, tick; const params = {}
    new Function('film', 'draw', 'color', 'shape', 'rect', 'cutout', a.script)(o => { f = o }, d => { tick = d }, (n, v) => { params[n] = { kind: 'color', value: a.given[n] ?? v }; return params[n].value },
      (n, v) => { params[n] = { kind: 'shape', value: a.given[n] ?? [[0, v]] }; return { at: () => [] } }, none, none)
    const [width, height] = f.size ?? [1920, 1080], fps = 30, seconds = f.length ?? 5
    return { facts: { width, height, fps, seconds, frames: Math.round(seconds * fps), tempo: 120, sounds: 0, cuts: [], markers: [], params }, tick }
  }
  const k = main({
    'scene.open': a => a.script.includes('for (;;)') ? new Promise((_, no) => hung.set(a.worker, no)) : told(() => run(a).facts),
    'scene.stop': a => { hung.get(a.worker)?.(new Error('ended')); hung.delete(a.worker) },
    'scene.frame': a => told(() => { run(a).tick(a.t); return { jpeg: JPEG } }), 'scene.sheet': () => ({ jpeg: JPEG }), 'scene.strip': () => ({ jpeg: JPEG }),
    'scene.check': a => { k.tell('scene.progress', { job: a.job, progress: 0.5 }); return { findings: [{ rule: 'flash', frame: 3, until: 9, text: 'It flashes', serious: true }], report: 'It flashes' } },
    'scene.make': a => { k.tell('scene.progress', { job: a.job, progress: 0.5 }); return { path: `/Films/${a.id}/v1.${a.clear ? 'mov' : 'mp4'}` } },
  })
  return k
}
function model(k = engine()) {
  const m = plain(k)
  extendModel(StudioTools)
  m.studio = new Studio(m)
  return m
}
const said = a => a.parts.map(p => p.text ?? '').join('')

test('a script is read, seen, changed and undone', async () => {
  const m = model(), s = m.studio
  m.newScript()
  assert.equal(m.showStudio, true)
  s.write(red)
  await s.read()
  assert.equal(s.seconds, 1); assert.equal(s.size.width, 320)
  await until(() => s.picture)
  s.write('film({}); draw(t => nothing());')
  await s.read()
  await until(() => s.trouble)
  assert.match(s.trouble, /nothing/)
  s.undo(-1)
  assert.equal(s.draft.script, red)
  await s.read()
  await until(() => s.trouble === null)
  assert.equal((await m.library.scripts())[0].script, red, 'it is kept')
  s.undo(1); assert.match(s.draft.script, /nothing/)
  m.leaveStudio()
  assert.equal(m.showStudio, false); assert.equal(s.draft, null)
})

test('an outline drawn on the picture is a setting of the script', async () => {
  const k = new ShapeKeys([[0, [[0, 0], [100, 0], [100, 100], [0, 100]]]]), m = model(), s = m.studio
  m.newScript()
  s.write("film({ size: [320, 180], length: 3 }); const m = shape('Mask', [[0, 0], [10, 0], [10, 10]]); draw(t => cutout(m.at(t), () => {}));")
  await s.read()
  assert.equal(new ShapeKeys(s.facts.params.Mask.value).at(0).length, 3)
  s.set('Mask', k.json); await s.read()
  assert.equal(s.trouble, null); assert.deepEqual(new ShapeKeys(s.draft.given.Mask).json, k.json)
  s.set('Mask', null); assert.deepEqual(s.draft.given, {})
})

test('a script that never ends is stopped and the next one runs', async () => {
  const k = engine(), h = new SceneHelper('studio', k.api), stop = new AbortController()
  const t = h.open('film({}); for (;;) {}', {}, {}, stop.signal)
  await wait(20)
  stop.abort()
  await assert.rejects(t, { name: 'AbortError' })
  assert.deepEqual(k.calls.filter(([n]) => n === 'scene.stop').map(c => c[1]), [{ worker: 'studio' }])
  assert.equal((await h.open(red)).frames, 30)
  const again = h.open('film({}); for (;;) {}')
  await wait(5); h.stop()
  await assert.rejects(again, { name: 'AbortError' })
})

test('files get short names, and typing is one step for each pause', () => {
  const m = model(), s = m.studio
  m.newScript()
  s.add(['C:\\a.png', 'C:\\b.mp4', 'C:\\a.png'])
  assert.deepEqual(s.draft.files, { f1: 'C:\\a.png', f2: 'C:\\b.mp4' })
  s.write(red)
  for (const t of ['a', 'ab', 'abc']) s.write(t, true)
  assert.deepEqual(s.draft.past, [])
  s.write(red); assert.deepEqual(s.draft.past, ['abc'])
  s.close()
  const d = new ScriptDraft({ script: red, name: 'x'.repeat(200) }), back = ScriptDraft.read(d.id, d.json)
  assert.equal(back.name.length, 80); assert.equal(back.id, d.id); assert.equal(ScriptDraft.read('../x', d.json), null)
})

test('an agent reads the guide, writes, changes, sees, checks and makes, then a piece for the film', async () => {
  const k = engine(), m = model(k)
  assert.match(said(await m.runTool('studio_guide', {})), /draw\(t/)
  assert.equal((await m.runTool('studio_guide', { topic: 'nowhere' })).failed, true)
  const wrong = await m.runTool('write_scene', { name: 'Red', script: 'film({}); oops', film: true })
  assert.equal(wrong.failed, true); assert.match(said(wrong), /oops/)
  const id = m.studio.draft.id
  const wrote = await m.runTool('write_scene', { name: 'Red', script: red, scene: id })
  assert.equal(wrote.failed, false, said(wrote)); assert.match(said(wrote), /320 by 180, 30 frames a second, 1 seconds, 0 sounds/)
  assert.equal((await m.runTool('change_scene', { changes: [{ old: '160', new: '1' }] })).failed, false, '160 is there once')
  const twice = await m.runTool('change_scene', { changes: [{ old: '180', new: '1' }] })
  assert.ok(twice.failed && said(twice).includes('2 times'), said(twice))
  await m.runTool('change_scene', { changes: [{ old: 'x: 1,', new: 'x: 160,' }], settings: { main: '#0000ff' } })
  assert.equal(m.studio.draft.script, red); assert.deepEqual(m.studio.draft.given, { main: '#0000ff' })
  const seen = await m.runTool('see_scene', { times: [0.5], large: true })
  assert.equal(seen.parts[1].data, JPEG); assert.equal(k.calls.findLast(([n]) => n === 'scene.frame')[1].given.main, '#0000ff')
  assert.equal(said(await m.runTool('check_scene', {})), 'It flashes'); assert.equal(m.studio.findings[0].serious, true)
  const made = await m.runTool('make_scene', {})
  assert.equal(made.failed, false, said(made))
  assert.deepEqual(m.made, [{ id, name: 'Red', path: `/Films/${id}/v1.mp4` }]); assert.equal(m.studio.progress, null)

  const home = id, placed = []
  m.set({ project: { ref: { id: home }, bin: [{ id: 'm1', label: 'Logo', picture: 'x' }], versions: [{ id: 'v1' }], media: {}, sources: [] }, showStudio: false })
  m.placeMade = async (d, path, p, place, at) => { placed.push([d.media, path.slice(-3), p.ref.id, place, at]); return 'm2' }
  const piece = await m.runTool('write_scene', { name: 'Title', clear: true, script: red })
  assert.match(said(piece), /m1 \(picture, Logo\), v1 \(video, the film itself\)/)
  assert.deepEqual(k.calls.findLast(([n]) => n === 'scene.open')[1].names, { m1: { project: home, media: 'm1' }, v1: { project: home, media: 'v1' } })
  assert.match(said(await m.runTool('make_scene', { place: 'over', at: 3 })), /It is m2 in the added media, laid over the film/)
  await m.runTool('make_scene', {})
  assert.deepEqual(placed, [[null, 'mov', home, 'over', 3], ['m2', 'mov', home, 'bin', null]], 'made again, it takes the place of the first')
  assert.equal((await m.library.scripts(home))[0].media, 'm2')
})

test('while the Studio works nothing else starts, and Cancel ends it', async () => {
  const k = engine(), m = model(k)
  let end
  const invoke = k.api.invoke
  k.api.invoke = (n, a) => n === 'scene.make' ? new Promise((_, no) => { end = no }) : n === 'scene.stop' ? (end?.(new Error('ended')), Promise.resolve()) : invoke(n, a)
  m.newScript(); m.studio.write(red)
  const t = m.studio.make()
  await until(() => m.studio.busy && end)
  await assert.rejects(m.studio.check(), /busy/); await assert.rejects(m.studio.make(), /busy/)
  m.studio.cancel()
  await assert.rejects(t, { name: 'AbortError' })
  assert.equal(m.studio.busy, false); assert.deepEqual(m.made, [])
})
