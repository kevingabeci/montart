import { TEXT_STYLES } from '../core/edl.js'
import { NOTE_ACTIONS, NOTE_KINDS } from '../core/notes.js'
import { Story } from '../core/story.js'
import { capital } from '../core/text.js'
import { CAPTION_LOOKS, TEXT_LOOKS } from '../core/words.js'
import { Chip, IconButton, MenuButton, Picker, Progress, Segmented, Slider, Toggle, clockText, h, mount, onCleanup, svg, watch } from './dom.js'
import { HelperPanel } from './helperPanel.js'
import { ColorPicker, Dim, Divider, Frame, MediaPanel, SOUNDS, Stepper, area, locked } from './mediaBin.js'
import { TABS } from './model.js'
import { VoicePicker } from './storyView.js'
import { WordsPanel } from './wordsPanel.js'

export function SidePanel(model) {
  const glide = h('span', { class: 'tab-glide' }), row = h('div', { class: 'tab-row', role: 'tablist' }, glide)
  const buttons = TABS.map(([key, name]) => { const b = Chip(name, () => { model.tab = key }, { side: 6, glides: true, focusable: false }); b.setAttribute('role', 'tab'); b.dataset.tab = key; row.append(b); return b })
  const inside = h('div', { class: 'tab-place' })
  const views = {
    helper: () => HelperPanel(model, model.accounts, model.agent, model.style), notes: () => NotesPanel(model), media: () => MediaPanel(model),
    words: () => WordsPanel(model), sound: () => SoundPanel(model), text: () => TextPanel(model),
  }
  // The selected state slides between the buttons.
  const slide = () => {
    const b = buttons.find((b) => b.dataset.tab === model.tab)
    if (b?.offsetWidth) Object.assign(glide.style, { transform: `translateX(${b.offsetLeft}px)`, width: `${b.offsetWidth}px`, opacity: 1 })
  }
  let shown = null
  onCleanup(() => shown?.dispose())
  watch(model, ['tab'], () => {
    for (const b of buttons) { const on = b.dataset.tab === model.tab; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)) }
    slide()
    shown?.dispose()
    shown = mount(inside, views[model.tab] ?? views.notes)
  })
  const size = new ResizeObserver(slide)
  size.observe(row); onCleanup(() => size.disconnect())
  return h('div', { class: 'side-panel panel' }, row, inside)
}

const Small = (label, on, run, o = {}) => h('button', { type: 'button', class: ['small', on && 'on'], disabled: !!o.disabled, help: o.help, 'aria-pressed': o.pressed, onClick: run }, label)
/** Runs `go` for Enter, as onSubmit does. */
const onEnter = (go) => (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopPropagation(); go(e.currentTarget) } }

// Notes

