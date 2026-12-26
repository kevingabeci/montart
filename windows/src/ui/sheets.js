// The export window with its checks, the sheet of all keys, and the score of a version.
import { MenuButton, Picker, Progress, Segmented, Slider, Toggle, clockText, drag, h, region, watch } from './dom.js'
import { BrandView } from './brand.js'
import { KEYS } from './keys.js'

/** The kinds of export, with the words under them. */
export const KINDS = [
  ['youtube', 'YouTube', 'Full size, high quality.'], ['short', 'Short', 'Tall 1080 by 1920, at most 3 minutes.'], ['draft', 'Draft', '720p, quick and small.'],
  ['custom', 'Custom', 'Your own shape, size and format.'], ['gif', 'GIF', 'A small moving picture without sound, at most 30 seconds.'], ['sound', 'Sound Only', 'Only what is heard, as M4A.'],
]
const SHAPES = [['film', 'As the Film', null], ['wide', '16:9', 16 / 9], ['tall', '9:16', 9 / 16], ['square', '1:1', 1], ['portrait', '4:5', 0.8], ['cinema', '21:9', 21 / 9]]
const SIZES = [[null, 'As the Film'], [2160, '4K'], [1440, '1440p'], [1080, '1080p'], [720, '720p'], [480, '480p']]
const CODECS = [['h264', 'H.264'], ['hevc', 'HEVC'], ['prores', 'ProRes 422']]
const FITS = [['follow', 'Follow the Person'], ['fixed', 'Fixed Place'], ['soft', 'Whole Picture']]
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))

const title = text => h('div', { class: 'sheet-title' }, text)
/** A plain button, as macOS gives one to a sheet. `main` is pressed by Enter. */
const Button = (text, run, { main = false, disabled = false } = {}) => h('button', { type: 'button', class: ['button', main && 'default'], disabled, onClick: run }, text)
const base = path => String(path ?? '').split(/[\\/]/).at(-1)

