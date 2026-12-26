import test from 'node:test'
import assert from 'node:assert/strict'
import { main, model, until, wait } from './storyFakes.js'
import { Story } from '../src/core/story.js'
import { StoryClock } from '../src/ui/storyClock.js'
import { StoryRender, Spoken } from '../src/ui/storyRender.js'
import { StoryDraft, cost } from '../src/ui/storyView.js'

const two = { title: 'Hearts', cards: [{ hold: 1, back: ['#204060'], items: [{ kind: 'text', text: '{n} Hearts', count: 3, size: 0.12, move: 'pop' }] },
  { say: 'An octopus has three hearts.', join: 'push', back: ['#d08040', '#a04020'], items: [{ kind: 'circle', w: 0.2, color: '#ffffff', move: 'grow' }, { kind: 'line', points: [[0.1, 0.9], [0.9, 0.9]], move: 'grow' }] }] }
const dot = [{ kind: 'circle', w: 0.2 }]
const said = a => a.parts.map(p => p.text ?? '').join('')

test('cards become a film, and changed and made again its next version', async () => {
  const k = main(), m = model(k)
  m.newStory()
  assert.equal((await m.runTool('write_cards', two)).failed, false)
  assert.deepEqual((await m.library.drafts()).map(d => d.story.title), ['Hearts'], 'cards are kept before a film exists')
  const far = await m.runTool('write_cards', { only_these: true, cards: [{ id: 'a1', hold: 1, items: [{ kind: 'text', text: 'Much too far over', x: 0.98 }] }] })
  assert.match(said(far), /runs off/)
  assert.equal(m.draftStory.story.cards.length, 2)
  await m.runTool('write_cards', two)
  await m.makeFilm()
  assert.equal(m.showStory, false); assert.equal(m.storyProgress, null)
  const film = [...k.jobs.values()][0]
  assert.equal(film.done, true); assert.equal(film.got, film.frames, 'every frame that was promised'); assert.ok(film.frames > 60)
  assert.equal(film.width, 1920); assert.equal(film.height, 1080); assert.equal(film.plain, true)
  assert.equal(film.sound.reduce((n, s) => n + s.length, 0), film.frames * 1600 * 2, 'the sound is as long as the picture')
  // The voice spoke, and each word has its time.
  const words = m.made[0].words
  assert.equal(words.map(w => w.t).join(' '), 'An octopus has three hearts.')
  assert.ok(words[0].s > 1); assert.deepEqual(words.map(w => w.s), words.map(w => w.s).sort((a, b) => a - b))
  assert.deepEqual(await m.library.drafts(), [])
  m.showStory = true
  m.changeStory(s => { s.cards[0].hold = 2 })
  await m.makeFilm()
  assert.equal(m.made.length, 2); assert.equal(m.made[1].id, m.made[0].id); assert.notEqual(m.made[1].path, m.made[0].path)
})

test('a film keeps voice, music and effects apart and pays once', async () => {
  const k = main(), m = model(k)
  m.newStory()
  const r = await m.runTool('write_cards', { title: 'Hearts', music: 'soft piano', cards: [{ say: 'An octopus has three hearts.', items: dot, sounds: [{ text: 'pop', at: 0.5, seconds: 0.5 }] }, { hold: 3, items: dot, sounds: [{ text: 'pop', at: 1, seconds: 0.5 }] }] })
  assert.equal(r.failed, false)
  await m.makeFilm()
  const [film, ...layers] = [...k.jobs.values()]
  assert.deepEqual(layers.map(l => l.path), ['voice', 'music', 'fx'].map(n => film.path.replace('.mp4', `/${n}.m4a`)))
  assert.ok(layers.every(l => l.kind === 'Sound Only' && l.done))
  assert.equal(k.bought, 3, 'a voice, the music, and one pop used twice')
  // The voice in its own file begins when it does in the film.
  const starts = l => { const all = l.sound.flatMap(s => [...s]); return all.findIndex(x => Math.abs(x) > 0.02) / 2 / 48000 }
  assert.ok(Math.abs(starts(layers[0]) - 0.15) < 0.05); assert.ok(Math.abs(starts(layers[2]) - 0.5) < 0.05)
  m.changeStory(s => { s.cards[1].hold = 3 })
  await m.makeFilm()
  assert.equal(k.bought, 3)
})

test('Stop keeps what is paid for and makes no film', async () => {
  const k = main(), m = model(k)
  k.speed = 60
  m.newStory()
  m.changeStory(s => { s.cards = Story.cards([{ say: 'One two three.', items: dot }]) })
  const t = m.makeFilm()
  await wait(20)
  m.filmTask.abort()
  await assert.rejects(t, { name: 'AbortError' })
  assert.equal(m.storyProgress, null); assert.equal(m.made.length, 0)
  await wait(100)
  assert.equal(k.sounds.size, 1, 'the voice that was paid for is kept')
  // Stopped while it is being drawn, nothing is left either.
  m.changeStory(s => { s.cards[0].hold = 30 })
  const again = m.makeFilm()
  again.catch(() => {})
  await until(() => (m.storyProgress ?? 0) >= 0.42)
  m.filmTask.abort()
  await assert.rejects(again, { name: 'AbortError' })
  assert.equal(m.made.length, 0); assert.equal(k.jobs.size, 0, 'the half written file is thrown away'); assert.equal(k.bought, 1)
})

