// The one door between the window and the rest of the computer. Every answer crosses as { value } or
// { error: message }; the preload turns the second back into a thrown error.
//
// `invoke(name, args)`: args is one object with the names below. An array in the same order, or the first value
// alone, is understood too. `?` may be left out. Things said by main come with `on(name, fn)`.
//
// PROJECT (the one that is open; `open` changes which that is)
//   project.list {}, project.recent {}   -> [ref];  ref = { id, name, folder }
//   project.drafts {}                    -> { stories: [draft JSON with id], scripts: [the same] } those no film was made from yet, newest first
//   project.openDialog { version? }      -> [path] chosen by the person, [] when closed
//   project.newFromFiles { paths }       -> ref of the last one; makes a project of a film or a folder, or finds the one that is there. Nothing is opened yet
//   project.open { id }                  -> Snapshot. `id` may also be a path
//   project.addVersion { id, path }      -> { version }
//   project.close {}, project.forget { id } -> [ref]
//   project.poster { id }                -> JPEG bytes or null
//   project.read { id, part }            -> JSON or null.  part: 'comments' | 'extra' | 'edit' | 'media' | 'words-v1'
//   project.save { id, part, value }
//   project.state { id }                 -> { state }
//   project.apply { id, op, by? } | step { id, by, onlyBy? } | rebase { id, base } -> { state }
//   project.note { id, method, args: [] } -> { result, notes }  method of Notebook: create update setStatus reply check remove score setScore
//   project.addMedia { id, path }        -> Media
//   project.renameMedia { id, media, name } | replaceMedia { id, media, path, name } -> Media | removeMedia { id, media } -> true, or says why not
//   project.reveal { id? | path? }       shows a file in File Explorer
//   project.story { id } | saveStory { draft } | script { id } | saveScript { draft } | scripts { home? }   the drafts as JSON with their id
//   project.picture { id, name }         -> bytes of a picture given to a story
//   project.filmPath { id, ending? }     -> a free path under Films/<id>/ for a film Montart makes; export.start may write there
//   project.openFilm { id, name, path, words? } -> ref   that film becomes a project, or the next version of the one with this id
//   Snapshot = { ref, state, trouble?, notes, versions: [Media], bin: [Media], media: { id: Media }, words: { id: [Word] }, missing: [name] }
//   state = { edit, cursor, history, canUndo, canRedo }; `edit` is the plain edit JSON (Edit.json), so make an Edit of it
//   Media = { id, label, url, path, fps, frames, size: { width, height }, duration, stems: { layer: url }, hasSound, picture: url|null, ducked, alpha, direct }
//
// MEDIA: `montart://media/<id>`, also `/<layer>` for a stem, `/picture`, `/clean`, `/original`, `/frame?t=1.5&w=320`; a sound file is `montart://media/<file>`
//   media.facts { id } -> Media + { chapters: [{ at, label }] }
//   media.waveform { id, layer? } -> Float32Array, loudest sample of each hundredth of a second
//   media.frames { id, times, width } -> [JPEG bytes | null];  media.shots { id } -> [seconds]
//   media.words { id, language? } -> [Word], kept in the project; asks the person first when the speech files have to be fetched;  media.cancelWords {}
//   media.proxy { id } -> { url } once it can be played;  media.clean { id, amount } -> { url };  media.cleaned { ids, amount } -> { id: url }
//   media.speak { text } -> { samples: Float32Array at 48 kHz, words };  media.sound { file } -> { url, seconds }
//   media.samples { id, layer?, from, count, amount? } -> Float32Array, left and right in turn at 48 kHz; id may be a sound file, layer 'clean' too
//   says: media.progress { id, kind: 'proxy' | 'words' | 'fetch', value }, media.wordsProgress { id, progress }
//
// EXPORT
//   export.start { kind, options?, range?: { from, to }, fps?, frames?, width?, height?, sound?, path, clear?, plain? } -> { job, width, height, fps, step, from, to, frames }
//       kind is the word on the button ('YouTube', 'Short', 'Draft', 'Custom', 'GIF', 'Sound Only'). `plain` writes width by height as asked, sound untouched.
//   export.frame { job, rgba }           top row first, not premultiplied; answers when there is room for the next
//   export.audio { job, wav, headroom? } a WAV, or parts of 48 kHz stereo Float32Array in order
//   export.finish { job } -> { path, name, loudness, warnings };  export.cancel { job }
//   source.open { id, from, fps, w, h, layer? } -> { reader }   `from` is a frame counted at `fps`
//   source.next { reader } -> Uint8Array rgba | null;  source.close { reader }
//
// THE REST
//   record.sources {} -> [{ id, name, screen, picture: data url }];  record.start { source, microphone, macSound, camera, zooms };  record.stop {}
//       says: record.state { on, seconds, trouble, saving };  record.done { screen, camera, mac, clicks }
//   settings.get { key? }, settings.set { key, value }
//   dialog.open { title?, extensions, multiple?, folders? } -> [path];  dialog.openText { extensions } -> { name, text } | null
//   dialog.save { title?, name, extensions | filters, data? } -> path | null  with `data` (text or bytes) it is written too;  dialog.copy { text }
//   window.minimize, maximize, close, fullscreen { on? }, state;  says: window.state { maximized, fullscreen, focused }
//   says: project.openFiles [path], the files Montart was opened with
const handlers = new Map()
let ipc = null, windows = () => [], trusted = () => false

