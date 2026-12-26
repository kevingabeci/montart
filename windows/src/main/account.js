// Who Montazhier works through, what ElevenLabs is signed in as, and whether other agents may connect.
// `parts` puts the helper, the accounts, the sounds and the remembered taste together, once for the app.
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Agent, Clips, WindowTools } from './agent.js'
import { StyleBook, readJSON, writeWhole } from './agentTools.js'
import { endProgram } from './assistant.js'
import { ChatGPT } from './chatgpt.js'
import { SoundShelf, Tool } from './eleven.js'

/// "growing_business" becomes "Growing_Business", as the Mac app shows it.
const capital = s => s.toLowerCase().replace(/(^|[^a-z0-9'])([a-z])/g, (_, a, b) => a + b.toUpperCase())
const upper = s => s.slice(0, 1).toUpperCase() + s.slice(1)

export class Accounts extends EventEmitter {
  assistants
  eleven = { kind: 'looking' }
  left = null
  voices = []
  signing = false      // while a browser is open for ElevenLabs
  trouble = null
  welcomed = false
  /// Whether other agents on this PC may connect.
  outside = false
  door = async () => {}
  changed = () => {}
  #root; #chosen; #process = null; #round = 0; #attempt = 0; #letting = Promise.resolve()

  constructor(root, { assistants, ...o } = {}) {
    super()
    this.#root = root
    this.assistants = assistants ?? [new ChatGPT(root, o)]
    const j = readJSON(path.join(root, 'accounts.json'))
    this.#chosen = typeof j?.assistant === 'string' ? j.assistant : ''
    this.welcomed = j?.welcomed === true
    this.outside = j?.outside === true
    for (const a of this.assistants) {
      a.on('change', () => this.emit('change'))
      a.changed = () => { if (a === this.now) this.changed() }
    }
  }
  get now() { return this.assistants.find(a => a.id === this.#chosen) ?? this.assistants[0] }
  get busy() { return this.signing || this.assistants.some(a => a.signing) }
  set(fields) { Object.assign(this, fields); this.emit('change') }
  state() {
    return {
      now: this.now.id, eleven: this.eleven, left: this.left, voices: this.voices, signing: this.signing, trouble: this.trouble, welcomed: this.welcomed, outside: this.outside,
      assistants: this.assistants.map(a => ({ id: a.id, name: a.name, missing: a.missing, usage: a.usage, status: a.status, detail: a.detail, signing: a.signing, trouble: a.trouble, greeting: a.greeting === true, actions: a.actions.map(x => ({ id: x.id, solid: x.solid })) })),
    }
  }
  choose(id) {
    if (this.now.id === id || !this.assistants.some(a => a.id === id)) return
    this.#chosen = id
    this.#save(); this.changed(); this.emit('change')
  }
  #save() { try { writeWhole(path.join(this.#root, 'accounts.json'), JSON.stringify({ schema: 1, assistant: this.now.id, welcomed: this.welcomed, outside: this.outside }, null, 2) + '\n') } catch { /* asked again next time */ } }
  seen() { this.welcomed = true; this.#save(); this.emit('change') }
  letIn(on) {
    return this.#letting = this.#letting.then(async () => {
      try { await this.door(on); this.outside = on; this.trouble = null; this.#save() } catch (e) { this.trouble = upper(e.message) }
      this.emit('change')
    })
  }
  /// Called once by the app itself, never by tests or tools, so that only one Montart answers.
  async start() { if (this.outside) { try { await this.door(true) } catch (e) { this.set({ outside: false, trouble: upper(e.message) }) } } }
  static command(agent) { return command(agent) }

  async refresh() {
    const round = ++this.#round
    await Promise.all([this.#lookEleven(round), ...this.assistants.map(a => a.refresh())])
  }
  async #lookEleven(round) {
    const tool = SoundShelf.find()
    if (!tool) { this.set({ eleven: { kind: 'missing' } }); return }
    const ask = (args, seconds = 20) => Tool.run(tool, args, { env: SoundShelf.quiet, seconds }).catch(() => null)
    const parse = r => { try { return JSON.parse(r.out.toString('utf8')) } catch { return null } }
    const r = await ask(['user', 'subscription', 'get', '--format', 'json'])
    if (round !== this.#round) return
    const j = r?.code === 0 ? parse(r) : null
    if (typeof j?.tier !== 'string') {
      // Offline or busy is not signed out.
      const said = r ? r.err + r.out.subarray(0, 2000).toString('utf8') : ''
      this.set({ eleven: { kind: said.includes('401') || said.includes('authError') ? 'out' : 'unsure' }, left: null })
      return
    }
    this.set({ eleven: { kind: 'on', text: capital(j.tier) }, left: Number.isFinite(j.character_limit) ? Math.max(0, Math.round(j.character_limit - (Number.isFinite(j.character_count) ? j.character_count : 0))) : null })
    if (this.voices.length) return
    const v = parse(await ask(['voices', 'search', '--page-size', '100', '--format', 'json']) ?? { out: Buffer.alloc(0) })
    if (!v || round !== this.#round) return
    const all = (Array.isArray(v.voices) ? v.voices : []).filter(x => typeof x?.voice_id === 'string' && /^[A-Za-z0-9]{10,40}$/.test(x.voice_id) && typeof x.name === 'string')
      .map(x => ({ id: x.voice_id, name: [...x.name].slice(0, 60).join(''), own: x.is_owner === true || x.category === 'cloned' }))
    this.set({ voices: [...all.filter(x => x.own), ...all.filter(x => !x.own).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)] })
  }

  async signInEleven() {
    const tool = SoundShelf.find()
    if (!tool || this.busy) return
    const mine = ++this.#attempt
    this.set({ voices: [], signing: true, trouble: null })
    const r = await Tool.run(tool, ['auth', 'login'], { env: SoundShelf.quiet, seconds: 300, started: p => { this.#process = p } }).catch(() => null)
    if (mine !== this.#attempt) return
    const stopped = !this.signing
    this.#process = null
    this.set({ signing: false, ...(r?.code !== 0 && !stopped ? { trouble: 'The sign-in did not finish. Try again.' } : {}) })
    await this.refresh()
  }
  cancel() {
    for (const a of this.assistants) a.cancel()
    if (this.signing) { this.set({ signing: false }); endProgram(this.#process) }
  }
}

/// The line a person pastes in Terminal once. The name in double quotes works in PowerShell and in the old command window.
export function command(agent) {
  if (agent !== 'claude' && agent !== 'codex') throw new Error('unknown agent')
  const beside = path.join(path.dirname(process.execPath), 'montart-mcp.cmd'), source = fileURLToPath(new URL('../../montart-mcp.cmd', import.meta.url))
  const file = existsSync(beside) ? beside : process.resourcesPath && existsSync(path.join(process.resourcesPath, 'montart-mcp.cmd')) ? path.join(process.resourcesPath, 'montart-mcp.cmd') : source
  return `${agent} mcp add montart -- "${file}"`
}

/// Everything the helper needs, wired together.
export function assemble(root, { send = () => {}, open, seal, fetch, assistants, clips = path.join(root, 'Clips') } = {}) {
  const window = new WindowTools(send), style = new StyleBook(path.join(root, 'style.json')), shelf = new SoundShelf(path.join(root, 'Sounds'))
  const accounts = new Accounts(root, { open, seal, fetch, assistants })
  const agent = new Agent(root, { accounts, style, shelf, call: window.call, tell: s => send('agent.changed', s) })
  accounts.changed = () => agent.newAccount()
  accounts.door = on => agent.openDoor(on)
  accounts.on('change', () => send('account.changed', accounts.state()))
  style.changed = rules => send('agent.rules', rules)
  shelf.changed = () => send('eleven.changed', shelf.state())
  return { root, clips: new Clips(clips), window, style, shelf, accounts, agent, shut() { accounts.cancel(); agent.shut() } }
}

let made = null
/// The one set of parts of the running app, made at the first call. Needs the app to be ready, for safeStorage.
export function parts({ send, app }) {
  if (made) return made
  const { shell, safeStorage } = createRequire(import.meta.url)('electron')
  const safe = () => { if (!safeStorage.isEncryptionAvailable()) throw new Error('no safe place') }
  made = assemble(app.getPath('userData'), {
    send, clips: path.join(app.getPath('videos'), 'Montart'),
    open: async u => { if (!u.startsWith('https://auth.openai.com/')) throw new Error('not OpenAI'); await shell.openExternal(u) },
    seal: { shut: t => { safe(); return safeStorage.encryptString(t) }, open: b => { safe(); return safeStorage.decryptString(b) } },
  })
  app.on('will-quit', () => made.shut())
  return made
}

export function register({ handle, send, app }) {
  const on = (name, fn) => handle(name, args => fn(parts({ send, app }).accounts, args ?? {}))
  on('account.state', a => a.state())
  on('account.refresh', a => a.refresh())
  on('account.choose', (a, x) => a.choose(typeof x === 'string' ? x : x.id))
  // These go on by themselves: a browser may be open for minutes, and the window hears each step.
  on('account.act', (a, x) => { a.assistants.find(s => s.id === x.assistant)?.actions.find(y => y.id === x.action)?.run()?.catch?.(() => {}) })
  on('account.signInEleven', a => { a.signInEleven().catch(() => {}) })
  on('account.cancel', a => a.cancel())
  on('account.seen', a => a.seen())
  on('account.letIn', (a, x) => a.letIn(x === true || x.on === true))
  on('account.greeted', a => { for (const s of a.assistants) if (s.greeting) s.set({ greeting: false }) })
  on('account.clear', a => { for (const s of a.assistants) s.trouble = null; a.set({ trouble: null }) })
  on('account.usage', async a => { if (a.now.usage) await createRequire(import.meta.url)('electron').shell.openExternal(a.now.usage) })
  app.whenReady?.().then(() => { const { accounts } = parts({ send, app }); return accounts.start().then(() => accounts.refresh()) }).catch(e => console.error('accounts:', e.message))
}