export function NotesPanel(model) {
  // What is being typed in a note's own fields outlives a new drawing of the list.
  const typed = new Map(), of = (id) => { if (!typed.has(id)) typed.set(id, { reply: '', editing: null }); return typed.get(id) }
  const list = h('div', { class: 'note-list' },
    area(model, () => [model.state?.edit.proposals, model.proposalPreview], () => (model.state?.edit.proposals ?? []).map((p) => SuggestionCard(model, p))),
    area(model, () => [model.checking, model.checkIndex, model.notes, model.viewing, model.media], () => model.checking ? CheckCard(model) : []),
    area(model, () => [model.notes, model.viewing, model.shown, model.selectedNote, model.media, model.checking], () => {
      const all = model.shownNotes
      if (all.length) return all.map((n) => NoteRow(model, n, of(n.id)))
      return model.checking ? [] : h('div', { class: 'dim note-none' }, 'Press C to write a note at this moment.')
    }))

  const draft = h('textarea', { class: 'note-draft', rows: 1, placeholder: 'Write a note (C)', label: 'Write a note', value: model.draft,
    onInput: () => { model.draft = draft.value }, onFocus: () => { if (!model.composing) model.beginNote() }, onKeydown: onEnter(() => { model.submitNote(); draft.blur() }) })
  watch(model, ['draft'], () => { if (draft.value !== model.draft) draft.value = model.draft })
  const chips = (names, field) => h('div', { class: 'note-chips' }, names.map((k) => Small(capital(k), model[field] === k, () => { model[field] = model[field] === k ? null : k }, { pressed: String(model[field] === k) })))
  const composer = h('div', { class: 'note-composer' },
    area(model, () => [model.composing, model.markIn, model.markOut, model.composing && model.shown, model.draftKind, model.draftAction], () => {
      if (!model.composing) return []
      const m = model.mark, when = h('div', { class: 'note-when' })
      watch(model.clock, ['frame'], () => { when.textContent = m ? `From ${clockText(m.from / model.fps)} to ${clockText(m.to / model.fps)}` : `At ${clockText(model.frame / model.fps)}` })
      return [when, chips(NOTE_KINDS, 'draftKind'), chips(NOTE_ACTIONS, 'draftAction')]
    }),
    draft,
    area(model, () => [model.composing, !model.draft.trim() && !model.drawing.length], () => model.composing ? h('div', { class: 'note-buttons' },
      Small('Cancel', false, () => { model.cancelDraft(); draft.blur() }),
      Small('Add Note', true, () => { model.submitNote(); draft.blur() }, { disabled: !model.draft.trim() && !model.drawing.length, help: 'Add Note (Enter)' })) : []))
  const focus = () => draft.focus({ preventScroll: true })
  model.focusNote = focus
  onCleanup(() => { if (model.focusNote === focus) model.focusNote = () => {} })
  if (model.composing) queueMicrotask(focus)
  return h('div', { class: 'notes-panel' }, h('div', { class: 'tab-scroll' }, list), composer)
}

export function NoteRow(model, note, own = { reply: '', editing: null }) {
  const on = model.selectedNote === note.id, at = model.editedFrame(note), m = model.media[note.version] ?? model.current
  const row = h('div', { class: ['note-row', on && 'on'], onClick: (e) => { if (!e.target.closest('button, input, textarea')) model.selectNote(note) } },
    h('div', { class: 'note-head' },
      h('div', { class: 'note-thumb' }, m && Frame(model, m.url, note.at, 'cover')),
      h('div', { class: 'note-words' },
        h('div', { class: 'note-line' }, h('span', { class: 'note-time numbers' }, clockText(at != null ? at / model.fps : note.at)),
          at == null && h('span', { class: 'dim' }, 'Cut Out'),
          note.status !== 'open' && h('span', { class: note.status === 'fixed' ? 'green' : 'yellow' }, capital(note.status))),
        h('div', { class: ['note-text', !on && 'short'] }, note.text))))
  if (!on) return row
  const status = (s) => model.note((b) => b.setStatus(note.id, s, model.viewing))
  const details = h('div', { class: 'note-details' })
  const draw = () => {
    const edit = own.editing !== null && h('textarea', { name: `edit-${note.id}`, rows: 1, label: 'Note', placeholder: 'Note', value: own.editing, onInput: (e) => { own.editing = e.target.value }, onKeydown: onEnter(() => { const t = own.editing; own.editing = null; model.note((b) => b.update(note.id, t)); if (details.isConnected) draw() }) })
    details.replaceChildren(...[
      (note.kind != null || note.action != null) && h('div', { class: 'dim' }, [note.kind, note.action].filter((x) => x != null).map(capital).join(', ')),
      ...note.replies.map((r) => h('div', { class: 'dim' }, `${r.by === 'agent' ? 'Agent' : 'You'}: ${r.text}`)),
      edit,
      h('input', { type: 'text', name: `reply-${note.id}`, placeholder: 'Reply', label: 'Reply', value: own.reply, onInput: (e) => { own.reply = e.target.value }, onKeydown: onEnter((field) => { const t = own.reply; own.reply = ''; field.value = ''; model.note((b) => b.reply(note.id, t)) }) }),
      h('div', { class: 'line note-actions' },
        Chip(note.status === 'working' ? 'Open' : 'Working', () => status(note.status === 'working' ? 'open' : 'working'), { height: 26 }),
        Chip(note.status === 'fixed' ? 'Reopen' : 'Fixed', () => status(note.status === 'fixed' ? 'open' : 'fixed'), { height: 26 }),
        Chip('Edit', () => { own.editing = note.text; draw(); details.querySelector('textarea')?.focus() }, { height: 26 }),
        (model.project?.ref.folder !== true || note.via === 'kgr') && Chip('Delete', () => model.note((b) => b.remove(note.id)), { height: 26 })),
    ].filter(Boolean))
  }
  draw()
  row.append(details)
  return row
}

