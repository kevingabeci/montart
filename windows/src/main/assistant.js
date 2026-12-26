// Who does the thinking for Montazhier, the helper in the side panel. Each assistant is a program on this
// PC that Montart starts out of sight and talks to; it reaches back through the tools in agentTools.js.
//
// What a talk says while it works, one object per event:
//   { type: 'session', text }   the talk can be picked up again later under this name
//   { type: 'typing', text } { type: 'said', text } { type: 'finished' }
//   { type: 'failed', why: 'lostChat' | 'signedOut' | 'limit' | 'other', text }
//   { type: 'ended', text }     the program is gone; the text is the last it wrote about why
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { EditError } from '../core/edl.js'

/// One assistant and its sign-in. Subclasses fill it in. `status` is { kind, text } with kind one of
/// looking, missing, out, unsure, on.
export class Assistant extends EventEmitter {
  constructor(root) {
    super()
    this.root = root
    this.status = { kind: 'looking' }
    this.detail = ''
    this.signing = false
    this.trouble = null
    this.changed = () => {}
  }
  get id() { return '' }
  get name() { return '' }
  get missing() { return '' }
  /// Where the person sees what they have used, if there is such a page.
  get usage() { return null }
  /// A talk goes on only under the sign-in it began with.
  get account() { return 0 }
  /// { id, solid, run }
  get actions() { return [] }
  set(fields) { Object.assign(this, fields); this.emit('change') }
  async refresh() {}
  cancel() {}
  talk() { throw new EditError('this assistant cannot talk') }
}

function plainFile(p) {
  try {
    if (!statSync(p).isFile()) return false
    if (process.platform !== 'win32') accessSync(p, constants.X_OK)
    return true
  } catch { return false }
}

/// Folders to look in: the usual homes of command line programs first, then PATH. Never the current folder.
export function programFolders(env = process.env, platform = process.platform) {
  const p = platform === 'win32' ? path.win32 : path.posix, home = env.USERPROFILE || env.HOME || homedir()
  const val = k => env[k] ?? env[Object.keys(env).find(x => x.toLowerCase() === k.toLowerCase())]
  const own = platform === 'win32'
    ? [val('LOCALAPPDATA') && p.join(val('LOCALAPPDATA'), 'Programs', 'OpenAI', 'Codex', 'bin'), p.join(home, '.local', 'bin'), val('APPDATA') && p.join(val('APPDATA'), 'npm'),
      val('LOCALAPPDATA') && p.join(val('LOCALAPPDATA'), 'pnpm'), p.join(home, '.bun', 'bin'), val('LOCALAPPDATA') && p.join(val('LOCALAPPDATA'), 'Volta', 'bin'),
      val('LOCALAPPDATA') && p.join(val('LOCALAPPDATA'), 'Microsoft', 'WinGet', 'Links'), p.join(home, 'scoop', 'shims')]
    : ['/opt/homebrew/bin', '/usr/local/bin', p.join(home, '.local/bin'), p.join(home, '.npm-global/bin'), p.join(home, '.bun/bin'), p.join(home, '.volta/bin')]
  const all = [...own, ...(val('PATH') ?? '').split(p.delimiter).map(s => s.trim().replace(/^"|"$/g, ''))]
  return [...new Set(all.filter(d => d && p.isAbsolute(d)))]
}

/// What an npm .cmd shim starts: the program itself, or a script for node. Null when it is some other batch file.
export function readShim(text, folder, join = path.join) {
  const at = m => join(folder, ...m[1].split(/[\\/]+/).filter(Boolean))
  const found = [...text.matchAll(/"(?:%~dp0|%dp0%)\\?([^"%]+)"/gi)]
  const script = found.find(m => /\.(?:c|m)?js$/i.test(m[1]))
  if (script) return { script: at(script) }
  const program = found.find(m => /\.exe$/i.test(m[1]) && !/(?:^|\\)node\.exe$/i.test(m[1]))
  if (program) return { program: at(program) }
  // Packages whose command has no ending are still node scripts when the shim calls node.
  const bare = found.find(m => !/\.exe$/i.test(m[1]))
  return bare && /\bnode(?:\.exe)?\b/i.test(text) ? { script: at(bare) } : null
}

