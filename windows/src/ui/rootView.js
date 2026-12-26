import { Chip, h, MenuButton, contextMenu, mount, onCleanup, openPopover, openSheet, reduceMotion, region, svg, watch } from './dom.js'
import { BrandView, OpeningView } from './brand.js'
import { ControlsView, CompareBar, EditBar, StageView } from './stageView.js'
import { ExportSheet, HelpSheet, ScoreSheet } from './sheets.js'
import { FILE } from './keys.js'
import { AccountLine, AccountsView, Wordmark } from './accountsView.js'
import { RecordSheet } from './recorder.js'
import { SidePanel } from './sidePanel.js'
import { TimelinePanel } from './timeline.js'
import { StoryView } from './storyView.js'
import { StudioView } from './studioView.js'

const list = async ask => { try { return await ask() ?? [] } catch (e) { console.warn(e.message); return [] } }
/** The first screen, the cards or the animation page, or the editor. */
const placeOf = m => m.showStudio ? 'studio' : m.showStory ? 'story' : m.project ? 'editor' : 'welcome'

/** `playsOpening` is for the real window only: it also asks for accounts the first time. */
export function RootView(model, { playsOpening = false } = {}) {
  const root = h('div', { class: 'root' }), stage = h('div', { class: 'places' })
  const life = { ready: false, welcome: null }
  root.append(Glow(model), stage, Message(model))
  // Windows gives a window without a bar no buttons, unless it lays its own over the page.
  if (/Windows/.test(navigator.userAgent) && !navigator.windowControlsOverlay?.visible) { root.classList.add('draws-buttons'); document.body.append(WindowButtons(model, root)) }

  let now = null, place = null
  watch(model, ['showStudio', 'showStory', 'project'], () => {
    const next = placeOf(model)
    if (next === place) return
    const first = place === null
    place = next
    now?.dispose()
    life.welcome = null
    now = mount(stage, () => next === 'studio' ? StudioView(model, model.studio, model.agent) : next === 'story' ? StoryView(model, model.agent, model.accounts)
      : next === 'welcome' ? life.welcome = WelcomeView(model, { ready: life.ready }) : Editor(model))
    now.el.classList.add('place', ...(first ? [] : [next === 'welcome' ? 'from-near' : 'from-far']))
  })
  onCleanup(() => now?.dispose())

  // Sheets
  let sheet = null, shown = null
  watch(model, ['sheet'], () => {
    if (model.sheet === shown) return
    sheet?.close('swap'); sheet = null; shown = model.sheet
    const build = { export: ExportSheet, help: HelpSheet, score: ScoreSheet, record: m => RecordSheet(m, m.recorder) }[shown]
    if (build) sheet = openSheet(() => build(model), { onClose: why => { if (why !== 'swap') { sheet = null; shown = null; model.sheet = null } } })
  })
  let accounts = null
  watch(model, ['showAccounts'], () => {
    if (model.showAccounts && !accounts) accounts = openSheet(close => AccountsView(model, model.accounts, () => close()), { class: 'accounts-sheet', onClose: () => { accounts = null; model.showAccounts = false } })
    else if (!model.showAccounts) accounts?.close()
  })
  onCleanup(() => { sheet?.close('swap'); accounts?.close() })

  // The opening
  const begin = () => {
    life.ready = true
    life.welcome?.ready()
    if (playsOpening) Promise.resolve(model.accounts?.ready).then(() => { if (model.accounts && !model.accounts.welcomed) model.showAccounts = true })
  }
  const quick = playsOpening ? OpeningView.next() : null
  if (quick === null) begin()
  else { const opening = mount(root, () => OpeningView({ quick, done: () => { opening.el.classList.add('leaving'); setTimeout(() => opening.dispose(), 180); begin() } })); onCleanup(() => opening.dispose()) }

  Drops(model, root, life, () => place)
  return root
}