export function SuggestionCard(model, proposal) {
  return h('div', { class: 'suggestion-card' }, h('b', { class: 'coral' }, 'Suggestion'), h('div', {}, proposal.text),
    h('div', { class: 'line note-actions' },
      Chip('Preview', () => model.preview(proposal.id), { on: model.proposalPreview === proposal.id, height: 26 }),
      Chip('Accept', () => model.answer(proposal.id, true), { solid: true, height: 26 }),
      Chip('Turn Down', () => model.answer(proposal.id, false), { height: 26 })))
}

/** The same moment before and after, for each note marked fixed in this version. */
export function CheckCard(model) {
  const note = model.fixes[model.checkIndex]
  if (!note) return []
  const why = h('input', { type: 'text', name: `why-${note.id}`, placeholder: 'What is still wrong (optional)', label: 'What is still wrong' })
  const side = (title, version) => { const m = model.media[version]; return h('div', { class: 'check-side' }, h('div', { class: 'check-picture', style: { aspectRatio: m ? `${m.size.width} / ${Math.max(1, m.size.height)}` : undefined } }, m && Frame(model, m.url, note.at)), h('span', { class: 'dim' }, title)) }
  return h('div', { class: 'check-card' }, h('b', {}, `Check Fixes, ${model.checkIndex + 1} of ${model.fixes.length}`), h('div', {}, note.text),
    h('div', { class: 'check-sides' }, side('Before', note.version), side('After', model.viewing)), why,
    h('div', { class: 'line note-actions' }, Chip('Looks Good (G)', () => model.judge(true), { solid: true, height: 26 }), Chip('Still Wrong (W)', () => model.judge(false, why.value), { on: true, height: 26 })))
}

// Sound

const PanelInside = (model, ...parts) => h('div', { class: 'tab-scroll' }, locked(model, h('div', { class: 'tab-inside' }, ...parts)))
/** A slider of decibels whose number follows it while it moves. `change` gets the value it is let go at. */
function DbSlider(number, now, min, label, change) {
  number.textContent = `${Math.trunc(now)} dB`
  return Slider({ min, max: 12, value: now, label, onInput: (v) => { number.textContent = `${Math.trunc(v)} dB` }, onChange: change })
}

export function SoundPanel(model) {
  const el = PanelInside(model,
    area(model, () => [model.shown?.clean ?? null, model.cleaning, !!model.shown], () => model.shown ? [CleanControls(model, model.shown.clean), Divider()] : []),
    AddedSounds(model), Divider(),
    area(model, () => [model.shown, model.solo, model.current], () => { const e = model.shown; return e ? model.layers.map((l) => LayerControls(model, e, l)) : [] }),
    Divider(),
    area(model, () => [model.shown, model.current], () => {
      const e = model.shown
      if (!e) return []
      return [
        model.layers.includes('music') || e.sounds.some((s) => s.kind === 'music') ? [
          Toggle('Music Under Voice', e.duck != null, (on) => model.duck(on, e.duck?.db ?? -8)),
          e.duck != null && Picker('Turn Down By', [-4, -8, -12, -18].map((d) => [d, `${d} dB`]), e.duck.db, (d) => model.duck(true, d)),
          Toggle('Keep Music Going Under Cuts', e.musicRuns, (on) => model.musicRuns(on)),
        ] : Dim('This video has one sound layer, so there is no separate music to duck.'),
        Dim('Volume above 0 dB is heard in the export.'),
      ]
    }))
  el.firstChild.classList.add('sound-panel')
  return el
}

