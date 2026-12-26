// Starts Montart: one window, one bridge, and every area of the app joined to it.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import * as bridge from './bridge.js'
import { Cleaner } from './cleaner.js'
import * as dialogsModule from './dialogs.js'
import * as exporting from './export.js'
import { killAll } from './ffmpeg.js'
import { Library, inside } from './library.js'
import * as media from './media.js'
import * as project from './project.js'
import { PAGE, announce, answerWith } from './protocol.js'
import * as record from './record.js'
import * as settingsModule from './settings.js'
import * as source from './source.js'
import { Voice } from './voice.js'
import * as windows from './window.js'
import { Words } from './words.js'

const { app, clipboard, dialog, ipcMain, Menu, protocol, shell } = electron
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const option = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)

announce(protocol)
app.setName('Montart')
// A test run lives in a folder of its own and shows nothing. Only an app started from its source may be told so.
const hidden = !app.isPackaged && process.argv.includes('--hidden')
if (hidden && option('user-data')) app.setPath('userData', path.resolve(option('user-data')))
if (process.platform === 'win32') app.setAppUserModelId('com.kevingabeci.montart')

/** The files a start of the program was given, as when a .montart file is opened with two clicks. */
export function filesIn(argv, cwd) {
  return argv.slice(1).filter(a => !a.startsWith('-') && /\.(montart|montartproj|mp4|mov|m4v|webm|mkv|avi)$/i.test(a)).map(a => path.resolve(cwd, a))
}
let main = null, ready = false, recorder = null
const waiting = filesIn(process.argv, process.cwd())
const openFiles = paths => { if (!paths.length) return; if (ready) bridge.send('project.openFiles', paths); else waiting.push(...paths) }

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_e, argv, cwd) => { if (main) { if (main.isMinimized()) main.restore(); main.focus() } openFiles(filesIn(argv, cwd)) })
  app.on('open-file', (e, file) => { e.preventDefault(); openFiles([file]) })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => killAll())
  // Nothing made later, by any part of the app, may open windows or wander off.
  app.on('web-contents-created', (_e, contents) => windows.shut(contents))
  app.whenReady().then(begin).catch(error => { console.error(error); if (!hidden) dialog.showErrorBox('Montart could not start', String(error?.message ?? error)); app.exit(1) })
}

async function begin() {
  Menu.setApplicationMenu(null)
  const { handle, send } = bridge, window = () => main && !main.isDestroyed() ? main : null, data = app.getPath('userData')
  const cache = new media.Cache(path.join(data, 'MediaCache')), cleaner = new Cleaner(path.join(data, 'Clean')), analysis = new media.Analysis(cache), thumbs = new media.Thumbs(cache), proxies = new media.Proxies(cache)
  const library = new Library(data), projects = new project.Projects(library, { thumbs, cleaner }), dialogs = new dialogsModule.Dialogs({ dialog, window, app })
  const recordings = path.join(app.getPath('videos'), 'Montart')
  const words = new Words(data, { ask: async bytes => {
    const o = { type: 'question', buttons: ['Download', 'Cancel'], defaultId: 0, cancelId: 1, noLink: true, title: 'Montart', message: 'Find words on this PC?', detail: `Montart needs to download about ${Math.max(1, Math.round(bytes / 1e6))} MB once: the program whisper.cpp from GitHub and its speech model from Hugging Face. After that it works without the internet. The sound of your video stays on this PC.` }
    return (await (window() ? dialog.showMessageBox(window(), o) : dialog.showMessageBox(o))).response === 0
  } })

  const settings = settingsModule.register({ handle, app })
  dialogsModule.register({ handle, dialogs, clipboard })
  windows.register({ handle, window })
  project.register({ handle, projects, dialogs, shell })
  media.register({ handle, send, project: projects, words, voice: new Voice(), cleaner, analysis, thumbs, proxies })
  const exports = exporting.register({ handle, project: projects, dialogs, films: p => [path.join(data, 'Films'), recordings].some(f => inside(path.dirname(p), f) || path.resolve(path.dirname(p)) === path.resolve(f)) })
  const readers = source.register({ handle, project: projects })
  recorder = new record.Recorder({ electron, window, send, folder: path.join(recordings, 'Recordings') })
  record.register({ handle, recorder })
  // Made by the other half of the app; one that fails is named, and the window hears of it when it asks.
  for (const name of ['sceneHost', 'agent', 'account', 'eleven', 'mcp', 'handoffs']) {
    try { await (await import(`./${name}.js`)).register({ handle, send, app }) } catch (error) { console.error(`${name}: ${error.stack ?? error}`) }
  }

  // The page first asks for a film; the answer waits until a film Windows can play is there.
  const tell = id => value => send('media.progress', { id, kind: 'proxy', value })
  protocol.handle('montart', answerWith({ root, resolve: (parts, query) => projects.resolve(parts, query, { proxies, tell }) }))
  bridge.connect(ipcMain, () => window() ? [main] : [], event => !!window() && event.sender === main.webContents && event.senderFrame === main.webContents.mainFrame && event.senderFrame.url.split(/[?#]/)[0] === PAGE)

  main = windows.makeWindow({ settings, send, hidden })
  const drop = () => { exports.cancelAll(); readers.closeAll() }
  main.webContents.on('render-process-gone', (_e, why) => { console.error(`the page stopped: ${why.reason}`); drop(); if (why.reason !== 'clean-exit' && window()) main.reload() })
  main.webContents.on('did-start-loading', () => { ready = false })
  // The page listens from its first moment; what the program was opened with goes to it then.
  main.webContents.on('did-finish-load', () => { ready = true; openFiles(waiting.splice(0)) })
  // A recording that is running is finished before Montart goes.
  main.on('close', async event => { if (!recorder.on && !recorder.saving) return; event.preventDefault(); await recorder.stop(); if (!recorder.saving) main?.close() })
  main.on('closed', () => { drop(); main = null })
}