/** Minimise, maximise and close, as Windows 11 draws them. They stay above sheets, so that the window can always be closed. */
export function WindowButtons(model, root = document.body) {
  const glyph = d => svg('svg', { viewBox: '0 0 10 10', 'aria-hidden': 'true' }, svg('path', { d })), tell = name => () => model.api.invoke(`window.${name}`).catch(e => model.say(e))
  const one = (label, d, name) => h('button', { type: 'button', label, tabIndex: -1, onClick: tell(name) }, glyph(d))
  const middle = one('Maximise', 'M.5 .5h9v9h-9z', 'maximize'), el = h('div', { class: 'window-buttons' }, one('Minimise', 'M0 5.5h10', 'minimize'), middle, one('Close', 'M0 0l10 10M10 0l-10 10', 'close'))
  const show = s => {
    el.hidden = !!s.fullscreen; root.classList.toggle('draws-buttons', !s.fullscreen); el.classList.toggle('quiet', s.focused === false)
    middle.setAttribute('aria-label', s.maximized ? 'Restore' : 'Maximise')
    middle.replaceChildren(glyph(s.maximized ? 'M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2' : 'M.5 .5h9v9h-9z'))
    // Alt F4 or another way out of full screen leaves the large picture too.
    if (!s.fullscreen && model.theatre && s.fullscreen !== undefined && el.was) model.theatre = false
    el.was = !!s.fullscreen
  }
  const off = model.api.on('window.state', show)
  model.api.invoke('window.state').then(show, () => {})
  onCleanup(() => { off?.(); el.remove() })
  return el
}

/** Files held over the window or dropped on it. */
function Drops(model, root, life, place) {
  const frame = h('div', { class: 'drop-frame', hidden: true })
  root.append(frame)
  let last = 0
  const files = e => e.dataTransfer?.types.includes('Files')
  const show = on => { if (frame.hidden === !on) return; frame.hidden = !on; life.welcome?.hungry(on) }
  const watchdog = setInterval(() => { if (!frame.hidden && performance.now() - last > 900) show(false) }, 300)
  const over = e => { if (!files(e)) return; if (e.defaultPrevented) { show(false); return } e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; last = performance.now(); show(true) }
  const out = e => { if (!e.relatedTarget) show(false) }
  const drop = async e => {
    show(false)
    if (!files(e) || e.defaultPrevented) return
    e.preventDefault()
    const asVersion = e.altKey, folders = [...e.dataTransfer.items].some(i => i.webkitGetAsEntry?.()?.isDirectory)
    const paths = [...e.dataTransfer.files].map(f => model.pathOf(f)).filter(Boolean)
    if (!paths.length) return
    // On the first screen the bird swallows it before the editor comes in.
    if (place() === 'welcome' && !reduceMotion()) { life.welcome?.gulp(); await new Promise(done => setTimeout(done, 520)) }
    // On an open film, files join it. Another project still opens as its own.
    if (model.showStudio) model.studio.add(paths)
    else if (place() === 'editor' && !asVersion && !folders) await model.take(paths)
    else await model.open(paths, asVersion)
  }
  addEventListener('dragenter', over); addEventListener('dragover', over); addEventListener('dragleave', out); addEventListener('drop', drop)
  onCleanup(() => { clearInterval(watchdog); removeEventListener('dragenter', over); removeEventListener('dragover', over); removeEventListener('dragleave', out); removeEventListener('drop', drop) })
}

/** The film's own colours, soft, behind the top of the window. */
function Glow(model) {
  const pair = [0, 1].map(() => h('canvas', { width: 96, height: 54 })), el = h('div', { class: 'glow', 'aria-hidden': 'true' }, pair)
  let on = 0
  watch(model, ['glow', 'theatre', 'showStory', 'showStudio'], (_, e) => {
    el.hidden = !model.glow || model.theatre || model.showStory || model.showStudio
    if (!model.glow || (e && !e.detail.includes('glow'))) return
    on = 1 - on
    const c = pair[on].getContext('2d')
    c.clearRect(0, 0, 96, 54); c.drawImage(model.glow, 0, 0, 96, 54)
    // The new one comes in over the old one.
    pair[on].style.zIndex = 1; pair[1 - on].style.zIndex = 0
    pair[on].getAnimations().forEach(a => a.cancel())
    if (!reduceMotion()) pair[on].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, easing: 'ease-in-out' })
  })
  return el
}
function Message(model) {
  const el = h('div', { class: 'message panel', role: 'status', 'aria-live': 'polite' })
  watch(model, ['message'], () => { if (model.message) el.textContent = model.message; el.classList.toggle('shown', !!model.message) })
  return el
}

function Editor(model) {
  const top = TopBar(model), side = h('div', { class: 'side' }, SidePanel(model)), bar = h('div', { class: 'edit-bar-place' }, EditBar(model)), lanes = h('div', { class: 'timeline-place panel' }, TimelinePanel(model))
  const under = h('div', { class: 'under' }, bar, lanes, region(model, ['compare', 'theatre', 'project', 'viewing'], () => model.compare !== null && !model.theatre ? h('div', { class: 'compare-place panel' }, CompareBar(model, model.clock)) : null))
  const el = h('div', { class: 'editor' }, top, h('div', { class: 'middle' }, StageView(model, model.clock), side), h('div', { class: 'controls-place' }, ControlsView(model, model.clock)), under)
  watch(model, ['theatre', 'side', 'compare'], () => {
    top.hidden = model.theatre
    side.classList.toggle('away', model.theatre || !model.side)
    side.inert = model.theatre || !model.side
    bar.hidden = lanes.hidden = model.theatre || model.compare !== null
    el.classList.toggle('theatre', model.theatre)
  })
  return el
}

