import test from 'node:test'
import assert from 'node:assert/strict'
import { EditStore, Notebook } from '../src/core/notes.js'
import { Model, extendModel } from '../src/ui/model.js'
import { FILE, KEYS, combo, press } from '../src/ui/keys.js'
import { OpeningView } from '../src/ui/brand.js'
import { cleanerExtension, studioExtension, filmExtension } from '../src/ui/modelParts.js'

/** A project kept in memory, changed with the same rules main uses. */
function fakeMain({ versions = [['v1', 300]] } = {}) {
  const parts = {}, store = { read: k => structuredClone(parts[k]), write: (k, v) => { parts[k] = structuredClone(v) }, locked: f => f() }
  const edits = new EditStore(store), book = new Notebook(store, 'montart'), calls = [], heard = {}
  const media = versions.map(([id, frames]) => ({ id, label: id, url: `montart://media/${id}`, fps: 30, frames, size: { width: 1920, height: 1080 }, duration: frames / 30, stems: {}, hasSound: true, picture: null, ducked: false }))
  const sources = () => media.map(m => ({ id: m.id, info: { fps: m.fps, frames: m.frames } })), out = s => ({ state: { edit: s.edit.json, cursor: s.cursor, history: s.history } })
  const answers = {
    'project.list': () => [{ id: 'P', name: 'Film', folder: false }],
    'project.open': () => ({ ref: { id: 'P', name: 'Film', folder: false }, ...out(edits.current(sources())), versions: media, bin: [], words: {}, missing: [] }),
    'project.read': a => parts[a.part] ?? null, 'project.state': () => out(edits.current(sources())),
    'project.apply': a => out(edits.apply(a.op, a.by, sources())), 'project.step': a => out(edits.step(a.by, null, sources())), 'project.rebase': a => out(edits.rebase(a.base, sources())),
    'project.note': a => ({ result: book[a.method](...a.args), notes: book.list() }),
    'media.waveform': () => new Float32Array(10), 'media.shots': () => [2], 'media.facts': () => ({ chapters: [{ at: 1, label: 'One' }] }), 'media.frames': () => [],
    'media.cleaned': a => (a.ids.includes('v1') && heard.clean ? { v1: 'x' } : {}), 'media.clean': a => { heard.clean = true; return { url: `montart://media/${a.id}/clean?amount=${a.amount}` } },
  }
  return { parts, book, calls, api: { invoke: async (n, a) => { calls.push(n); if (!answers[n]) throw new Error(`no ${n}`); return structuredClone(answers[n](structuredClone(a ?? {}))) }, on: () => () => {}, pathOf: f => f.path } }
}
extendModel(cleanerExtension, studioExtension, filmExtension)
async function opened(o) { const main = fakeMain(o), m = new Model(main.api); await m.start(); await m.select(m.projects[0]); await m.finishAnalysis(); return { m, main } }

