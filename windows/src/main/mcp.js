// `montart-mcp.cmd`: joins a program that speaks MCP on its standard input and output to the open app.
// This file runs by itself in Montart's own program acting as node, so it needs nothing but node.
import { readFileSync, realpathSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HELP = 'Open Montart, and turn on Other Agents under Accounts.\n'

/// Montart's own folder, as Electron names it.
export function folder(env = process.env, platform = process.platform) {
  if (platform === 'win32') return path.win32.join(env.APPDATA || path.win32.join(env.USERPROFILE || homedir(), 'AppData', 'Roaming'), 'Montart')
  return platform === 'darwin' ? path.join(homedir(), 'Library', 'Application Support', 'Montart') : path.join(env.XDG_CONFIG_HOME || path.join(homedir(), '.config'), 'Montart')
}
/// The pipe behind the file Montart wrote. Nothing but Montart's own names is followed.
export function address(file, platform = process.platform) {
  if (platform !== 'win32') return file
  const name = readFileSync(file, 'utf8').slice(0, 200).trim()
  if (!/^\\\\\.\\pipe\\montart-[0-9a-f]{48}$/.test(name)) throw new Error('not a pipe of Montart')
  return name
}
export function run(file = path.join(folder(), 'Montazhier', 'agents.sock'), { input = process.stdin, output = process.stdout, trouble = process.stderr, exit = c => process.exit(c) } = {}) {
  const closed = () => { trouble.write(HELP); exit(1) }
  let at
  try { at = address(file) } catch { closed(); return }
  const c = connect(at)
  let open = false
  c.on('connect', () => { open = true; input.pipe(c) })
  c.on('error', () => { if (!open) closed() })
  c.on('close', () => { if (open) { if (output.writableLength) output.once('drain', () => exit(0)); else exit(0) } })
  c.on('data', d => { if (!output.write(d)) { c.pause(); output.once('drain', () => c.resume()) } })
  output.on('error', () => c.destroy())
}

export function register({ handle }) {
  handle('mcp.command', async args => (await import('./account.js')).command(typeof args === 'string' ? args : args?.agent))
}

/// The file after `--mcp`, when there is one.
export const given = argv => { const i = argv.indexOf('--mcp'); return i >= 0 ? argv[i + 1] : undefined }
const real = p => { try { return realpathSync(p) } catch { return p } }
if (process.env.ELECTRON_RUN_AS_NODE && process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) run(given(process.argv))