export function WelcomeView(model, { ready = true } = {}) {
  const bird = BrandView({ size: 210, mascot: true }), light = h('div', { class: 'welcome-light', 'aria-hidden': 'true' })
  const line = h('div', { class: 'welcome-line' }), els = h('div', { class: 'welcome-list arrive', style: { '--turn': 5 } })
  let hungry = false, sleepy = false, touched = Date.now(), shown = false
  const text = () => { line.textContent = hungry ? "Drop it. I'm ready." : 'Drop a video here to watch it, leave notes and edit it.' }
  text()
  const el = h('div', { class: 'welcome', onPointermove: e => {
    touched = Date.now(); if (sleepy) { sleepy = false; bird.show({ sleepy }) }
    look((e.clientX / Math.max(1, innerWidth) - 0.5) * 2, (e.clientY / Math.max(1, innerHeight) - 0.35) * 2)
  }, onPointerleave: () => look(0, 0) },
    h('div', { class: 'title-drag' }),
    h('div', { class: 'welcome-bird' }, light, bird),
    h('div', { class: 'welcome-name arrive', style: { '--turn': 0 } }, 'Montart'),
    h('div', { class: 'arrive', style: { '--turn': 1 } }, line),
    h('div', { class: 'welcome-buttons arrive', style: { '--turn': 2 } },
      Chip('Open a Video', () => model.openPanel(), { solid: true, height: 34 }),
      Chip('New Video', () => model.newScript(), { on: true, height: 34, help: 'Say what it should be, and Montart makes it' }),
      Chip('Record', () => model.beginRecording(), { on: true, height: 34 })),
    h('div', { class: 'arrive', style: { '--turn': 3 } }, AccountLine(model, model.accounts)),
    h('div', { class: 'welcome-note arrive', style: { '--turn': 4 } }, 'Your videos stay on this PC. Montazhier gets the words and pictures it needs, and ElevenLabs the text to speak.'),
    els)
  function look(x, y) { bird.show({ look: { x, y } }); light.style.setProperty('--x', `${x * 14}px`); light.style.setProperty('--y', `${y * 10}px`) }

  let gone = false, round = 0
  const fill = async () => {
    const mine = ++round, [drafts, scripts] = await Promise.all([list(() => model.library?.drafts()), list(() => model.library?.scripts(null))])
    if (gone || mine !== round) return
    const row = (name, run) => Chip(h('span', { class: 'one-line' }, name), run, { height: 30 })
    els.replaceChildren(
      ...drafts.slice(0, 3).map(d => row(`${d.story.title}, not finished`, () => model.openStory(d))),
      ...scripts.filter(d => !model.projects.some(p => p.id === d.id)).slice(0, 3).map(d => row(`${d.name}, not finished`, () => model.openScript(d))),
      ...model.projects.slice(0, 5).map(p => row(p.name, () => model.select(p))))
    els.hidden = !els.childElementCount
  }
  watch(model, ['projects'], fill)
  // Left alone for half a minute, the bird nods off until the pointer comes back.
  const nod = setInterval(() => { if (shown && !sleepy && !hungry && Date.now() - touched > 30000) { sleepy = true; bird.show({ sleepy }) } }, 2000)
  onCleanup(() => { gone = true; clearInterval(nod) })

  el.ready = () => { if (shown) return; shown = true; touched = Date.now(); el.classList.add('shown'); bird.wave() }
  el.hungry = on => { hungry = on; sleepy = false; touched = Date.now(); el.classList.toggle('hungry', on); bird.show({ hungry, sleepy }); text() }
  el.gulp = () => bird.gulp()
  if (ready) requestAnimationFrame(() => requestAnimationFrame(() => el.ready()))
  return el
}

const format = d => String(d)
const scoreOf = (model, id) => { try { return model.project?.book.score(id) ?? null } catch { return null } }