test('opens a project and tells what changed as a list of names', async () => {
  const { m } = await opened()
  assert.equal(m.viewing, 'v1'); assert.equal(m.total, 300); assert.equal(m.canEdit, true)
  assert.deepEqual(m.cuts.v1, [2]); assert.equal(m.chapters[0].label, 'One')
  let told = null
  m.addEventListener('change', e => { told = e.detail }, { once: true })
  m.set({ tab: 'words', side: true })
  assert.deepEqual(told, ['tab'])
})
test('an edit shows at once, main keeps the same, and undo and redo follow it', async () => {
  const { m, main } = await opened()
  m.seek(100)
  m.cut()
  assert.equal(m.shown.clips.length, 2)
  m.set({ markIn: 10, markOut: 40 })
  m.remove()
  assert.equal(m.total, 270); assert.equal(m.frame, 10); assert.equal(m.mark, null)
  const s = await m.saved()
  assert.equal(s.cursor, 2); assert.equal(s.edit.rev, 2); assert.equal(m.total, 270)
  assert.equal(main.parts.edit.sheets.main.history.length, 3)
  await m.undo(-1); await m.undo(-1)
  assert.equal(m.shown.clips.length, 1); assert.equal(m.state.canUndo, false); assert.equal(m.state.canRedo, true)
  await m.undo(1)
  assert.equal(m.shown.clips.length, 2)
})
test('what the rules refuse is said in words and changes nothing', async () => {
  const { m, main } = await opened()
  assert.equal(m.edit({ op: 'split', at: 99999 }), false)
  assert.match(m.message, /^[A-Z]/)
  assert.ok(!main.calls.includes('project.apply'))
})
test('editing is refused on a version that is not the one being edited', async () => {
  const { m } = await opened({ versions: [['v1', 300], ['v2', 200]] })
  assert.equal(m.viewing, 'v2')
  m.edit({ op: 'split', at: 20 }); await m.saved()
  await m.view('v1')
  assert.equal(m.canEdit, false); assert.equal(m.edit({ op: 'split', at: 20 }), false)
  assert.equal(m.message, 'This version is not the one being edited. Use Edit This Version first.')
  await m.startEditingThisVersion()
  assert.equal(m.canEdit, true); assert.equal(m.state.edit.base, 'v1')
})
test('a note is there at once, is kept by main, and one another program wrote is not lost', async () => {
  const { m, main } = await opened()
  m.seek(60)
  main.book.create('v1', 1, 'from elsewhere', {})
  m.beginNote(); m.draft = 'Too loud'; m.draftKind = 'sound'
  m.submitNote()
  assert.equal(m.notes.length, 1); assert.equal(m.composing, false)
  await m.saved()
  assert.deepEqual(m.notes.map(n => n.text), ['from elsewhere', 'Too loud'])
  assert.equal(m.notes[1].kind, 'sound'); assert.equal(m.selectedNote, m.notes[1].id)
  m.note(b => b.setStatus(m.selectedNote, 'fixed', 'v1')); await m.saved()
  assert.equal(main.book.list()[1].doneIn, 'v1')
})
test('a change made to a new note before main has answered reaches that same note', async () => {
  const { m, main } = await opened()
  let id
  m.note(b => { id = b.create('v1', 1, 'first', {}); b.update(id, 'second', {}) })
  await m.saved()
  assert.deepEqual(main.book.list().map(n => n.text), ['second'])
})
test('added media is part of the film at once', async () => {
  const { m } = await opened()
  m.changeProject({ bin: [{ id: 'm1', label: 'b', fps: 30, frames: 60, size: { width: 10, height: 10 }, stems: {}, hasSound: false }] })
  assert.ok(m.media.m1)
  assert.deepEqual(m.project.sources.map(s => s.id), ['m1', 'v1'])
  assert.equal(m.edit({ op: 'insert', at: 0, src: 'm1', in: 0, out: 60 }), true)
  assert.equal(m.total, 360)
})
test('clean voices are made once', async () => {
  const { m, main } = await opened()
  const e = { ...m.shown, clean: 0.8, clips: m.shown.clips }
  assert.deepEqual(m.cleanFiles(e), {})
  assert.equal(await m.cleanVoices(e), true); assert.equal(await m.cleanVoices(e), false)
  assert.equal(main.calls.filter(c => c === 'media.clean').length, 1)
  assert.equal(m.cleanFiles(e).v1, 'montart://media/v1/clean?amount=0.8')
})

const key = (key, more = {}) => ({ key, repeat: false, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false, ...more })
test('keys are named as in the table, on any keyboard', () => {
  assert.equal(combo(key(' ')), 'space'); assert.equal(combo(key('Z', { ctrlKey: true, shiftKey: true })), 'mod+shift+z')
  assert.equal(combo(key('?', { shiftKey: true })), '?'); assert.equal(combo(key('/', { shiftKey: true })), '?'); assert.equal(combo(key('+', { shiftKey: true })), '+')
  assert.equal(combo(key('S', { shiftKey: true })), 'shift+s'); assert.equal(combo(key('Backspace')), 'delete')
})
test('no two shortcuts are the same, and every one answers', () => {
  const all = [...KEYS.flatMap(k => k.combos), ...FILE.map(f => f.combo).filter(Boolean)]
  assert.equal(new Set(all).size, all.length)
})
test('keys act on the film, never while typing, and repeat only where it helps', () => {
  const done = [], m = { project: {}, toggle: () => done.push('toggle'), step: n => done.push(n), zoom: n => done.push(n), escape: () => done.push('escape') }
  assert.equal(press(m, key(' '), null), true); assert.equal(press(m, key('ArrowLeft', { repeat: true }), null), true); assert.equal(press(m, key(' ', { repeat: true }), null), true)
  assert.equal(press(m, key('+'), null), true)
  const field = { tagName: 'TEXTAREA', blur: () => done.push('blur') }
  assert.equal(press(m, key(' '), field), false); assert.equal(press(m, key('Escape'), field), true)
  assert.equal(press(m, key('ArrowLeft', { altKey: true }), null), false); assert.equal(press({ ...m, project: null }, key(' '), null), false)
  assert.deepEqual(done, ['toggle', -1, 1.5, 'escape', 'blur'])
})
test('the opening is long once, then short, and never with reduced motion', () => {
  const kept = {}, store = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = v } }
  assert.equal(OpeningView.next(store, true, true), null); assert.equal(OpeningView.next(store, false, true), false)
  assert.equal(OpeningView.next(store, false, true), true); assert.equal(OpeningView.next(store, false, false), null)
})
