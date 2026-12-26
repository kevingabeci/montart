// A hidden window with the real exporter, player and compositor, and main's own readers and writers behind them.
// electron test/pictures.main.mjs <job.json>: { data, answer, dir, script, media: { id: file }, stills: { id: png } }
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, app, ipcMain, protocol } from 'electron'
import { connect, handle } from '../src/main/bridge.js'
import { register as exports } from '../src/main/export.js'
import { VersionMedia } from '../src/main/media.js'
import { CSP, PAGE, announce, answerWith } from '../src/main/protocol.js'
import { register as sources } from '../src/main/source.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), job = JSON.parse(fs.readFileSync(process.argv.at(-1), 'utf8'))
app.setPath('userData', job.data)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
announce(protocol)
const out = { said: [] }
let readers, writers
const finish = () => { readers?.closeAll(); writers?.cancelAll(); fs.writeFileSync(job.answer, JSON.stringify(out)); app.exit(0) }
setTimeout(() => { out.said.push('too slow'); finish() }, 420000)
app.whenReady().then(async () => {
  try {
    const media = {}
    for (const [id, file] of Object.entries(job.media)) media[id] = await VersionMedia.load(id, id, file)
    for (const [id, png] of Object.entries(job.stills ?? {})) media[id] = Object.assign(new VersionMedia(), { id, label: 'Still', path: png, url: `montart://media/${id}`, fps: 30, frames: 1800, size: { width: 640, height: 360 }, duration: 60, hasSound: false, picture: png, alpha: true })
    const base = media.v1
    readers = sources({ handle, project: { media: () => media, soundFile: async id => media[id]?.path } })
    writers = exports({ handle, project: { film: () => ({ source: base.size, fps: base.fps, total: null }) }, dialogs: { allowed: p => p.startsWith(job.dir) }, films: () => false })
    const serve = answerWith({ root, resolve: ([id, more]) => media[id] ? { file: more === 'picture' ? media[id].picture : media[id].path } : null })
    protocol.handle('montart', r => new URL(r.url).pathname === '/~app/src/ui/empty.html' ? new Response('<!DOCTYPE html><body></body>', { headers: { 'content-type': 'text/html', 'content-security-policy': CSP } }) : serve(r))
    const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { preload: path.join(root, 'src/main/preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false, enableBlinkFeatures: 'TextDetector' } })
    connect(ipcMain, () => [w], e => e.sender === w.webContents)
    w.webContents.setAudioMuted(true)
    w.webContents.on('console-message', e => { if (['error', 'warning'].includes(e.level)) out.said.push(`${e.message} ${e.sourceId}:${e.lineNumber}`) })
    await w.loadURL(PAGE.replace('index.html', 'empty.html'))
    out.result = await w.webContents.executeJavaScript(`(async (media, dir) => { ${job.script} })(${JSON.stringify(Object.fromEntries(Object.entries(media).map(([k, m]) => [k, m.json])))}, ${JSON.stringify(job.dir)})`, true)
  } catch (e) { out.failed = String(e?.stack ?? e) }
  finish()
})
app.on('window-all-closed', () => {})
