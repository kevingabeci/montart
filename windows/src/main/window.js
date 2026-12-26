// The one window, shut off from everything but the bridge.
import path from 'node:path'
import { BrowserWindow, screen, session } from 'electron'
import { fileURLToPath } from 'node:url'
import { PAGE } from './protocol.js'

const here = path.dirname(fileURLToPath(import.meta.url))
/** Nothing may leave the app or open anything, whatever page it is. */
export function shut(contents) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  for (const e of ['will-navigate', 'will-redirect', 'will-frame-navigate']) contents.on(e, event => { if (event.url !== contents.getURL()) event.preventDefault() })
  contents.on('will-attach-webview', event => event.preventDefault())
}
/** Only what comes from Montart itself is answered to: no address outside, no permission. */
export function lock(s) {
  s.setPermissionRequestHandler((_c, _p, done) => done(false))
  s.setPermissionCheckHandler(() => false)
  s.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(montart|blob|data|devtools|chrome-extension):/i.test(d.url) }))
  s.on('will-download', event => event.preventDefault())
  s.setSpellCheckerEnabled?.(false)
}
export function makeWindow({ settings, send, hidden = false }) {
  lock(session.defaultSession)
  const kept = settings.get('window'), area = screen.getPrimaryDisplay().workArea
  // As small as on the Mac, but never larger than the screen: a small laptop at 125% has less than that.
  const minWidth = Math.min(1100, area.width), minHeight = Math.min(700, area.height)
  const width = Math.min(area.width, Math.max(minWidth, kept?.width ?? 1440)), height = Math.min(area.height, Math.max(minHeight, kept?.height ?? 900))
  const seen = kept && Number.isFinite(kept.x) && screen.getAllDisplays().some(d => kept.x + 100 < d.workArea.x + d.workArea.width && kept.x + width - 100 > d.workArea.x && kept.y >= d.workArea.y - 10 && kept.y + 60 < d.workArea.y + d.workArea.height)
  const w = new BrowserWindow({
    width, height, ...(seen ? { x: kept.x, y: kept.y } : {}), minWidth, minHeight, show: false, title: 'Montart', backgroundColor: '#0b0a0d', titleBarStyle: 'hidden', autoHideMenuBar: true,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false, navigateOnDragDrop: false, spellcheck: false, backgroundThrottling: false,
      // Reads words in the finished picture for the checks before an export (filmCheck.js). Windows brings the reader itself.
      enableBlinkFeatures: 'TextDetector', autoplayPolicy: 'no-user-gesture-required' },
  })
  if (!hidden) {
    if (kept?.maximized) w.maximize()
    w.once('ready-to-show', () => w.show())
    // A page that never says it is ready must not leave the person without a window.
    setTimeout(() => { if (!w.isDestroyed() && !w.isVisible()) w.show() }, 5000)
  }
  const tell = () => { if (!w.isDestroyed()) send('window.state', { maximized: w.isMaximized(), fullscreen: w.isFullScreen(), focused: w.isFocused() }) }
  for (const e of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'focus', 'blur', 'restore']) w.on(e, tell)
  w.on('close', () => { if (hidden || w.isMinimized()) return; const b = w.getNormalBounds(); try { settings.set('window', { ...b, maximized: w.isMaximized() }) } catch {} })
  shut(w.webContents)
  w.loadURL(hidden ? `${PAGE}?test` : PAGE).catch(error => console.error(`The window could not be opened: ${error.message}`))
  return w
}
export function register({ handle, window }) {
  const w = () => window()
  handle('window.minimize', () => w()?.minimize())
  handle('window.maximize', () => { const x = w(); if (x?.isMaximized()) x.unmaximize(); else x?.maximize() })
  handle('window.close', () => w()?.close())
  handle('window.fullscreen', args => { const x = w(), on = args && typeof args === 'object' ? args.on : args; x?.setFullScreen(typeof on === 'boolean' ? on : !x.isFullScreen()) })
  handle('window.state', () => { const x = w(); return { maximized: !!x?.isMaximized(), fullscreen: !!x?.isFullScreen(), focused: !!x?.isFocused() } })
}