/** Noise and echo off the voice, with one switch. */
export function CleanControls(model, amount) {
  return h('div', { class: 'column clean-controls' },
    h('div', { class: 'line' }, Toggle('Clean Voice', amount != null, (on) => model.setClean(on ? 0.85 : null), { class: 'side-bold' }), h('span', { class: 'spacer' }), model.cleaning && [Progress(), h('span', { class: 'dim' }, 'Cleaning')]),
    amount != null && Slider({ min: 0.1, max: 1, value: amount, label: 'How much noise is taken off', onChange: (v) => model.setClean(Math.round(v * 20) / 20) }),
    Dim('Takes noise and echo off the voice, on this PC.'))
}

const blank = (s) => !s.trim()
const plain = (n) => String(Number(n.toPrecision(6)))
/** Music, effects and spoken lines laid over the film. */
export function AddedSounds(model) {
  const { accounts } = model
  let kind = 'music', speaker = Story.george
  const NAMES = { music: 'Calm piano, slow, hopeful', fx: 'A door creaks open', voice: 'Words to speak' }
  const text = h('textarea', { class: 'sound-words', rows: 1, placeholder: NAMES.music, label: 'What it should sound like', onInput: () => able() })
  const change = (id, more) => model.edit({ op: 'sound', id, ...more })
  const add = async (file = null) => {
    try { await model.addSound(kind, text.value, { file, speaker }); if (file === null) { text.value = ''; able() } } catch (error) { if (error?.name !== 'AbortError') model.say(error) }
    if (file === null) await accounts?.refresh?.()
  }
  const choose = async () => {
    try { const [path] = await model.api.invoke('dialog.open', { extensions: SOUNDS }) ?? []; if (path) await add(path) } catch (error) { model.say(error) }
  }
  const voice = h('div', { class: 'area' })
  const voices = () => voice.replaceChildren(...(kind === 'voice' && accounts ? [VoicePicker(accounts, false, speaker, (v) => { speaker = v })] : []))
  if (accounts) watch(accounts, ['voices', '*'], voices)
  const buttons = area(model, () => [model.makingSound], () => h('div', { class: 'line sound-buttons' },
    Chip(model.makingSound ? 'Making It' : { music: 'Make Music', fx: 'Make Effect', voice: 'Speak It' }[kind], () => add(), { solid: true, class: 'sound-make', disabled: model.makingSound || blank(text.value) }),
    Chip('Choose a File', choose, { on: true, disabled: model.makingSound }),
    model.makingSound && Progress()))
  const able = () => { const b = buttons.querySelector('.sound-make'); if (b) b.disabled = model.makingSound || blank(text.value) }
  const hint = area(model, () => [model.shown?.sounds], () => Dim((kind === 'music' ? model.shown?.sounds.some((s) => s.kind === 'music') ? 'Plays together with the music below. Remove that one to replace it.' : 'Plays under the whole film.' : 'Starts at the playhead.') + ' Making a sound uses ElevenLabs credits.'))
  const fade = (name, now, usual, fps, set) => MenuButton(`${name} ${plain(now != null ? Math.round(now / fps * 10) / 10 : usual)}s`, [0, 0.5, 1, 2, 3, 5].map((v) => ({ label: `${v}s`, run: () => set(Math.round(v * fps)) })), { plain: true, class: 'fade-menu' })
  const list = area(model, () => [model.shown], () => {
    const e = model.shown
    return (e?.sounds ?? []).map((s) => {
      const at = e.anchorAt(s.clip, s.f), away = IconButton('xmark', 'Remove this sound', () => change(s.id, { remove: true }))
      if (at == null) return h('div', { class: 'line tight' }, h('span', { class: 'dim sound-lost' }, `${s.name}, in a part that is trimmed away`), h('span', { class: 'spacer' }), away)
      const number = h('span', { class: 'dim numbers' })
      return h('div', { class: 'sound-item' },
        h('div', { class: 'line tight' }, Chip(clockText(at / e.fps), () => model.seek(at), { height: 24 }), h('span', { class: 'one-line', help: s.name }, s.name), h('span', { class: 'spacer' }), number, away),
        DbSlider(number, s.db, -40, `${s.name} volume`, (v) => change(s.id, { db: Math.round(v) })),
        h('div', { class: 'line' }, fade('Fade In', s.fadeIn, s.kind === 'music' ? 0.4 : 0, e.fps, (v) => change(s.id, { fadeIn: v })), fade('Fade Out', s.fadeOut, s.kind === 'music' ? 1.5 : 0, e.fps, (v) => change(s.id, { fadeOut: v }))))
    })
  })
  return h('div', { class: 'added-sounds' }, h('b', {}, 'Add Sound'),
    Segmented([['music', 'Music'], ['fx', 'Effect'], ['voice', 'Voice']], kind, (v) => { kind = v; text.placeholder = NAMES[v]; voices(); buttons.refresh(); hint.refresh() }, { label: 'Kind of sound' }),
    text, voice, buttons, hint, list)
}

