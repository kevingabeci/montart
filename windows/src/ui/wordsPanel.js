// The transcript of the edited film: the current word lit, click to go there, select and press
// Delete to cut it, shorten the pauses, double click to fix a caption word.
import { pausesFor, slipsFor } from '../core/words.js'
import { Chip, MenuButton, Progress, h, onCleanup, openSheet, watch } from './dom.js'
import { area } from './mediaBin.js'

/** The words with what stands between them: a space, or how long nothing is said. */
export function wordPieces(words, fps) {
  return words.flatMap((w, i) => {
    if (i === 0) return [{ word: 0, text: w.t }]
    const gap = (w.s - words[i - 1].e) / fps
    return [{ gap: i, text: gap > 0.8 ? `  [${gap.toFixed(1)}s]  ` : ' ' }, { word: i, text: w.t }]
  })
}
/** The last word that has begun, or -1. */
export function wordAt(list, frame) {
  let lo = 0, hi = list.length
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].at <= frame + 0.5) lo = mid + 1; else hi = mid }
  return lo - 1
}

function fixWord(model, word) {
  const field = h('input', { type: 'text', value: word.t, label: 'The word' })
  openSheet((close) => h('div', { class: 'fix-word' },
    h('b', {}, 'Fix This Word in the Captions'), field,
    h('div', { class: 'line' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'button', onClick: () => close() }, 'Cancel'),
      h('button', { type: 'button', class: 'button default', onClick: () => { const text = field.value.trim(); close(); model.fixWord(word.key, text) } }, 'Save'))))
  field.focus(); field.select()
}

export function WordsText(model, words, fps) {
  const text = h('div', { class: 'words-text selectable', tabIndex: 0, role: 'document', label: 'Words of the video' }), box = h('div', { class: 'words-scroll' }, text)
  const spans = [], pieces = []
  for (const p of wordPieces(words, fps)) {
    const s = h('span', { class: 'word' }, p.text)
    if (p.word !== undefined) spans.push(s)
    pieces.push({ s, word: p.word ?? null, gap: p.gap ?? null })
    text.append(s)
  }
  const place = new Map(pieces.map((p) => [p.s, p]))
  /** The word at the letter nearest to the pointer; the ends of a space belong to its neighbours. */
  const hit = (e) => {
    const r = document.caretRangeFromPoint(e.clientX, e.clientY)
    if (!r || !text.contains(r.startContainer)) return null
    const p = place.get(r.startContainer.nodeType === 3 ? r.startContainer.parentElement : r.startContainer)
    if (!p) return words.length ? words.length - 1 : null
    if (p.word !== null) return p.word
    return r.startOffset === 0 ? p.gap - 1 : r.startOffset === r.startContainer.length ? p.gap : null
  }
  const selection = () => { const s = getSelection(); return s?.rangeCount && !s.isCollapsed && s.anchorNode && text.contains(s.anchorNode) ? s.getRangeAt(0) : null }
  /** The first and the last selected word, or null. */
  text.selectedWords = () => {
    const r = selection()
    if (!r) return null
    let first = null, last = null
    spans.forEach((s, i) => {
      const letters = s.firstChild
      // Touching a word at its edge is not selecting it.
      if (!letters || r.comparePoint(letters, letters.length) === -1 || r.comparePoint(letters, 0) === 1) return
      if (r.endContainer === letters && r.endOffset === 0 || r.startContainer === letters && r.startOffset === letters.length) return
      first ??= i; last = i
    })
    return first === null ? null : [first, last]
  }
  /** Called for the Delete key. True when words were cut. */
  text.cutSelection = () => {
    const found = text.selectedWords()
    if (!found) return false
    getSelection().removeAllRanges()
    model.cutWords(...found)
    return true
  }
  let begun = null
  text.addEventListener('pointerdown', (e) => { begun = e.button === 0 ? e.detail : null })
  text.addEventListener('mouseup', (e) => {
    if (begun === null || e.button !== 0) return
    begun = null
    const twice = e.detail === 2
    if (selection() && !twice) return
    const w = hit(e)
    if (w === null || !words[w]) return
    if (twice) fixWord(model, words[w]); else model.seek(words[w].at)
  })

  let now = -1
  const light = () => {
    const next = wordAt(words, model.clock.frame)
    if (next === now) return
    // Only what lies between the old word and the new one changes its colour. A word stands at twice its number.
    const from = Math.max(0, Math.min(now, next) * 2), to = Math.max(now, next) * 2
    for (let i = from; i <= to; i++) pieces[i]?.s.classList.toggle('said', i < next * 2)
    spans[now]?.classList.remove('now'); spans[next]?.classList.add('now')
    now = next
    if (now >= 0 && !selection()) follow()
  }
  const follow = () => {
    const s = spans[now]
    if (!s || !box.clientHeight) return
    const a = s.getBoundingClientRect(), b = box.getBoundingClientRect()
    if (a.top < b.top) box.scrollTop += a.top - b.top - 4; else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom + 4
  }
  watch(model.clock, ['frame'], light)
  const size = new ResizeObserver(() => { if (now >= 0 && !selection()) follow() })
  size.observe(box); onCleanup(() => size.disconnect())
  return box
}

