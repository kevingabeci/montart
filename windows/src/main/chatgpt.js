// ChatGPT as Montazhier. The person signs Montart in to their own ChatGPT plan through OpenAI's flow for open
// source apps (developers.openai.com/siwc/token-sharing-open-source), and Codex on this PC does the work with it.
// Codex gets a home of its own here, so the person's Codex settings, tools and sign-in are neither used nor changed.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { EditError } from '../core/edl.js'
import { Assistant, LineProgram, findProgram, mergeEnv } from './assistant.js'

export class ChatGPT extends Assistant {
  #job = null
  constructor(root, { open = async () => {}, seal, fetch } = {}) {
    super(root)
    this.open = open
    this.login = new ChatGPTLogin(path.join(root, 'ChatGPT'), { seal, fetch })
    /// Shown once after the first sign-in, as OpenAI asks.
    this.greeting = false
    /// Tests put their own here.
    this.launch = null
  }
  get id() { return 'chatgpt' }
  get name() { return 'ChatGPT' }
  get missing() { return 'Install Codex from OpenAI, then open Montart again.' }
  get usage() { return 'https://chatgpt.com/settings/usage' }
  get account() { return this.login.turn }

  static find() {
    return findProgram('codex', { native: d => {
      const [cpu, target] = process.arch === 'arm64' ? ['arm64', 'aarch64-pc-windows-msvc'] : ['x64', 'x86_64-pc-windows-msvc']
      const pack = path.join(d, 'node_modules', '@openai', 'codex')
      return [path.join(pack, 'node_modules', '@openai', `codex-win32-${cpu}`), path.join(d, 'node_modules', '@openai', `codex-win32-${cpu}`), pack]
        .flatMap(p => ['bin', 'codex'].map(b => path.join(p, 'vendor', target, b, 'codex.exe')))
    } })
  }
  async refresh() {
    if (!ChatGPT.find()) { this.set({ status: { kind: 'missing' } }); return }
    const on = this.login.signedIn
    this.set({ status: on ? { kind: 'on', text: this.login.email } : { kind: 'out' }, detail: on ? 'Using ChatGPT plan' : '' })
  }
  get actions() {
    if (this.status.kind === 'on') return [{ id: 'Sign Out', solid: false, run: () => this.#signOut() }]
    if (this.status.kind === 'out') return [{ id: 'Continue with ChatGPT', solid: true, run: () => this.#signIn() }]
    return []
  }
  async #signIn() {
    if (this.signing) return
    this.set({ signing: true, trouble: null })
    const first = this.login.client == null, job = this.#job = new AbortController()
    try {
      await this.login.signIn(this.open, job.signal)
      this.set({ greeting: first })
      this.changed()
    } catch (e) { if (!job.signal.aborted) this.set({ trouble: e.message }) }
    this.#job = null
    this.set({ signing: false })
    await this.refresh()
  }
  async #signOut() {
    this.set({ trouble: null })
    if (!await this.login.signOut()) this.set({ trouble: "Montart forgot the sign-in, but could not tell OpenAI. To be sure, disconnect Montart in ChatGPT's settings." })
    this.changed()
    await this.refresh()
  }
  cancel() { this.#job?.abort() }

  talk() {
    if (this.launch) return new CodexTalk(this.launch)
    const codex = ChatGPT.find()
    if (!codex) throw new EditError('Codex is not on this PC. Install it, then ask again')
    if (!this.login.signedIn) throw new EditError('Connect ChatGPT under Accounts, then ask again')
    const login = this.login, home = path.join(this.root, 'ChatGPT', 'Codex')
    return new CodexTalk(async () => {
      const token = await login.token(), model = await login.model(token)
      mkdirSync(home, { recursive: true, mode: 0o700 })
      const plan = 'model_providers.openai_chatgpt_plan'
      return { path: codex.path, args: codex.args, model, key: token, env: { ...codex.env, CODEX_HOME: home, ACCESS_TOKEN: token },
        settings: ['model_provider="openai_chatgpt_plan"', `${plan}.name="ChatGPT plan"`, `${plan}.base_url="${ChatGPTLogin.api}"`, `${plan}.env_key="ACCESS_TOKEN"`,
          `${plan}.wire_api="responses"`, `${plan}.requires_openai_auth=false`, `${plan}.supports_websockets=false`] }
    })
  }
}

export class SignedOut extends Error { constructor() { super('signed out') } }

const code = d => Buffer.from(d).toString('base64url')
const random = () => randomBytes(32).toString('base64url')
const form = pairs => pairs.map(([k, v]) => k + '=' + encodeURIComponent(v).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('&')
const now = () => Date.now() / 1000

/// The sign-in itself: one browser visit, then tokens kept in a file that only this person's Windows account can open.
export class ChatGPTLogin {
  static api = 'https://api.openai.com/v1'
  static home = 'https://auth.openai.com'
  static scope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
  static SignedOut = SignedOut
  static code = code
  #folder; #kept; #renewing = null; #seal
  /// `seal` is { shut(text) -> Buffer, open(Buffer) -> text }: Electron's safeStorage in the app.
  /// `fetch(url, { method, headers, body }) -> { text, status }`: tests answer for OpenAI here.
  constructor(folder, { seal = null, fetch: get = null } = {}) {
    this.#folder = folder
    this.#seal = seal
    this.fetch = get ?? (async (url, o) => { const a = await fetch(url, { ...o, redirect: 'error', signal: AbortSignal.timeout(30_000) }); return { text: await a.text(), status: a.status } })
    this.#kept = {}
    try {
      const file = path.join(folder, 'login.json')
      if (statSync(file).size < 1 << 20) {
        let j = JSON.parse(readFileSync(file, 'utf8'))
        if (typeof j?.sealed === 'string') j = seal ? JSON.parse(seal.open(Buffer.from(j.sealed, 'base64'))) : {}
        if (j && typeof j === 'object' && !Array.isArray(j)) this.#kept = j
      }
    } catch { /* not signed in yet, or sealed by another account */ }
  }
  #value(k) { const v = this.#kept[k]; return typeof v === 'string' ? v : null }
  get client() { return this.#value('client_id') }
  get email() { return this.#value('email') ?? 'Connected' }
  get signedIn() { return this.#value('refresh_token') !== null }
  get turn() { return Number.isInteger(this.#kept.turn) ? this.#kept.turn : 0 }

  #keep(change) {
    const next = { ...this.#kept }
    change(next)
    this.#kept = next
    const to = path.join(this.#folder, 'login.json'), fresh = path.join(this.#folder, 'login.new')
    try {
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 })
      rmSync(fresh, { force: true })
      const text = JSON.stringify(next, null, 2) + '\n'
      // Made with its permissions, never open to others even for a moment.
      writeFileSync(fresh, this.#seal ? JSON.stringify({ sealed: this.#seal.shut(text).toString('base64') }) + '\n' : text, { mode: 0o600, flag: 'wx' })
      renameSync(fresh, to)
    } catch { throw new EditError('the sign-in could not be saved') }
  }
  #forget() { this.#keep(k => { for (const x of ['access_token', 'refresh_token', 'expires']) k[x] = null }) }

  async #post(url, pairs) {
    const { text, status } = await this.fetch(url, { method: 'POST', body: form(pairs), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })
    let j = null
    try { j = JSON.parse(text) } catch { /* no answer to read */ }
    return [j, status]
  }

  async signIn(open, signal) {
    const { home, api, scope } = ChatGPTLogin
    if (!this.#value('host')) this.#keep(k => { k.host = 'urn:uuid:' + randomUUID() })
    const door = await Callback.open(), verifier = random(), state = random(), nonce = random(), back = `http://127.0.0.1:${door.port}/auth/callback`
    try {
      const known = this.client
      const q = [['client_id', known ?? 'dynamic_agent_client'], ['ext_agent_host_id', this.#value('host')], ['response_type', 'code'], ['redirect_uri', back], ['scope', scope], ['resource', api],
        ['state', state], ['nonce', nonce], ['code_challenge_method', 'S256'], ['code_challenge', code(createHash('sha256').update(verifier).digest())]]
      if (known == null) q.push(['agent_name_hint', 'Montart'])
      const waiting = door.wait(state, { signal })
      waiting.catch(() => {})
      await open(home + '/api/accounts/authorize?' + form(q))
      const got = await waiting
      if (got.error === 'access_denied') throw new EditError('The sign-in was not allowed in the browser.')
      if (got.code == null) throw new EditError('The sign-in did not finish. Try again.')
      const id = got.client_id ?? known
      if (!id || (known != null && id !== known)) throw new EditError('The sign-in came back for another app. Try again.')
      const [j, status] = await this.#post(home + '/api/accounts/oauth/token', [['grant_type', 'authorization_code'], ['client_id', id], ['code', got.code], ['code_verifier', verifier], ['redirect_uri', back], ['resource', api]])
      signal?.throwIfAborted()
      if (status !== 200 || typeof j?.access_token !== 'string' || typeof j.refresh_token !== 'string') throw new EditError('OpenAI did not accept the sign-in. Try again.')
      // The ID token came straight from OpenAI over TLS, which stands in for checking its signature (OpenID Connect Core 3.1.3.7).
      const who = ChatGPTLogin.claims(typeof j.id_token === 'string' ? j.id_token : '')
      if (!who || who.nonce !== nonce || typeof who.iss !== 'string' || !who.iss.startsWith(home) || !(who.aud === id || (Array.isArray(who.aud) && who.aud.includes(id)))
        || !(typeof who.exp === 'number' && who.exp > now())) throw new EditError('The sign-in could not be checked. Try again.')
      if (typeof j.scope === 'string' && !j.scope.includes('chatgpt.tokens.use.direct')) throw new EditError('This ChatGPT account does not let apps use its plan.')
      this.#keep(k => { k.client_id = id; k.email = typeof who.email === 'string' ? who.email : 'Connected'; k.turn = this.turn + 1; ChatGPTLogin.#put(j, j.access_token, j.refresh_token, k) })
    } finally { door.close() }
  }
  static #put(j, access, refresh, to) {
    to.access_token = access; to.refresh_token = refresh
    to.expires = now() + (typeof j.expires_in === 'number' ? j.expires_in : 3600)
  }
  static claims(token) {
    const p = token.split('.')
    if (p.length !== 3) return null
    try { const j = JSON.parse(Buffer.from(p[1], 'base64url').toString('utf8')); return j && typeof j === 'object' ? j : null } catch { return null }
  }

  /// A token good for at least ten more minutes. Renewed by one request at a time, because each renewal ends the one before.
  async token() {
    const a = this.#value('access_token')
    if (a && (typeof this.#kept.expires === 'number' ? this.#kept.expires : 0) - now() > 600) return a
    if (this.#renewing) return this.#renewing
    const r = this.#value('refresh_token'), c = this.client
    if (!r || !c) throw new SignedOut()
    const t = this.#renewing = this.#renew(r, c).finally(() => { this.#renewing = null })
    return t
  }
  async #renew(r, c) {
    const [j, status] = await this.#post(ChatGPTLogin.home + '/api/accounts/oauth/token', [['grant_type', 'refresh_token'], ['client_id', c], ['refresh_token', r], ['resource', ChatGPTLogin.api]])
    if (status === 200 && typeof j?.access_token === 'string') {
      // Kept only if nobody signed in again meanwhile.
      if (this.#value('refresh_token') !== r) throw new SignedOut()
      this.#keep(k => ChatGPTLogin.#put(j, j.access_token, typeof j.refresh_token === 'string' ? j.refresh_token : r, k))
      return j.access_token
    }
    const why = typeof j?.error === 'string' ? j.error : j?.error?.code ?? ''
    if (['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'].includes(why)) {
      if (this.#value('refresh_token') === r) this.#forget()
      throw new SignedOut()
    }
    throw new EditError('OpenAI could not be reached to renew the sign-in. Try again in a minute')
  }

  /// The first model this plan offers.
  async model(token) {
    const { text, status } = await this.fetch(ChatGPTLogin.api + '/models', { headers: { Authorization: 'Bearer ' + token } })
    if (status === 401) throw new SignedOut()
    let j = null
    try { j = JSON.parse(text) } catch { /* said below */ }
    const all = Array.isArray(j?.models) ? j.models : Array.isArray(j?.data) ? j.data : []
    const m = all.find(x => x?.visibility === 'list'), s = [m?.slug, m?.id].find(x => typeof x === 'string')
    if (status !== 200 || !s) throw new EditError('ChatGPT did not say which models this plan has. Try again in a minute')
    return s
  }

  /// True when OpenAI confirmed it. The tokens are forgotten here either way.
  async signOut() {
    // A renewal under way finishes first, so that what it brings is ended too and cannot come back afterwards.
    while (this.#renewing) await this.#renewing.catch(() => {})
    const r = this.#value('refresh_token'), c = this.client
    if (!r || !c) return true
    try { this.#forget() } catch { /* the tokens are gone from memory */ }
    try {
      const { text } = await this.fetch(ChatGPTLogin.home + '/.well-known/openid-configuration', {})
      const at = JSON.parse(text).revocation_endpoint
      if (typeof at !== 'string' || !at.startsWith(ChatGPTLogin.home + '/')) return false
      const [, status] = await this.#post(at, [['token', r], ['token_type_hint', 'refresh_token'], ['client_id', c]])
      return status === 200
    } catch { return false }
  }
}

/// Waits on this PC only for the browser to come back from the sign-in.
export class Callback {
  #server; #take = () => false
  static async open() {
    const c = new Callback()
    c.#server = createServer({ requestTimeout: 2000, headersTimeout: 2000, maxHeaderSize: 65536 }, (req, res) => {
      const q = Callback.#read(req), found = q && c.#take(q)
      const text = !found ? 'Nothing here.' : q.code != null ? 'Montart is connected. You can close this page.' : 'Montart was not connected. You can close this page.'
      res.writeHead(found ? 200 : 404, { 'Content-Type': 'text/html', 'Referrer-Policy': 'no-referrer', Connection: 'close' })
      res.end(`<!doctype html><meta charset=utf-8><title>Montart</title><body style="font:17px 'Segoe UI',system-ui;background:#111;color:#eee;display:grid;place-items:center;height:90vh">${text}`)
      req.resume()
    })
    try { await new Promise((ok, no) => c.#server.once('error', no).listen({ host: '127.0.0.1', port: 0, exclusive: true }, ok)) }
    catch { throw new EditError('Montart could not wait for the browser. Try again.') }
    c.port = c.#server.address().port
    return c
  }
  close() { this.#server.close(); setTimeout(() => this.#server.closeAllConnections(), 1000).unref() }
  /// Only an answer with the right state counts; anything else that knocks is ignored.
  wait(state, { seconds = 300, signal } = {}) {
    return new Promise((ok, no) => {
      const done = () => { clearTimeout(late); signal?.removeEventListener('abort', stop); this.#take = () => false }
      const stop = () => { done(); no(signal.reason) }
      const late = setTimeout(() => { done(); no(new EditError('The sign-in took too long. Try again.')) }, seconds * 1000)
      this.#take = q => { if (q.state !== state) return false; done(); ok(q); return true }
      if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop)
    })
  }
  static #read(req) {
    if (req.method !== 'GET') return null
    let u
    try { u = new URL('http://127.0.0.1' + req.url) } catch { return null }
    if (u.pathname !== '/auth/callback') return null
    const q = Object.create(null)
    for (const [k, v] of u.searchParams) q[k] ??= v
    return q
  }
}

/// One talk with `codex app-server`, over its own JSON messages.
export class CodexTalk {
  /// What is switched off, so that the only thing it can do is use Montart's tools.
  static quiet = [...['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks', 'multi_agent', 'goals', 'image_generation', 'view_image', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use', 'memories', 'tool_suggest', 'sleep_tool']
    .map(f => `features.${f}=false`), 'agents.enabled=false', 'web_search="disabled"', 'project_doc_max_bytes=0', 'skills.bundled.enabled=false']
  #launch; #program = null; #setup = null; #heard = () => {}; #key = ''; #thread = null; #waiting = new Map(); #last = 0; #over = false
  /// `launch() -> { path, args, model, key, env, settings }`
  constructor(launch) { this.#launch = launch }
  get running() { return !this.#over }
  /// `setup` is { brief, session, bridge: { path, args, env }, socket, home }
  start(setup, heard) { this.#setup = setup; this.#heard = heard; this.#thread = setup.session ?? null }

  async say(text) {
    try {
      const l = await this.#launch()
      if (this.#over) return
      // A renewed sign-in reaches Codex only by starting it again; the talk itself goes on.
      if (this.#program?.running && l.key === this.#key) { this.#ask(text); return }
      this.#begin(l)
      this.#call('initialize', { clientInfo: { name: 'Montart', title: 'Montart', version: '1.0' } }, (_, wrong) => {
        if (wrong) { this.#fail(wrong); return }
        try { this.#program?.write({ method: 'initialized' }) } catch { /* its end is reported by itself */ }
        this.#open(l, text)
      })
    } catch (e) {
      if (this.#over) return
      this.#heard(e instanceof SignedOut ? { type: 'failed', why: 'signedOut' } : { type: 'failed', why: 'other', text: e.message })
    }
  }
  #begin(l) {
    const s = this.#setup, old = this.#program
    this.#program = null; this.#waiting.clear(); old?.stop()
    // A JSON string is a TOML string too, back slashes of Windows paths included.
    const text = JSON.stringify, mine = 'mcp_servers.montart', env = Object.entries(s.bridge.env ?? {})
    const all = [...l.settings, ...CodexTalk.quiet, `${mine}.command=${text(s.bridge.path)}`, `${mine}.args=${text([...s.bridge.args, '--mcp', s.socket])}`,
      ...(env.length ? [`${mine}.env={${env.map(([k, v]) => `${k}=${text(v)}`).join(',')}}`] : []), `${mine}.default_tools_approval_mode="approve"`, `${mine}.tool_timeout_sec=1200`, `${mine}.required=true`]
    // Codex from npm is a script that needs node beside it.
    const now = Object.entries(process.env).find(([k]) => k.toLowerCase() === 'path')?.[1] ?? ''
    const PATH = [path.dirname(l.path), ...(process.platform === 'win32' ? [now] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])].filter(Boolean).join(path.delimiter)
    const p = new LineProgram()
    this.#program = p; this.#key = l.key
    p.start(l.path, [...(l.args ?? []), 'app-server', '--listen', 'stdio://', ...all.flatMap(x => ['-c', x])], {
      env: mergeEnv({ ...l.env, PATH }), home: s.home,
      heard: js => { for (const j of js) if (p === this.#program) this.#take(j) },
      ended: why => { if (p === this.#program) { this.#over = true; this.#heard({ type: 'ended', text: why }) } },
    })
  }
  #open(l, text) {
    const s = this.#setup, o = { cwd: s.home, approvalPolicy: 'never', sandbox: 'read-only', baseInstructions: s.brief }
    if (l.model) o.model = l.model
    if (this.#thread) o.threadId = this.#thread
    const again = this.#thread != null
    this.#call(again ? 'thread/resume' : 'thread/start', o, (r, wrong) => {
      const id = r?.thread?.id
      if (typeof id !== 'string') {
        if (again) { this.#thread = null; this.#heard({ type: 'failed', why: 'lostChat' }) } else this.#fail(wrong)
        return
      }
      this.#thread = id
      this.#heard({ type: 'session', text: id })
      this.#ask(text)
    })
  }
  #ask(text) { this.#call('turn/start', { threadId: this.#thread ?? '', input: [{ type: 'text', text }] }, (_, wrong) => { if (wrong) this.#fail(wrong) }) }
  #fail(wrong) { this.#heard({ type: 'failed', why: 'other', text: typeof wrong?.message === 'string' ? wrong.message : 'Codex could not start. Try again' }) }
  #call(method, params, then) {
    const id = ++this.#last
    this.#waiting.set(id, then)
    try { this.#program?.write({ id, method, params }) } catch { this.#waiting.delete(id); this.#fail(null) }
  }
  #take(j) {
    if (typeof j?.method !== 'string') {
      const then = this.#waiting.get(j?.id)
      if (then) { this.#waiting.delete(j.id); then(j.result, j.error) }
      return
    }
    if (j.id !== undefined) {
      // Codex asks for leave to do something that is not one of Montart's tools.
      try { this.#program?.write({ id: j.id, error: { code: -32601, message: 'not allowed in Montart' } }) } catch { /* gone */ }
      return
    }
    const p = j.params
    if ((p?.threadId ?? null) !== this.#thread) return
    if (j.method === 'item/agentMessage/delta') { if (typeof p.delta === 'string') this.#heard({ type: 'typing', text: p.delta }) }
    else if (j.method === 'item/completed') { if (p.item?.type === 'agentMessage' && typeof p.item.text === 'string' && p.item.text) this.#heard({ type: 'said', text: p.item.text }) }
    else if (j.method === 'turn/completed') {
      if (p.turn?.status !== 'failed') { this.#heard({ type: 'finished' }); return }
      const e = p.turn.error, why = e?.codexErrorInfo
      if (why === 'unauthorized') this.#heard({ type: 'failed', why: 'signedOut' })
      else if (why === 'usageLimitExceeded') this.#heard({ type: 'failed', why: 'limit' })
      else this.#heard({ type: 'failed', why: 'other', text: typeof e?.message === 'string' ? e.message : '' })
    }
  }
  stop() { this.#over = true; this.#waiting.clear(); this.#program?.stop() }
}
