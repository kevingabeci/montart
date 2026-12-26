// The panel where the person talks with Montazhier, the rules it follows, and the look of the chosen clip.
import { JOINS, LOOK_KEYS, LOOK_NAMES, LOOK_PRESETS, LOOK_RANGES, TRANSITIONS } from '../core/edl.js'
import { Usage } from './accountsView.js'
import { BrandView } from './brand.js'
import { Chip, IconButton, Picker, Slider, Toggle, h, icon, mount, onCleanup, openPopover, reduceMotion, region, watch } from './dom.js'

const starters = [['Fix My Notes', 'Work through my open notes and fix each one.'],
  ['Cut the Dead Air', 'Shorten the long pauses so it keeps moving, without clipping any words.'],
  ['Make Shorts', 'Make three Shorts from the best moments, tall, with word captions.'],
  ['Check the Film', 'Run the checks, fix what you can, and tell me what is left.']]
const capital = s => s.slice(0, 1).toUpperCase() + s.slice(1)

export function HelperPanel(model, accounts = model.accounts, agent = model.agent, style = model.style) {
  const film = () => !model.showStory && !model.showStudio

  const welcome = region(model, ['showStory', 'showStudio'], () => h('div', { class: 'helper-welcome' },
    film() && h('div', { class: 'helper-bird' }, BrandView({ size: 92, mascot: true, wave: 1 })),
    h('div', { class: 'dim' }, model.showStudio ? 'Say what it should look like, or what to change. Montazhier makes it, looks at the pictures and mends them.'
      : model.showStory ? 'Montazhier writes the cards, then you change what you like by hand or by asking here.' : 'Tell Montazhier what to change. It edits the film you are watching, and Undo takes any of it back.'),
    film() && starters.map(([name, words]) => Chip(name, () => agent.ask(words), { on: true, focusable: false }))))

  // Lines that are there stay as they are; only new ones are made.
  const chat = h('div', { class: 'helper-lines' }), typing = h('div', { class: 'helper-said selectable' }), working = h('div', { class: 'helper-working' }), scroll = h('div', { class: 'helper-scroll' })
  const shown = new Map()
  let bird = null, first = true
  const down = smooth => { scroll.scrollTo({ top: scroll.scrollHeight, behavior: smooth && !reduceMotion() ? 'smooth' : 'instant' }) }
  watch(agent, ['lines'], () => {
    const now = new Set(agent.lines.map(l => l.id))
    for (const [id, m] of shown) if (!now.has(id)) { m.dispose(); shown.delete(id) }
    for (const l of agent.lines) if (!shown.has(l.id)) {
      const m = mount(chat, () => h('div', { class: ['helper-line', !first && 'comes'] }, line(l)))
      shown.set(l.id, m)
    }
    welcome.hidden = agent.lines.length > 0
    welcome.style.display = agent.lines.length ? 'none' : ''
    down(!first)
    first = false
  })
  watch(agent, ['typing'], () => { typing.textContent = agent.typing; typing.hidden = !agent.typing; down(false) })

  const doing = h('span', { class: 'dim numbers' })
  const progress = () => {
    for (const [what, k] of [['Saving a clip', model.exportProgress], ['Checking', model.filmCheck], ['Making the film', model.storyProgress], [model.studio?.doing ?? '', model.studio?.progress ?? null], ['Finding words', model.wordsProgress]]) {
      if (k !== null && k !== undefined) return `${what}, ${Math.trunc(k * 100)} percent`
    }
    return 'Working'
  }
  const tell = () => { doing.textContent = progress() }
  watch(model, ['exportProgress', 'filmCheck', 'storyProgress', 'wordsProgress'], tell)
  if (model.studio) watch(model.studio, ['progress', 'doing'], tell)
  watch(agent, ['busy'], () => {
    if (agent.busy && !bird) { bird = mount(working, () => BrandView({ size: 52, mascot: true, busy: true })); working.append(doing) }
    else if (!agent.busy && bird) { bird.dispose(); bird = null; working.replaceChildren() }
    working.style.display = agent.busy ? '' : 'none'
    setTimeout(() => down(false), 100)
  })
  onCleanup(() => { bird?.dispose(); for (const m of shown.values()) m.dispose() })

  function line(l) {
    switch (l.kind) {
      case 'person': return h('div', { class: 'helper-asked selectable' }, l.text)
      case 'helper': return h('div', { class: 'helper-said selectable' }, l.text)
      case 'did': return h('div', { class: 'helper-did' }, icon('checkmark', 12), h('span', {}, l.text))
      case 'saved': return Chip(h('span', { class: 'one-line' }, l.text.split(/[\\/]/).at(-1)), () => model.api.invoke('project.reveal', { path: l.text }).catch(e => model.say(e)), { on: true, focusable: false, help: 'Show in File Explorer', symbol: 'film', class: 'helper-saved' })
      case 'remembered': return region(style, ['rules'], () => {
        const rule = style.rules.find(r => r.id === l.text)
        return h('div', { class: 'helper-rule' }, h('div', { class: 'helper-did' }, icon('bookmark', 12), h('span', {}, rule ? `Remembered for every film: ${rule.text}` : 'Rule removed')),
          rule && Chip('Forget This', () => style.remove(l.text).catch(e => model.say(e)), { on: true, height: 24, focusable: false }))
      })
      default: return h('div', { class: 'yellow selectable' }, l.text)
    }
  }

  // Where the person writes
  const field = h('textarea', { class: 'helper-field', rows: 1, value: agent.asking, spellcheck: true, label: 'Ask Montazhier', onInput: () => { agent.asking = field.value },
    onKeydown: e => { e.stopPropagation(); if (e.key === 'Escape') field.blur(); if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send() } } })
  const fit = () => { field.style.height = 'auto'; field.style.height = `${Math.min(field.scrollHeight, 6 * 18 + 22)}px` }
  const send = () => {
    if (agent.busy || !agent.asking.trim()) return
    agent.ask(agent.asking)
    agent.asking = ''
  }
  const go = Chip('Send', () => send(), { solid: true, height: 24, focusable: false }), stop = Chip('Stop', () => agent.stop(), { solid: true, height: 24, focusable: false }), fresh = Chip('New Chat', () => agent.clear(), { height: 24, focusable: false })
  const rules = Chip('My Style', () => { const p = openPopover(rules, () => StyleList(style), { onClose: () => rules.classList.remove('on') }); rules.classList.toggle('on', !!p) }, { height: 24, focusable: false })
  watch(style, ['rules'], () => { rules.textContent = style.rules.length ? `My Style, ${style.rules.length}` : 'My Style' })
  watch(model, ['showStory', 'showStudio'], () => { field.placeholder = film() ? 'Ask Montazhier (A)' : 'Ask Montazhier' })
  watch(agent, ['asking', 'busy', 'lines'], () => {
    if (field.value !== agent.asking) field.value = agent.asking
    go.disabled = !agent.asking.trim()
    go.style.display = agent.busy ? 'none' : ''; stop.style.display = agent.busy ? '' : 'none'
    fresh.style.display = agent.lines.length && !agent.busy ? '' : 'none'
    if (field.isConnected) fit()
  })
  const plan = region(accounts, ['assistants', 'current'], () => accounts.now.usage && accounts.connected && h('div', { class: 'helper-plan' }, h('span', { class: 'dim' }, `Using ${accounts.now.name} plan`), Usage(accounts)))

  scroll.append(welcome, chat, typing, working)
  const focus = () => field.focus()
  model.focusHelper = focus
  onCleanup(() => { if (model.focusHelper === focus) model.focusHelper = () => {} })
  requestAnimationFrame(() => { fit(); down(false) })
  return h('div', { class: 'helper' }, scroll, h('div', { class: 'helper-composer' }, field, plan, h('div', { class: 'helper-buttons' }, rules, h('span', { class: 'spacer' }), fresh, stop, go)))
}