export function WordsPanel(model) {
  let over = 0.8, keep = 0.35
  const has = () => !!model.shown && model.words[model.viewing] != null
  return area(model, () => [has()], () => {
    if (!has()) return empty(model)
    let list = [], text = null
    const bar = area(model, () => [model.shown, model.words, model.canEdit], () => {
      const e = model.shown
      if (!e) return []
      const all = e.exactWords(model.words), pauses = pausesFor(all, e.fps, over, keep), slips = slipsFor(all, e.fps, e.total)
      const choose = (name, now, choices, set) => MenuButton(`${name} ${now}s`, choices.map((v) => ({ label: `${v}s`, on: v === now, run: () => { set(v); bar.refresh() } })), { on: true, class: 'words-menu' })
      return [
        h('div', { class: 'line tight words-choices' }, choose('Over', over, [0.5, 0.8, 1.2, 2], (v) => { over = v }), choose('To', keep, [0.2, 0.35, 0.5], (v) => { keep = v })),
        Chip(`Shorten ${pauses.length} Pauses`, () => model.shortenPauses(pauses), { on: true, height: 26, disabled: !pauses.length || !model.canEdit }),
        slips.length > 0 && Chip(`Cut ${slips.length} Slips`, () => model.cutSlips(slips), { on: true, height: 26, disabled: !model.canEdit, help: slips.slice(0, 12).map((s) => s.text).join(', ') }),
      ]
    })
    let mark = ''
    // Built again only when the words themselves are others, so that a selection stays.
    text = area(model, () => {
      const e = model.shown
      if (e) { list = e.exactWords(model.words); mark = `${e.fps}\n${list.map((w) => `${w.key} ${w.t} ${w.at}`).join('\n')}` }
      return [mark]
    }, () => {
      const top = text?.querySelector('.words-scroll')?.scrollTop ?? 0
      const box = WordsText(model, list, model.fps)
      queueMicrotask(() => { box.scrollTop = top })
      return box
    })
    return h('div', { class: 'words-panel' }, bar, text, h('div', { class: 'dim words-foot' }, 'Select words and press Delete to cut them.'))
  })
}

function empty(model) {
  return h('div', { class: 'words-empty' }, area(model, () => [model.wordsProgress === null, model.current?.hasSound], () => {
    if (model.wordsProgress !== null) {
      const bar = Progress(model.wordsProgress)
      watch(model, ['wordsProgress'], () => bar.show(model.wordsProgress ?? 1))
      return [h('div', { class: 'words-progress' }, bar), h('div', { class: 'dim' }, 'Listening to the video on this PC.'), Chip('Stop', () => model.cancelWords(), { on: true })]
    }
    return [h('div', { class: 'dim words-say' }, 'Montart can write down what is said, on this PC. Nothing is sent anywhere.'),
      Chip('Find Words', () => model.findWords(), { solid: true, disabled: model.current?.hasSound !== true }),
      Chip('Open a Subtitle File', () => model.openSubtitles(), { on: true })]
  }))
}
