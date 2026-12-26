// A hidden window with the real page or with an empty one, for window.test.js. Nothing is ever shown.
// electron test/window.main.mjs <file of steps> : [{ page: 'empty' | 'app', wait, script, shot }]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BrowserWindow, app, protocol } from 'electron'
import { CSP, PAGE, announce, answerWith } from '../src/main/protocol.js'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), job = JSON.parse(fs.readFileSync(process.argv.at(-1), 'utf8'))
app.setPath('userData', job.data)
announce(protocol)
const out = { said: [], results: [] }
const finish = () => { fs.writeFileSync(job.answer, JSON.stringify(out)); app.exit(0) }
setTimeout(() => { out.said.push('too slow'); finish() }, 60000)
app.whenReady().then(async () => {
  const serve = answerWith({ root, resolve: () => null })
  protocol.handle('montart', r => {
    if (new URL(r.url).pathname === '/~app/src/ui/empty.html') return new Response('<!DOCTYPE html><body><script src="../../node_modules/@rive-app/canvas/rive.js"></script></body>', { headers: { 'content-type': 'text/html', 'content-security-policy': CSP } })
    return serve(r)
  })
  for (const s of job.steps) {
    const w = new BrowserWindow({ show: false, width: s.width ?? 1440, height: s.height ?? 900, webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, ...(s.preload ? { preload: path.join(root, 'test', s.preload) } : {}) } })
    w.webContents.on('console-message', e => { if (['error', 'warning'].includes(e.level)) out.said.push(`${e.message} ${e.sourceId}:${e.lineNumber}`) })
    try {
      await w.loadURL(s.page === 'app' ? PAGE + '?test' : PAGE.replace('index.html', 'empty.html'))
      out.results.push(await w.webContents.executeJavaScript(s.script))
      if (s.shot) fs.writeFileSync(s.shot, (await w.webContents.capturePage()).toPNG())
    } catch (e) { out.results.push({ failed: String(e?.stack ?? e) }) }
    w.destroy()
  }
  finish()
})
app.on('window-all-closed', () => {})