export function ExportSheet(model) {
  let kind = 'youtube', markedOnly = false
  const options = o => { model.exportOptions = { ...model.exportOptions, ...o } }
  const reshapes = () => kind === 'short' || (kind === 'custom' && model.exportOptions.shape !== 'film')
  const kinds = KINDS.map(([id, name]) => { const b = h('button', { type: 'button', class: 'chip export-kind', tabIndex: -1, onClick: () => { kind = id; model.exportResult = null; choose() } }, name); b.kind = id; return b })
  const blurb = h('div', { class: 'dim' }), more = h('div', { class: 'export-options' })
  function choose() {
    for (const b of kinds) { b.classList.toggle('solid', b.kind === kind); b.setAttribute('aria-pressed', b.kind === kind) }
    blurb.textContent = KINDS.find(k => k[0] === kind)[2] + (kind === 'gif' ? '' : ' Sound is set to -14 LUFS.')
    const o = model.exportOptions, own = []
    if (kind === 'custom') own.push(h('div', { class: 'export-pickers' },
      Picker('Shape', SHAPES, o.shape, shape => { options({ shape }); choose() }), Picker('Size', SIZES, o.side, side => options({ side })), Picker('Format', CODECS, o.codec, codec => options({ codec }))))
    if (reshapes()) {
      own.push(Segmented(FITS, o.fit, fit => { options({ fit }); choose() }, { label: 'What a new shape shows' }))
      own.push(o.fit === 'fixed' ? CropPicker(model, kind) : h('div', { class: 'dim' }, o.fit === 'follow' ? 'Montart finds the faces and keeps them in the picture, shot by shot.' : 'Nothing is cut off. The rest is filled with a soft copy of the picture.'))
    }
    // The crop picker watches the model, so the one before it has to let go.
    parts.show(own)
  }
  const parts = { gate: new EventTarget(), list: [], show(list) { this.list = list; this.gate.dispatchEvent(new CustomEvent('change', { detail: ['list'] })) } }
  more.append(region(parts.gate, ['list'], () => parts.list))

  const step = h('span'), bar = Progress(0)
  const progress = () => { const p = model.exportProgress; if (p === null) return; bar.show(p); step.textContent = `${model.exportStep}, ${Math.trunc(p * 100)} percent` }
  const running = new EventTarget()
  running.on = model.exportProgress !== null
  const go = Button('Export...', () => model.startExport(kind, markedOnly), { main: true })
  watch(model, ['exportProgress', 'shown'], () => {
    const on = model.exportProgress !== null
    go.disabled = on || !model.shown
    progress()
    if (on !== running.on) { running.on = on; running.dispatchEvent(new CustomEvent('change', { detail: ['on'] })) }
  })
  watch(model, ['exportStep'], progress)
  watch(model, ['exportResult'], () => running.dispatchEvent(new CustomEvent('change', { detail: ['on'] })))
  const work = region(running, ['on'], () => {
    const r = model.exportResult
    if (running.on) { progress(); return [h('div', { class: 'export-work' }, BrandView({ size: 56, mascot: true, busy: true }), bar), h('div', { class: 'row' }, step, h('span', { class: 'spacer' }), Button('Cancel Export', () => model.cancelExport()))] }
    if (!r) return null
    const path = r.path ?? r.url
    return [h('div', { class: 'export-work' }, BrandView({ size: 56, mascot: true, cheer: 1 }), h('span', {}, `Saved ${base(path)}.`)), ...(r.warnings ?? []).map(w => h('div', { class: 'yellow' }, w)),
      h('div', {}, Button('Show in File Explorer', () => model.api.invoke('project.reveal', { path }).catch(e => model.say(e))))]
  })
  choose()
  return h('div', { class: 'sheet-inside export-sheet' }, title('Export'), h('div', { class: 'kinds-grid' }, kinds), blurb, more,
    region(model, ['markIn', 'markOut'], () => model.mark ? Toggle('Only the marked stretch', markedOnly, on => { markedOnly = on }) : null),
    CheckBox(model), work,
    h('div', { class: 'row' }, MenuButton('More', () => [
      { label: 'Subtitles, SRT...', run: () => model.saveWords('srt') }, { label: 'Subtitles, VTT...', run: () => model.saveWords('vtt') },
      { label: 'Copy Chapters for YouTube', run: () => model.copyChapters(), disabled: !model.chapters.length }, { divider: true },
      { label: 'For Final Cut Pro or DaVinci Resolve...', run: () => model.saveWords('fcpxml') },
    ]), h('span', { class: 'spacer' }), Button('Close', () => { model.sheet = null }), go))
}

/** Drag the tall window over the picture to choose what a Short shows. */
function CropPicker(model, kind) {
  const size = model.current?.size ?? { width: 16, height: 9 }, width = 456, height = Math.min(300, width * size.height / Math.max(1, size.width))
  const ratio = kind === 'short' ? 9 / 16 : SHAPES.find(s => s[0] === model.exportOptions.shape)?.[2] ?? 1, shown = Math.min(width, height * ratio)
  const picture = h('canvas', { hidden: true }), frame = h('div', { class: 'crop-frame', style: { width: shown } })
  watch(model, ['crop'], () => { frame.style.left = `${Math.min(width - shown, Math.max(0, model.crop * width - shown / 2))}px` })
  watch(model, ['drawTick', 'viewing'], () => {
    const image = model.current && model.thumbs.image(model.current, model.sourceSeconds)
    if (!image) return
    picture.width = image.width; picture.height = image.height; picture.getContext('2d').drawImage(image, 0, 0); picture.hidden = false
  })
  return drag(h('div', { class: 'crop-picker', label: 'Part of the picture the Short shows', style: { width, height } }, picture, frame), { least: 0, start: p => { model.crop = clamp(p.x / width, 0, 1) }, move: p => { model.crop = clamp(p.x / width, 0, 1) } })
}