/** Main modules offer something under `<area>.<verb>`. The function gets (args, event); args is the one value the page sent. */
export function handle(name, fn) {
  if (typeof name !== 'string' || !/^[a-z]+\.[A-Za-z]+$/.test(name)) throw new Error(`${name} is not a channel name`)
  if (typeof fn !== 'function') throw new Error(`${name} needs a function`)
  if (handlers.has(name)) throw new Error(`${name} is offered twice`)
  handlers.set(name, fn)
}
export const names = () => [...handlers.keys()].sort()

/** Reads what the page sent: an object with these names, an array in this order, or only the first value. */
export function take(args, ...keys) {
  if (args === undefined || args === null) return {}
  if (Array.isArray(args) && !(keys[0]?.endsWith('s') && args.every(a => typeof a === 'string'))) return Object.fromEntries(keys.map((k, i) => [k, args[i]]))
  if (typeof args === 'object' && !Array.isArray(args) && !ArrayBuffer.isView(args) && keys.some(k => k in args)) return args
  return { [keys[0]]: args }
}

/** What a person reads. The first letter is made large, as EditError does on the Mac. */
export function words(error) {
  const text = String(error?.errorDescription ?? error?.message ?? error ?? 'something went wrong')
  return text.slice(0, 1).toUpperCase() + text.slice(1)
}

/** Calls a channel from inside main, without crossing to a page. Errors are thrown as they are. */
export async function call(name, args, event) {
  const fn = handlers.get(name)
  if (!fn) throw new Error(`Montart has no ${name}`)
  return await fn(args, event)
}
export async function answer(name, args, event) {
  try { return { value: await call(name, args, event) } } catch (error) { return { error: words(error), cancelled: error?.cancelled === true || error?.name === 'AbortError' || undefined } }
}

/** Tells every Montart window. */
export function send(name, value) {
  for (const w of windows()) { try { if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('montart:event', name, value) } catch {} }
}

/** `list` gives the windows that may listen, `check` says whether an event comes from one of them. */
export function connect(ipcMain, list, check) {
  ipc = ipcMain; windows = list; trusted = check
  ipc.handle('montart:invoke', (event, name, args) => trusted(event) ? answer(String(name), args, event) : { error: 'Not allowed' })
}
/** For tests. */
export function reset() { handlers.clear(); windows = () => []; trusted = () => false }