test('an agent cannot spend without end, the person may', async () => {
  const k = main(), m = model(k)
  m.newStory()
  m.changeStory(s => { s.cards = Array.from({ length: 50 }, (_, i) => ({ ...Story.cards([{ say: 'x', items: dot }])[0], id: `a${i}`, say: `Line ${i}.`, hold: 0.5 })) })
  await assert.rejects(m.makeFilm(true), /press Make the Film/)
  assert.equal(k.bought, 0, 'refused before anything is bought')
  assert.equal(k.calls.some(([n]) => n === 'eleven.voice'), false)
  m.changeStory(s => { s.cards = s.cards.slice(0, 2) })
  await m.makeFilm(true)
  assert.ok(k.calls.filter(([n]) => n === 'eleven.voice').every(([, a]) => a.person === false))
  k.calls.length = 0
  m.changeStory(s => { s.cards[0].say = 'New words.' })
  await m.makeFilm()
  assert.ok(k.calls.filter(([n]) => n === 'eleven.voice').every(([, a]) => a.person === true))
})

test('without ElevenLabs it says so before anything is made, and the voice of the PC needs none', async () => {
  const k = main({ 'eleven.state': () => ({ ready: false }) }), m = model(k)
  m.newStory()
  m.changeStory(s => { s.cards = Story.cards([{ say: 'One two.', items: dot }]) })
  await assert.rejects(m.makeFilm(), /ElevenLabs is not set up on this PC/)
  m.changeStory(s => { s.speaker = 'mac' })
  await m.makeFilm()
  assert.equal(m.made.length, 1); assert.deepEqual(m.made[0].words.map(w => w.t), ['One', 'two.'])
})

test('undo and selection on the cards', () => {
  const m = model()
  m.newStory()
  m.changeStory(s => { s.cards = Story.cards(['A.', 'B.', 'C.'].map(say => ({ say, items: dot }))) })
  const ids = m.draftStory.story.cards.map(c => c.id)
  m.showCard(ids[1]); m.removeCard(ids[1])
  assert.equal(m.storyCard, ids[2])
  m.undoStory(-1)
  assert.deepEqual(m.draftStory.story.cards.map(c => c.id), ids)
  for (const t of ['H', 'He', 'Hey']) m.attemptStory(s => { s.cards[0].say = t }, 'say')
  m.undoStory(-1)
  assert.equal(m.draftStory.story.cards[0].say, 'A.', 'typing is one step')
  m.undoStory(1)
  assert.equal(m.draftStory.story.cards[0].say, 'Hey')
  m.newStory()
  assert.equal(m.storyCard, null); assert.deepEqual(m.storyPast, []); assert.equal(m.storyClock.time, 0)
})

test('how long a card is thought to last', () => {
  const c = Story.cards([{ items: dot }])[0]
  c.say = Array(30).fill('word').join(' '); c.hold = 2
  assert.ok(StoryRender.guess(c) > 12); assert.equal(StoryRender.guess(c, false), 2)
  // Spoken words set the length; without any it is the hold, never under half a second.
  const lay = (hold, seconds) => StoryRender.lay([{ ...c, say: '', hold }], [new Spoken(new Float32Array(seconds * 48000), [])]).total
  assert.equal(lay(2, 0), 60); assert.equal(lay(0.1, 0), 15); assert.equal(lay(1, 2), Math.ceil(2.45 * 30))
})

test('a draft comes back from main as it went, and its cost is told', async () => {
  const s = new Story(two), d = new StoryDraft(undefined, s, [{ name: 'p1', path: 'C:\\a.png' }]), back = new StoryDraft(structuredClone(d.json))
  assert.deepEqual(back.json, d.json); assert.ok(back.story instanceof Story)
  const m = model()
  assert.equal(await cost(s, m.shelf), `The voice takes ${'An octopus has three hearts.'.length} ElevenLabs credits.`)
  s.speaker = 'mac'; s.music = 'piano'
  assert.equal(await cost(s, m.shelf), 'The voice costs nothing. New music and effects take some too.')
})

test('a tool of the cards says what is wrong, and leaves other tools alone', async () => {
  const m = model()
  await assert.rejects(m.storyTool('make_film'), /no story is open/)
  assert.equal(await m.storyTool('edit'), null)
  m.newStory()
  await assert.rejects(m.storyTool('see_cards', { cards: ['zz'] }), /there is no card zz/)
  await assert.rejects(m.storyTool('write_cards', { cards: [] }), /at least one card/)
  assert.match(said(await m.runTool('write_cards', { cards: [{ items: [{ kind: 'picture', file: 'p9', w: 0.5, h: 0.5 }] }] })), /there is no picture called p9/)
})

test('the clock runs to the end and stops there', async () => {
  globalThis.requestAnimationFrame ??= f => setTimeout(() => f(performance.now()), 5)
  globalThis.cancelAnimationFrame ??= clearTimeout
  const c = new StoryClock()
  c.play(0.1)
  assert.equal(c.playing, true)
  await until(() => !c.playing)
  assert.ok(c.time >= 0 && c.time <= 0.1)
})