/// Finds a command line program. Gives { path, args, env } to start it without a shell, or null.
/// On Windows npm installs leave only .cmd files, which cannot be started safely with text from outside, so what
/// they point to is started instead.
export function findProgram(name, { folders = programFolders(), platform = process.platform, native = () => [] } = {}) {
  if (platform !== 'win32') {
    const p = folders.map(d => path.join(d, name)).find(plainFile)
    return p ? { path: p, args: [], env: {} } : null
  }
  for (const d of folders) {
    const exe = path.join(d, name + '.exe')
    if (plainFile(exe)) return { path: exe, args: [], env: {} }
    const cmd = path.join(d, name + '.cmd')
    if (!plainFile(cmd)) continue
    // The real program inside the package: stopping it stops everything, which a script in between would not.
    const inner = native(d).find(plainFile)
    if (inner) return { path: inner, args: [], env: {} }
    let to = null
    try { to = readShim(readFileSync(cmd, 'utf8').slice(0, 65536), d) } catch { continue }
    if (to?.program && plainFile(to.program)) return { path: to.program, args: [], env: {} }
    if (to?.script && plainFile(to.script)) {
      const node = [d, ...folders].map(f => path.join(f, 'node.exe')).find(plainFile)
      // Without node beside it, Montart's own program can run the script.
      return node ? { path: node, args: [to.script], env: {} } : { path: process.execPath, args: [to.script], env: { ELECTRON_RUN_AS_NODE: '1' } }
    }
  }
  return null
}

/// This program's environment with changes. Names count once whatever their case, as Windows does.
export function mergeEnv(more, base = process.env, platform = process.platform) {
  const out = { ...base }
  for (const [k, v] of Object.entries(more)) {
    if (platform === 'win32') for (const old of Object.keys(out)) if (old.toLowerCase() === k.toLowerCase()) delete out[old]
    out[k] = v
  }
  return out
}

/// Ends a program Montart started, and on Windows whatever that one started.
export function endProgram(p) {
  if (!p || p.exitCode !== null || p.signalCode !== null || !p.pid) return
  if (process.platform === 'win32') {
    const killer = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe')
    spawn(killer, ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', detached: true }).on('error', () => p.kill()).unref()
  } else p.kill('SIGTERM')
}

/// Splits what comes in into lines.
export class LineReader {
  #parts = []
  #size = 0
  constructor(limit = Infinity) { this.limit = limit }
  add(d) {
    const out = []
    let from = 0
    for (let i; (i = d.indexOf(10, from)) >= 0; from = i + 1) {
      this.#parts.push(d.subarray(from, i))
      const line = Buffer.concat(this.#parts)
      this.#parts = []; this.#size = 0
      if (line.length) out.push(line.toString('utf8'))
    }
    if (from < d.length) { this.#parts.push(Buffer.from(d.subarray(from))); this.#size += d.length - from }
    if (this.#size > this.limit) throw new EditError('that message is too long')
    return out
  }
  keep(d) { this.#parts = [Buffer.concat([...this.#parts, d]).subarray(-2000)] }
  get text() { return Buffer.concat(this.#parts).toString('utf8').trim() }
}

/// A program that reads and writes one JSON message per line.
export class LineProgram {
  #p = null
  get running() { return !!this.#p && this.#p.exitCode === null && this.#p.signalCode === null && !this.#p.gone }
  /// `heard` gets a list of messages and `ended` the last words of trouble, in order.
  start(file, args, { env, home, heard, ended }) {
    const p = this.#p = spawn(file, args, { cwd: home, env, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
    const reader = new LineReader(), trouble = new LineReader()
    let over = false
    const end = () => { if (!over) { over = true; p.gone = true; setTimeout(() => ended(trouble.text), 200) } }
    p.stdin.on('error', () => {})
    p.stdout.on('data', d => {
      const found = reader.add(d).flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } })
      if (found.length) heard(found)
    })
    p.stderr.on('data', d => trouble.keep(d))
    p.on('error', e => { trouble.keep(Buffer.from(e.message)); end() })
    p.on('exit', end)
  }
  write(j) {
    if (!this.running || !this.#p.stdin.writable) throw new EditError('the program is not running')
    this.#p.stdin.write(JSON.stringify(j) + '\n')
  }
  stop() { if (this.#p) { this.#p.stdin.end(); endProgram(this.#p) } }
}
