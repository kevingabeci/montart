// Records the screen or a window, with the microphone, the PC's own sound and the camera, and opens it as a film.
// Montart sees only what is picked. Everything is written to this PC.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EditError } from '../core/edl.js'
import { take, words as said } from './bridge.js'
import { ffmpeg, ffprobe, start as launch } from './ffmpeg.js'
import { sides } from './media.js'
import { serveFile } from './protocol.js'
import { encoded, powershell } from './voice.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const PAGES = new Set(['recorder.html', 'recorder.css', 'recorderPage.js'])
const RATE = 30
const two = n => String(n).padStart(2, '0')
export const nameFor = d => `Recording ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`
export const clock = s => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}` }
/** Where in the recorded rectangle a point lies, from 0 to 1, or null outside it. */
export function within(t, p, r) {
  if (!(r.width > 0 && r.height > 0)) return null
  const x = (p.x - r.x) / r.width, y = (p.y - r.y) / r.height
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { t, x, y } : null
}
// Only the two mouse buttons are looked at, never the keyboard. For a window, Windows says where it is at that moment.
const WATCH = (handle, parent) => String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public class MontartClicks {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int n);
  public static void Run(long h, int parent) {
    System.Diagnostics.Process home = System.Diagnostics.Process.GetProcessById(parent); int n = 0;
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { }
    IntPtr w = new IntPtr(h); bool a = GetAsyncKeyState(1) < 0, b = GetAsyncKeyState(2) < 0;
    Console.Out.WriteLine("ready"); Console.Out.Flush();
    while (true) {
      Thread.Sleep(8);
      if (++n % 125 == 0 && home.HasExited) return;
      bool x = GetAsyncKeyState(1) < 0, y = GetAsyncKeyState(2) < 0;
      if ((x && !a) || (y && !b)) {
        P p; GetCursorPos(out p); R r = new R();
        if (h != 0 && DwmGetWindowAttribute(w, 9, out r, 16) != 0) GetWindowRect(w, out r);
        Console.Out.WriteLine("c " + p.X + " " + p.Y + " " + r.L + " " + r.T + " " + (r.Ri - r.L) + " " + (r.B - r.T)); Console.Out.Flush();
      }
      a = x; b = y;
    }
  }
}
'@
[MontartClicks]::Run(${handle}, ${parent})
`
/** Turns a raw tape into a film every program reads: thirty pictures a second, `seconds` long, sound at 48 kHz. */
export async function develop(raw, to, seconds) {
  const info = await ffprobe(raw).catch(() => null), v = info?.streams?.find(s => s.codec_type === 'video'), a = info?.streams?.some(s => s.codec_type === 'audio')
  if (!info || (!v && !a)) return null
  const length = String(Math.max(1 / RATE, seconds))
  const picture = v ? ['-map', '0:v:0', '-vf', `scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,fps=${RATE}:start_time=0,tpad=stop_mode=clone:stop_duration=${length},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', String(Math.round(Math.max(2e6, v.width * v.height * RATE * 0.12))),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'] : ['-vn']
  await ffmpeg(['-i', raw, ...picture, ...(a ? ['-map', '0:a:0', '-af', `${await sides(raw)},aresample=48000:async=1:first_pts=0`, '-c:a', 'aac', '-b:a', '192k'] : []), '-t', length, '-movflags', '+faststart', '-y', to], { trouble: 'the recording cannot be written' })
  return to
}

export class Recorder {
  /** `electron` is the module itself, `window()` Montart's own window. */
  constructor({ electron, window, send, folder }) { Object.assign(this, { electron, window, send, folder }); this.on = false; this.busy = false; this.trouble = null; this.seconds = 0 }
  tell() { this.send('record.state', { on: this.on, seconds: this.seconds, trouble: this.trouble, saving: this.saving === true }) }
  async sources() {
    const own = this.window()?.getMediaSourceId?.(), list = await this.electron.desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false })
    return list.filter(s => s.id !== own && s.name).map(s => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), picture: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL() }))
  }
  async start(o) {
    if (this.on || this.busy) throw new EditError('a recording is running')
    this.busy = true; this.trouble = null; this.clicks = []; this.seconds = 0; this.zooms = o.zooms !== false; this.files = new Map()
    try {
      const { desktopCapturer, session, BrowserWindow, ipcMain, screen } = this.electron
      const source = (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })).find(s => s.id === o.source)
      if (!source) throw new EditError('that screen or window is no longer there')
      fs.mkdirSync(this.folder, { recursive: true })
      this.name = path.join(this.folder, nameFor(new Date()))
      const s = session.fromPartition('montart-recorder')
      if (!s.protocol.isProtocolHandled('montart')) s.protocol.handle('montart', r => { const f = new URL(r.url).pathname.slice(1); return PAGES.has(f) ? serveFile(path.join(here, f), r) : new Response(null, { status: 404 }) })
      const fine = new Set(['media', 'display-capture'])
      s.setPermissionRequestHandler((_c, p, done) => done(fine.has(p)))
      s.setPermissionCheckHandler((_c, p) => fine.has(p))
      s.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(montart|blob|data|devtools):/i.test(d.url) }))
      s.setDisplayMediaRequestHandler((_r, done) => done({ video: source, ...(o.macSound ? { audio: 'loopback' } : {}) }))
      const area = screen.getPrimaryDisplay().workArea
      // The red button floats above everything, and Windows leaves it out of the recording.
      const w = this.page = new BrowserWindow({ width: 124, height: 46, x: area.x + area.width - 140, y: area.y + area.height - 62, show: false, frame: false, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true, title: 'Montart Recording', backgroundColor: '#1e1e20',
        webPreferences: { session: s, preload: path.join(here, 'recorderPreload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } })
      w.setContentProtection(true); w.setAlwaysOnTop(true, 'screen-saver')
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.webContents.on('will-navigate', e => e.preventDefault())
      w.on('closed', () => { if (this.page === w) { this.page = null; this.stop() } })
      ipcMain.removeHandler('montart:record')
      ipcMain.handle('montart:record', (event, what, value) => { if (event.sender !== w.webContents) return; return this.#hear(what, value) })
      await w.loadURL('montart://recorder/recorder.html')
      if (o.zooms !== false) this.#watch(source)
      const made = await w.webContents.executeJavaScript(`begin(${JSON.stringify({ microphone: !!o.microphone, macSound: !!o.macSound, camera: !!o.camera })})`, true)
      if (made.error) throw new EditError(made.error)
      this.began = performance.now(); this.on = true
      this.window()?.minimize()
      w.showInactive()
      this.#tray()
      this.timer = setInterval(() => { this.seconds = Math.floor((performance.now() - this.began) / 1000); const t = clock(this.seconds); this.tray?.setToolTip(`Montart is recording, ${t}. Click to stop.`); this.page?.webContents.send('montart:record', 'time', t); this.tell() }, 1000)
      this.tell()
    } catch (error) {
      this.trouble = `The recording could not start: ${error.message}`
      this.#away()
      for (const f of this.files.values()) { f.stream.destroy(); fs.rmSync(f.path, { force: true }) }
      this.tell()
      throw new EditError(this.trouble)
    } finally { this.busy = false }
  }
  #hear(what, value) {
    if (what === 'stop') { this.stop(); return }
    if (what === 'ended') { this.ended?.(); this.stop(); return }
    if (what !== 'part' || !['screen', 'camera', 'mac'].includes(value?.name)) return
    let f = this.files.get(value.name)
    if (!f) { const at = `${this.name}${{ screen: '', camera: ' camera', mac: ' sound' }[value.name]}.webm`; f = { path: at, stream: fs.createWriteStream(at) }; f.stream.on('error', () => { this.full = true; this.stop() }); this.files.set(value.name, f) }
    return new Promise(go => f.stream.write(Buffer.from(value.data), () => go()))
  }
  #watch(source) {
    if (process.platform !== 'win32') return
    const { screen } = this.electron, handle = source.id.startsWith('window:') ? BigInt(source.id.split(':')[1]) : 0n
    try {
      const c = this.watcher = launch(powershell(), encoded(WATCH(handle, process.pid)))
      let rest = ''
      c.stdout.on('data', d => {
        const lines = (rest + d).split(/\r?\n/); rest = lines.pop()
        for (const l of lines) {
          if (!this.on || !l.startsWith('c ')) continue
          const [x, y, left, top, width, height] = l.slice(2).split(' ').map(Number), t = (performance.now() - this.began) / 1000
          const shown = handle === 0n ? screen.getAllDisplays().find(s => String(s.id) === source.display_id) ?? screen.getPrimaryDisplay() : null
          const hit = shown ? within(t, screen.screenToDipPoint({ x, y }), shown.bounds) : within(t, { x, y }, { x: left, y: top, width, height })
          if (hit) this.clicks.push(hit)
        }
      })
      // Without it the film is still recorded; the person is told why it has no zooms.
      c.done.then(() => { if (this.on) { this.trouble = 'The clicks cannot be followed on this PC, so there will be no zooms.'; this.tell() } }, () => {})
    } catch { this.trouble = 'The clicks cannot be followed on this PC, so there will be no zooms.' }
  }
  #tray() {
    const n = 32, b = Buffer.alloc(n * n * 4)
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const d = Math.hypot(x - 15.5, y - 15.5), i = (y * n + x) * 4, square = Math.abs(x - 15.5) < 5 && Math.abs(y - 15.5) < 5; if (d < 14.5) { b[i] = square ? 255 : 58; b[i + 1] = square ? 255 : 69; b[i + 2] = 255; b[i + 3] = 255 } }
    try { this.tray = new this.electron.Tray(this.electron.nativeImage.createFromBitmap(b, { width: n, height: n, scaleFactor: 2 })); this.tray.setToolTip('Montart is recording. Click to stop.'); this.tray.on('click', () => this.stop()) } catch {}
  }
  #away() {
    clearInterval(this.timer); this.watcher?.kill(); this.watcher = null
    this.tray?.destroy(); this.tray = null
    const w = this.page; this.page = null
    if (w && !w.isDestroyed()) w.destroy()
  }
  async stop() {
    if (!this.on) return
    this.on = false; this.saving = true
    const seconds = (performance.now() - this.began) / 1000
    this.seconds = Math.floor(seconds)
    this.tell()
    try {
      if (this.page && !this.page.isDestroyed()) {
        this.page.hide()
        await Promise.race([new Promise(go => { this.ended = go; this.page.webContents.executeJavaScript('finish()').catch(go) }), new Promise(go => setTimeout(go, 20000))])
      }
      this.#away()
      const main = this.window()
      if (main) { if (main.isMinimized()) main.restore(); main.show(); main.focus() }
      const out = {}
      for (const [name, f] of this.files) {
        await new Promise(go => f.stream.destroyed ? go() : f.stream.end(go))
        const to = f.path.replace(/\.webm$/, name === 'mac' ? '.m4a' : '.mp4')
        try { out[name] = await develop(f.path, to, seconds) } catch (e) { fs.rmSync(to, { force: true }); this.trouble = `The recording is kept as ${path.basename(f.path)}, but could not be finished: ${said(e)}` }
        if (out[name]) fs.rmSync(f.path, { force: true })
      }
      if (this.full) this.trouble = 'The disk is full, so the recording stopped early.'
      if (!out.screen) this.trouble ??= 'Nothing was recorded.'
      else this.send('record.done', { screen: out.screen, camera: out.camera ?? null, mac: out.mac ?? null, clicks: this.zooms ? this.clicks : [] })
    } finally { this.saving = false; this.full = false; this.#away(); this.tell() }
  }
}
export function register({ handle, recorder }) {
  handle('record.sources', () => recorder.sources())
  handle('record.start', args => recorder.start(take(args, 'source', 'microphone', 'macSound', 'camera', 'zooms')))
  handle('record.stop', () => recorder.stop())
}