export function HelpSheet(model) {
  const column = groups => h('div', { class: 'help-column' }, groups.flatMap(g => [h('div', { class: 'help-group' }, g), ...KEYS.filter(k => k.group === g && k.keys !== null).map(k => h('div', { class: 'help-key' }, h('span', { class: 'help-keys' }, k.keys), h('span', { class: 'dim' }, k.what)))]))
  return h('div', { class: 'sheet-inside help-sheet' }, h('div', { class: 'row' }, title('All Keys'), h('span', { class: 'spacer' }), Button('Close', () => { model.sheet = null })),
    h('div', { class: 'help-columns' }, column(['Watch', 'Versions']), column(['Edit', 'Notes']), column(['Timeline'])))
}

export function ScoreSheet(model) {
  let old = null
  try { old = model.project?.book.score(model.viewing) ?? null } catch { /* starts from seven */ }
  let score = old?.score ?? 7
  const says = h('div', { class: 'score-now' }), line = h('input', { type: 'text', class: 'field', placeholder: 'One line about it', 'aria-label': 'One line about it', value: old?.note ?? '' })
  const show = v => { score = v; says.textContent = `${Math.trunc(v)} out of 10` }
  show(score)
  const save = (n, text) => { model.note(b => b.setScore(model.viewing, n, text)); model.sheet = null }
  return h('div', { class: 'sheet-inside score-sheet' }, title(`Score Version ${model.viewing.slice(1)}`), says, Slider({ min: 0, max: 10, step: 1, value: score, label: 'Score', onInput: show }), line,
    h('div', { class: 'row' }, Button('Clear', () => save(null, '')), h('span', { class: 'spacer' }), Button('Cancel', () => { model.sheet = null }), Button('Save', () => save(score, line.value), { main: true })))
}

/** The checks before an export, in the export sheet. */
export function CheckBox(model) {
  const known = () => model.problems !== null && model.checkedRev === model.state?.edit.rev
  const check = Button('Check', async () => { try { await model.checkFilm() } catch (e) { if (e?.name !== 'AbortError') model.say(e) } })
  const bar = Progress(0), busy = new EventTarget()
  busy.on = model.filmCheck !== null
  watch(model, ['filmCheck', 'shown'], () => {
    const on = model.filmCheck !== null
    check.disabled = on || !model.shown
    if (on) bar.show(model.filmCheck)
    if (on !== busy.on) { busy.on = on; busy.dispatchEvent(new CustomEvent('change', { detail: ['on'] })) }
  })
  const tell = () => busy.dispatchEvent(new CustomEvent('change', { detail: ['on'] }))
  watch(model, ['problems', 'checkedRev', 'state'], (_, e) => { if (e) tell() })
  const says = region(busy, ['on'], () => {
    if (busy.on) return [bar, h('span', { class: 'dim' }, 'Checking')]
    const n = known() ? model.problems.length : -1
    return [h('span', { class: n < 0 ? 'dim' : 'strong' }, n < 0 ? 'Not checked since the last edit.' : n === 0 ? 'All checks passed.' : `${n} ${n === 1 ? 'thing' : 'things'} to look at`), h('span', { class: 'spacer' })]
  })
  const found = region(busy, ['on'], () => {
    if (!known() || !model.problems.length) return null
    const fix = Button('Let Montazhier Fix These', () => { model.sheet = null; model.beginAsk(); model.agent.ask('Run the checks, fix what you can, and tell me what is left.') })
    if (model.agent) watch(model.agent, ['busy'], () => { fix.disabled = !!model.agent.busy })
    return [h('div', { class: 'problems scroll' }, model.problems.map(p => h('button', { type: 'button', class: 'plain problem', help: 'Go there', onClick: () => { model.sheet = null; model.seek(p.from) } },
      h('span', { class: 'coral numbers' }, clockText(p.from / model.fps)), h('span', {}, p.text)))), h('div', {}, fix)]
  })
  return h('div', { class: 'check-box' }, h('div', { class: 'row' }, says, check), found)
}
