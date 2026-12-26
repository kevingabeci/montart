// ReframeTests.swift, VolumeTests.swift and the checks that need no picture.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { Edit } from '../src/core/edl.js'
import { Builder, Mix } from '../src/ui/mix.js'
import { FilmCheck, modelExtension as check } from '../src/ui/filmCheck.js'
import { Reframe, modelExtension as reframe } from '../src/ui/reframe.js'
import { MODELS, fetchModels } from '../tools/fetch-models.js'
import { folder, near } from './film.js'

const every = (a, b, fn) => { const out = []; for (let f = a; f <= b; f += 6) out.push(fn(f)); return out }
test('a still person stands still and cuts jump', () => {
  const p = Reframe.path(every(0, 59, f => ({ f, x: f < 30 ? 0.2 + f % 4 * 0.01 : 0.8, sure: 1 })), [30], 0, 60, 30)
  assert.equal(p.length, 60); assert.equal(new Set(p.slice(0, 30)).size, 1); near(p[29], 0.2, 0.03); near(p[30], 0.8, 0.001)
})
test('a walk is followed without jumps', () => {
  const p = Reframe.path(every(0, 120, f => ({ f, x: 0.2 + 0.6 * f / 120, sure: 1 })), [], 0, 121, 30)
  assert.ok(p[0] < 0.4 && p[120] > 0.6); assert.ok(Math.max(...p.slice(1).map((x, i) => Math.abs(x - p[i]))) < 0.02)
})
test('a face counts more than a guess, and nothing seen is the middle', () => {
  assert.equal(Reframe.path([{ f: 0, x: 0.9, sure: 0.3 }, { f: 6, x: 0.3, sure: 1 }, { f: 12, x: 0.9, sure: 0.3 }], [], 0, 20, 30)[10], 0.3)
  assert.deepEqual(Reframe.path([], [], 0, 3, 30), [0.5, 0.5, 0.5])
})
test('a long film at one volume needs two knots', () => assert.equal(Builder.thin(Array.from({ length: 11000 }, (_, i) => [i, 0.8])).length, 2))
test('fades and dips stay within tolerance', () => {
  const list = Array.from({ length: 4000 }, (_, i) => { const n = i % 1000; return [i, n < 40 ? 10 ** (-12 * n / 800) : 0.25] }), few = Builder.thin(list)
  assert.ok(few.length < 100)
  let k = 0
  for (const [f, v] of list) { while (few[k + 1][0] < f) k++; const [a, b] = [few[k], few[k + 1]]; near(a[1] + (b[1] - a[1]) * (f - a[0]) / (b[0] - a[0]), v, 0.0031) }
})

test('layers add up to the film and nothing goes over', () => {
  const n = 96000, hit = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.05) * 0.9), sound = { l: hit, r: hit.slice() }
  // Speech with sharp peaks, a loud effect over it that is still sounding when the film ends.
  const m = new Mix(n, [{ at: 0, samples: Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.03) * (i % 9600 < 300 ? 0.9 : 0.12)) }], sound, [{ sound, at: 1, volume: 1 }])
  assert.ok(m.all.l.reduce((a, x) => Math.max(a, Math.abs(x)), 0) <= 0.845)
  for (let i = 0; i < n; i += 7) near(m.layers.reduce((a, [, s]) => a + s.l[i], 0), m.all.l[i], 0.001)
  const fx = m.layers.find(([k]) => k === 'fx')[1].l
  assert.ok(Math.abs(fx[n - 1]) < 0.01, 'it ends softly'); assert.ok(Math.max(...fx.slice(n - 4000)) > 0.1)
})

const film = (...ops) => { let e = Edit.fresh('v1', 30, 300); for (const o of ops) e = e.apply(o).edit; return e }, size = { width: 1920, height: 1080 }
test('text that runs off, text over text and cuts inside words are found', () => {
  const words = { v1: [{ s: 1.8, e: 2.4, t: 'hello' }, { s: 5, e: 5.5, t: 'there' }] }, say = l => l.map(p => p.text)
  assert.deepEqual(say(FilmCheck.words(film(), words, size)), [])
  assert.ok(say(FilmCheck.words(film({ op: 'text', at: 0, text: 'Hello', dur: 60, x: 0, y: 0.5 }), {}, size)).includes('The text "Hello" runs off the picture or touches its edge.'))
  assert.ok(say(FilmCheck.words(film({ op: 'text', at: 0, text: 'One', dur: 60, x: 0.5, y: 0.5 }, { op: 'text', at: 30, text: 'Two', dur: 60, x: 0.5, y: 0.5 }), {}, size)).includes('"One" and "Two" lie over each other.'))
  const cut = FilmCheck.words(film({ op: 'remove', from: 63, to: 155 }), words, size)
  assert.deepEqual(say(cut), ['The cut here chops the end of the word "hello".', 'The cut here starts in the middle of the word "there".'])
  assert.deepEqual([cut[0].from, cut[1].from], [62, 63])
  assert.deepEqual(say(FilmCheck.words(film({ op: 'split', at: 100 }, { op: 'split', at: 102 }), {}, size)), ['This piece lasts only 2 frames, so it flashes by.'])
})
test('loud music, loud effects and silence are found', () => {
  const flat = v => new Float32Array(1000).fill(v), say = (e, peaks) => FilmCheck.sound(e, ['voice', 'music', 'fx'], peaks).map(p => p.text), e = film()
  assert.deepEqual(say(e, { 'v1/voice': flat(0.3), 'v1/music': flat(0.05), 'v1/fx': flat(0) }), [])
  assert.deepEqual(say(e, { 'v1/voice': flat(0.3), 'v1/music': flat(0.25), 'v1/fx': flat(0) }), ['The music is nearly as loud as the voice.'])
  assert.deepEqual(say(e, { 'v1/voice': flat(0.3), 'v1/music': flat(0), 'v1/fx': flat(0.9) }), ['A sound effect covers the voice.'])
  assert.deepEqual(say(e, {}), ['There is no sound at all here.'])
})
test('runs of frames are joined', () => {
  assert.deepEqual(FilmCheck.joined([1, 2, 3, 9, 10], 1), [[1, 3], [9, 10]]); assert.deepEqual(FilmCheck.joined([], 1), []); assert.deepEqual(FilmCheck.joined([0, 15, 30, 90], 18), [[0, 30], [90, 90]])
})
test('the cuts of the film are its own and those inside the videos', async () => {
  const e = film({ op: 'remove', from: 60, to: 90 }), model = { media: { v1: {} }, cuts: { v1: [1, 2.5, 5] } }
  assert.deepEqual(await reframe.shots.call(model, e), [0, 30, 60, 120])
  await assert.rejects(check.checkFilm.call({ project: null }), /open a video first/)
})
test('a model that is not the right file is not kept', async t => {
  const dir = folder(t)
  await assert.rejects(fetchModels(dir, { get: async () => new Response('something else') }), /not the file Montart expects/)
  assert.deepEqual(fs.readdirSync(dir), [])
  await assert.rejects(fetchModels(dir, { check: true }), /missing/)
  for (const m of MODELS) { const f = path.join(import.meta.dirname, '..', 'assets', 'models', m.file); if (fs.existsSync(f)) assert.equal(createHash('sha256').update(fs.readFileSync(f)).digest('hex'), m.sha256) }
})
