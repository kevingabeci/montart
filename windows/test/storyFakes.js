// Stand-ins for the tests of New Video and the Studio: a canvas that only measures, and main's side of the bridge kept in memory.
import { extendModel, Model } from '../src/ui/model.js'
import { modelExtension as mediaExtension } from '../src/ui/mediaBin.js'
import { SoundShelf, modelExtension as agentExtension } from '../src/ui/agentModel.js'
import { filmExtension, libraryOf, studioExtension } from '../src/ui/modelParts.js'
import { extendStory } from '../src/ui/storyView.js'

export const wait = ms => new Promise(done => setTimeout(done, ms))
export async function until(what, most = 4000) { const end = Date.now() + most; while (!what()) { if (Date.now() > end) throw new Error('it never came'); await wait(5) } }

class Canvas {
  constructor(width, height) { this.width = width; this.height = height }
  getContext() {
    const canvas = this, state = { font: '16px x' }
    return new Proxy({}, {
      get: (_, k) => k === 'canvas' ? canvas : k in state ? state[k]
        : k === 'measureText' ? s => ({ width: [...s].length * 0.55 * Number(/([\d.]+)px/.exec(state.font)?.[1] ?? 16) })
          : k === 'getImageData' ? (_x, _y, w, h) => ({ data: canvas.data ??= new Uint8ClampedArray(w * h * 4) })
            : String(k).startsWith('create') ? () => ({ addColorStop() {} }) : () => {},
      set: (_, k, v) => { state[k] = v; return true },
    })
  }
}
globalThis.OffscreenCanvas ??= Canvas

/** Main, in memory: drafts, films, projects and ElevenLabs at no cost. `calls` holds what was asked. */
export function main(over = {}) {
  const stories = new Map(), scripts = new Map(), projects = new Map(), films = [], jobs = new Map(), listeners = {}, sounds = new Set()
  let job = 0, count = 0
  const it = { stories, scripts, projects, films, jobs, sounds, calls: [], speed: 0, bought: 0 }
  const buy = async key => { if (it.speed) await wait(it.speed); if (!sounds.has(key)) { sounds.add(key); it.bought += 1 } return key }
  const handlers = {
    'project.list': () => [...projects.values()],
    'project.drafts': () => ({ stories: [...stories.values()].filter(d => !projects.has(d.id) && d.story.cards.length), scripts: [...scripts.values()].filter(d => !d.home) }),
    'project.story': a => stories.get(a.id) ?? null, 'project.saveStory': a => { stories.set(a.draft.id, a.draft) },
    'project.script': a => scripts.get(a.id) ?? null, 'project.saveScript': a => { scripts.set(a.draft.id, a.draft) },
    'project.scripts': a => [...scripts.values()].filter(d => (d.home ?? null) === (a.home ?? null)),
    'project.filmPath': a => `/Films/${a.id}/v${++count}.${a.ending ?? 'mp4'}`,
    'export.start': a => { jobs.set(++job, { ...a, got: 0, sound: [], done: false }); return { job } },
    'export.frame': a => { jobs.get(a.job).got += 1 }, 'export.audio': a => { jobs.get(a.job).sound.push(a.wav.slice()) },
    'export.finish': a => { jobs.get(a.job).done = true }, 'export.cancel': a => { jobs.delete(a.job) },
    'media.speak': a => ({ samples: tone(a.text.length * 0.06), words: spoken(a.text) }),
    'eleven.state': () => ({ ready: true }), 'eleven.has': a => a.list.map(w => sounds.has(JSON.stringify([a.kind, w.text]))), 'eleven.allows': a => a.sounds <= 40,
    'eleven.voice': async a => ({ file: await buy(JSON.stringify(['voice', a.text])), words: spoken(a.text) }),
    'eleven.music': a => buy(JSON.stringify(['music', a.prompt, a.seconds])), 'eleven.effect': a => buy(JSON.stringify(['fx', a.prompt])),
    'eleven.samples': a => { const [kind, text, s] = JSON.parse(a.file), l = tone(kind === 'voice' ? text.length * 0.06 : kind === 'music' ? s : 0.5); return { l, r: l } },
  }
  Object.assign(handlers, over)
  it.api = {
    invoke: async (name, a) => { it.calls.push([name, a]); if (!handlers[name]) return null; return await handlers[name](name === 'export.frame' ? a : structuredClone(a), it) },
    on: (name, fn) => { (listeners[name] ??= new Set()).add(fn); return () => listeners[name].delete(fn) },
  }
  it.tell = (name, v) => { for (const f of listeners[name] ?? []) f(v) }
  return it
}
const tone = s => Float32Array.from({ length: Math.trunc(s * 48000) }, (_, i) => Math.sin(i * 0.03) * 0.4)
const spoken = text => { let at = 0; return text.split(' ').map(t => { const s = at * 0.06; at += t.length + 1; return { s, e: (at - 1) * 0.06, t } }) }

/** The real Model with the real drafts. Opening a finished film is main's work, so `select` only takes its word for it. */
export function model(m = main()) {
  globalThis.montart = m.api
  extendModel(mediaExtension, agentExtension, studioExtension, filmExtension)
  const said = [], agent = { busy: false, lines: [], did: w => said.push(w), open() {} }
  const it = new Model(m.api, { agent, accounts: { voices: [] }, shelf: new SoundShelf(m.api), library: libraryOf(m.api) })
  extendStory(it)
  it.did = said; it.told = []; it.made = []
  // Opening what was made is modelParts.js's work and main's; here only what they are handed is kept.
  it.openFilm = async (id, name, path, words, here) => { m.projects.set(id, { id, name }); it.made.push({ id, name, path, words, here: here() }); if (here()) it.showStory = false; return here() }
  it.openMade = async (d, path) => { it.made.push({ id: d.id, name: d.name, path }) }
  it.say = e => it.told.push(String(e?.message ?? e))
  return it
}