export function LayerControls(model, edit, layer) {
  const state = edit.layers[layer], name = model.layerName(layer), number = h('span', { class: 'dim numbers' }), bar = h('span', {})
  const level = () => {
    const s = edit.toSource(model.frame), pk = s && model.peaks[`${s.src}/${layer}`], i = s ? Math.trunc(s.f / edit.fps * 100) : -1
    const v = pk && i >= 0 && i < pk.length ? pk[i] * 10 ** (Math.max(-60, edit.gain(layer, model.frame)) / 20) : 0
    bar.style.width = `${Math.min(1, v) * 100}%`; bar.classList.toggle('loud', v > 1)
  }
  watch(model.clock, ['frame'], level); watch(model, ['peaks'], level)
  return h('div', { class: 'layer-controls' },
    h('div', { class: 'line tight' }, h('b', {}, name), h('span', { class: 'spacer' }), number,
      Chip('Solo', () => model.toggleSolo(layer), { on: model.solo === layer, height: 24 }), Chip('Mute', () => model.layer(layer, { mute: !state.mute }), { on: state.mute, height: 24 })),
    DbSlider(number, state.db, -30, `${name} volume`, (v) => model.layer(layer, { db: v })),
    h('div', { class: 'meter', 'aria-hidden': true }, bar),
    Chip('Add Volume Point Here', () => model.addPoint(layer, 0), { height: 24, class: 'hug' }),
    edit.points.filter((p) => p.layer === layer).map((p) => {
      const at = edit.anchorAt(p.clip, p.f)
      return at != null && h('div', { class: 'line tight' }, Chip(clockText(at / edit.fps), () => model.seek(at), { height: 24 }),
        Stepper(`${Math.trunc(p.db)} dB`, p.db, { min: -40, max: 12, step: 2 }, (v) => model.edit({ op: 'point', id: p.id, db: v })),
        h('span', { class: 'spacer' }), IconButton('xmark', 'Remove this point', () => model.removePoint(p.id)))
    }))
}

// Text

export function TextPanel(model) {
  let style = 'title'
  const text = h('input', { type: 'text', placeholder: 'Text to show', label: 'Text to show', onInput: () => { add.disabled = blank(text.value) } })
  const add = Chip('Add at the Playhead', () => { model.addText(text.value, style); text.value = ''; add.disabled = true }, { solid: true, disabled: true, class: 'hug' })
  const el = PanelInside(model, text,
    h('div', { class: 'picker-row' }, h('span', {}, 'Style'), Segmented(TEXT_STYLES.map((s) => [s, TEXT_LOOKS[s].name]), style, (v) => { style = v }, { label: 'Style', class: 'grow' })), add,
    area(model, () => [model.shown], () => {
      const e = model.shown
      return e ? [e.texts.map((t) => TextRow(model, t, e.anchorAt(t.clip, t.f), e.fps)), e.texts.length > 0 && Dim('Drag a text on the picture to move it.'), Divider()] : []
    }),
    area(model, () => [model.shown, model.words[model.viewing] == null], () => {
      const e = model.shown
      return e ? [Toggle('Captions', e.captions.on, (on) => model.captions({ on })),
        e.captions.on && [CaptionControls(model, e.captions), model.words[model.viewing] == null && [Dim('Captions need the words of this video.'), Chip('Go to Words', () => { model.tab = 'words' }, { on: true, class: 'hug' })]]] : []
    }))
  el.firstChild.classList.add('text-panel')
  return el
}