export function StyleList(style) {
  const wrong = h('div', { class: 'yellow' })
  const field = h('input', { type: 'text', placeholder: 'Titles in Title Case, never at the edge', label: 'A new rule', onKeydown: async e => {
    e.stopPropagation()
    if (e.key !== 'Enter' || e.isComposing) return
    try { await style.add(field.value); field.value = ''; wrong.textContent = '' } catch (x) { wrong.textContent = x.message }
  } })
  return h('div', { class: 'style-list' }, h('div', { class: 'style-title' }, 'My Style'), h('div', { class: 'dim' }, 'Montazhier follows these in every film.'),
    h('div', { class: 'style-rules' }, region(style, ['rules'], () => style.rules.map(r => h('div', { class: 'style-rule' }, h('span', {}, r.text), IconButton('xmark', 'Remove this rule', () => style.remove(r.id).catch(x => { wrong.textContent = x.message })))))),
    field, wrong)
}

/** What a part of a look is set to, with the preset counted in. */
const valueOf = (look, k) => look?.values?.[k] ?? (look?.preset ? LOOK_PRESETS[look.preset]?.[k] : undefined) ?? LOOK_RANGES[k].rest

/** Looks, slow zoom and what happens at the edges of the chosen clip. */
export function EffectsPopover(model) {
  let held = false
  const box = h('div', { class: 'effects' })
  let now = null
  const make = () => {
    if (held) return
    const c = model.targetClip
    now?.dispose()
    box.replaceChildren()
    now = c && mount(box, () => inside(model, c, v => { held = v; if (!v) make() }))
  }
  watch(model, ['shown', 'selectedClip', 'state', 'compare', 'checking', 'proposalPreview', 'viewing'], make)
  watch(model.clock, ['frame'], () => { if (!model.playing && now?.id !== model.targetClip?.id) make(); if (now) now.id = model.targetClip?.id })
  onCleanup(() => now?.dispose())
  return box
}
function inside(model, c, hold) {
  const off = !model.canEdit, pick = (name, on, run) => Chip(name, run, { on, focusable: false, disabled: off })
  const slider = k => {
    const r = LOOK_RANGES[k]
    return h('div', { class: 'effects-row' }, h('span', { class: 'dim' }, capital(k)), Slider({ min: r.lo, max: r.hi, value: valueOf(c.look, k), label: capital(k), disabled: off, onInput: () => hold(true),
      onChange: v => {
        const look = { ...(c.look?.values ?? {}), [k]: Math.round(v * 100) / 100 }
        if (c.look?.preset) look.preset = c.look.preset
        model.setClip('look', look)
        hold(false)
      } }))
  }
  const edge = (name, field, t) => {
    const names = l => l.map(x => [x, TRANSITION_NAMES[x] ?? x]), first = model.shown?.clips[0]?.id ?? ''
    return Picker(name, [['', 'None'], field === 'enter' && first !== c.id && { group: 'With the Clip Before', choices: names(JOINS) }, { group: 'This Clip Alone', choices: names(TRANSITIONS) }].filter(Boolean), t?.type ?? '',
      x => model.setClip(field, x ? { type: x, dur: Math.max(4, Math.trunc(model.fps / (JOINS.includes(x) ? 1.6 : 3))) } : null), { disabled: off })
  }
  return h('div', { class: 'effects-inside' }, h('div', { class: 'strong' }, 'Look'),
    h('div', { class: 'effects-looks' }, pick('None', !c.look, () => model.setClip('look', null)), LOOK_NAMES.map(n => pick(capital(n), c.look?.preset === n, () => model.setClip('look', { preset: n })))),
    LOOK_KEYS.map(slider), h('hr', { class: 'divider' }),
    h('div', { class: 'effects-edges' }, edge('Start', 'enter', c.enter), edge('End', 'leave', c.leave)),
    Toggle('Slow Zoom In', !!c.zoomTo, on => model.setClip('zoomTo', on ? { scale: Math.min(4, (c.zoom?.scale ?? 1) * 1.15), x: c.zoom?.x ?? 0.5, y: c.zoom?.y ?? 0.5 } : null), { disabled: off }),
    h('div', { class: 'dim' }, 'These change the chosen clip. Cut first to change only a part.'))
}
export const TRANSITION_NAMES = { black: 'Fade Black', white: 'Flash White', blur: 'Blur', zoom: 'Zoom', left: 'Whip Left', right: 'Whip Right', glitch: 'Glitch',
  dissolve: 'Dissolve', push: 'Push', slide: 'Slide Over', wipe: 'Wipe', iris: 'Iris', swipe: 'Light Swipe', ripple: 'Ripple', flash: 'Flash' }