export function TopBar(model) {
  const title = v => { const s = scoreOf(model, v.id); return `${v.id === model.viewing ? 'Showing ' : ''}Version ${v.id.slice(1)}: ${v.label}${s ? `, ${format(s.score)} out of 10` : ''}` }
  const name = region(model, ['project', 'viewing', 'notes', 'state'], () => {
    const p = model.project, v = model.current
    if (!p) return null
    const s = v && scoreOf(model, model.viewing)
    return [h('span', { class: 'strong one-line' }, p.ref.name), v && MenuButton(`Version ${v.id.slice(1)}${s ? `, ${format(s.score)}/10` : ''}`, () => [
      ...p.versions.map(x => ({ label: title(x), run: () => model.view(x.id) })),
      { divider: true },
      !p.ref.folder && { label: 'Add Version...', run: () => model.openPanel(true) },
      { label: 'Score This Version...', run: () => { model.sheet = 'score' } },
      { label: 'Check Fixes (Y)', run: () => model.toggleCheck() },
      model.state && model.state.edit.base !== v.id && { label: 'Edit This Version', run: () => model.startEditingThisVersion() },
    ], { plain: true, class: 'dim' })]
  }, { class: 'top-title' })

  const opens = (label, build) => { const b = Chip(label, () => { b.classList.add('on'); openPopover(b, build, { onClose: () => b.classList.remove('on') }) }, { focusable: false }); return b }
  const compare = Chip('Compare', () => model.toggleCompare(), { focusable: false })
  watch(model, ['compare'], () => compare.classList.toggle('on', model.compare !== null))
  // A film made from an animation goes back to it.
  const script = h('div', { class: 'region' })
  let round = 0
  watch(model, ['project', 'showStudio'], async () => {
    const mine = ++round, id = model.project?.ref.id, d = id ? await Promise.resolve(model.library?.script?.(id)).catch(() => null) : null
    if (mine === round) script.replaceChildren(...(d ? [Chip('Animation', async () => model.openScript(await model.library.script(id) ?? d), { help: 'Change the animation this film was made from', focusable: false })] : []))
  })
  onCleanup(() => { round = -1 })
  return h('div', { class: 'top-bar' },
    h('div', { class: 'top-left' }, Wordmark(model), MenuButton('File', () => FILE.map(f => ({ label: f.label, run: () => f.run(model) })))),
    name,
    h('div', { class: 'top-right' },
      opens('Open', close => FilmsList(model, close)),
      region(model, ['draftStory'], () => model.draftStory ? Chip('Cards', () => { model.pause(); model.showStory = true }, { help: 'The story cards this film was made from', focusable: false }) : null),
      script, compare, opens('History', () => HistoryList(model)),
      Chip('Export', () => { model.sheet = 'export' }, { solid: true, focusable: false })))
}

export function HistoryList(model) {
  return region(model, ['state', 'compare', 'proposalPreview'], () => {
    const s = model.state
    return [
      h('div', { class: 'row' }, h('span', { class: 'popover-title' }, 'History'), h('span', { class: 'spacer' }),
        Chip('Undo', () => model.undo(-1), { disabled: !s?.canUndo }), Chip('Redo', () => model.undo(1), { disabled: !s?.canRedo })),
      s?.history.length ? h('div', { class: 'history-steps scroll' }, s.history.map((step, i) =>
        h('div', { class: ['history-step', i >= s.cursor && 'undone'] }, h('span', {}, step.label), h('span', { class: 'spacer' }), h('span', { class: 'dim numbers' }, plainDate(step.at)))).reverse())
        : h('div', { class: 'dim' }, 'No edits yet.'),
    ]
  }, { class: 'history' })
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 26 Dec, 18:05 */
export function plainDate(iso) {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Every project, and the way to a new one, under Open in the top bar. */
export function FilmsList(model, done) {
  return h('div', { class: 'films' },
    h('div', { class: 'row' }, h('span', { class: 'popover-title' }, 'Your Videos'), h('span', { class: 'spacer' }),
      Chip('New Video', () => { done(); model.newScript() }, { height: 30 }), Chip('Open a Video', () => { done(); model.openPanel() }, { height: 30, symbol: 'plus' })),
    region(model, ['projects', 'project'], () => model.projects.map(p => FilmRow(model, p, done)), { class: 'films-grid' }))
}
function FilmRow(model, ref, done) {
  const on = model.project?.ref.id === ref.id, picture = h('canvas', { hidden: true })
  watch(model, ['posters'], () => {
    const p = model.posters[ref.id]
    if (!p || !picture.hidden) return
    picture.width = p.width; picture.height = p.height; picture.getContext('2d').drawImage(p, 0, 0); picture.hidden = false
  })
  model.loadPoster(ref)
  return contextMenu(h('button', { type: 'button', class: ['film-tile', on && 'on'], help: ref.name, onClick: () => { done(); model.select(ref) } }, h('span', { class: 'film-picture' }, picture), h('span', { class: 'film-name one-line' }, ref.name)),
    () => [{ label: 'Remove From Montart', run: () => model.removeProject(ref) }])
}