/** How the captions look, each style shown as it reads. */
export function CaptionControls(model, look) {
  const own = CAPTION_LOOKS[look.style], set = (k, v) => model.edit({ op: 'captions', [k]: v })
  const slider = (name, key, min, max, now) => h('div', { class: 'named-slider caption-slider' }, h('span', { class: 'dim' }, name), Slider({ min, max, value: now, label: name, onChange: (v) => set(key, Math.round(v * 100) / 100) }))
  const color = look.color ?? (own.follow == null ? '#ffffff' : own.follow === 'box' ? '#ff6a5c' : '#ffd84d')
  return h('div', { class: 'caption-controls' },
    h('div', { class: 'caption-grid' }, ['pop', 'karaoke', 'glow', 'word', 'phrase', 'plain'].map((s) => {
      const l = CAPTION_LOOKS[s], weight = l.weight >= 800 ? 900 : l.weight >= 600 ? 700 : 400
      return h('button', { type: 'button', class: ['caption-look', look.style === s && 'on'], help: l.name, label: l.name, 'aria-pressed': look.style === s, onClick: () => set('style', s) },
        h('span', { class: ['caption-sample', l.boxed && 'boxed', l.follow && `follow-${l.follow}`], style: { fontWeight: weight } }, h('span', {}, l.caps ? 'SAY' : 'Say'), h('span', {}, l.caps ? 'IT' : 'it')))
    })),
    slider('Size', 'size', 0.5, 2, look.size ?? 1), slider('Height', 'y', 0.05, 0.97, look.y ?? own.y),
    Toggle('Capitals', look.caps ?? own.caps ?? false, (on) => set('caps', on)),
    own.follow !== 'light' && ColorPicker(own.follow == null ? 'Colour' : 'Spoken Word', color, (c) => set('color', c)))
}

/** The person beside a text: filled while the text stands behind them. */
function PersonButton(behind, run) {
  const label = behind ? 'Put in front of the person' : 'Put behind the person'
  if (behind) return IconButton('person.fill', label, run)
  const outline = svg('svg', { viewBox: '0 0 20 20', width: 17.5, height: 17.5, class: 'icon', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.45, 'stroke-linejoin': 'round' },
    svg('path', { d: 'M10 9.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM3.500 17c0-3.500 2.700-6 6.500-6s6.500 2.500 6.500 6z' }))
  return Chip(outline, run, { focusable: false, help: label, label, class: 'icon-button' })
}
export function TextRow(model, item, at, fps) {
  const field = h('input', { type: 'text', name: `text-${item.id}`, value: item.text, placeholder: 'Text', label: 'Text', onKeydown: onEnter(() => model.changeText(item.id, { text: field.value })) })
  return h('div', { class: 'text-row' }, field,
    h('div', { class: 'line tight' }, at != null && Chip(clockText(at / fps), () => model.seek(at), { height: 24 }),
      Stepper(`${(item.dur / fps).toFixed(1)}s`, item.dur, { step: Math.max(1, Math.trunc(fps / 2)) }, (v) => model.changeText(item.id, { dur: Math.max(1, v) })),
      h('span', { class: 'spacer' }),
      PersonButton(item.behind, () => model.changeText(item.id, { behind: !item.behind })),
      IconButton('xmark', 'Remove this text', () => model.changeText(item.id, { remove: true }))))
}
