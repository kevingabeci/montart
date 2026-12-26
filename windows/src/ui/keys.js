// Every shortcut in one table. The same table draws the shortcut sheet, so the two cannot disagree.
import { layerOpen } from './dom.js'

const row = (group, keys, what, combos, run, repeats = false) => ({ group, keys, what, combos, repeats, run })
const none = () => {}

export const KEYS = [
  row('Watch', 'Space or K', 'Play or pause', ['space', 'k'], m => m.toggle()),
  row('Watch', 'J  L', 'Back, forward. Again for faster', ['j'], m => m.back()),
  row('Watch', null, '', ['l'], m => m.forward()),
  row('Watch', 'Left  Right', 'One frame back, forward', ['left', ','], m => m.step(-1), true),
  row('Watch', null, '', ['right', '.'], m => m.step(1), true),
  row('Watch', 'Shift Left  Right', 'One second back, forward', ['shift+left'], m => m.step(-Math.round(m.fps)), true),
  row('Watch', null, '', ['shift+right'], m => m.step(Math.round(m.fps)), true),
  row('Watch', 'Up  Down', 'Previous cut, next cut', ['up'], m => m.toCut(-1), true),
  row('Watch', null, '', ['down'], m => m.toCut(1), true),
  row('Watch', '/', 'Play across the last cut', ['/'], m => m.acrossCut()),
  row('Watch', 'R', 'Loop around here', ['r'], m => m.toggleLoop()),
  row('Watch', '1 to 5', 'Speed, 0.5x to 3x', ['1'], m => m.setSpeed(0.5)),
  row('Watch', null, '', ['2'], m => m.setSpeed(1)),
  row('Watch', null, '', ['3'], m => m.setSpeed(1.5)),
  row('Watch', null, '', ['4'], m => m.setSpeed(2)),
  row('Watch', null, '', ['5'], m => m.setSpeed(3)),
  row('Watch', 'M', 'Sound on or off', ['m'], m => m.toggleMute()),
  row('Watch', 'F', 'Full screen', ['f'], m => m.toggleFullScreen()),
  row('Watch', 'Shift S', 'Save this frame', ['shift+s'], m => m.saveFrame()),
  row('Edit', 'S or Ctrl K', 'Cut at the playhead', ['s', 'mod+k'], m => m.cut()),
  row('Edit', 'Q  W', 'Trim the start or the end to the playhead', ['q'], m => m.trim('in')),
  row('Edit', null, '', ['w'], m => m.checking ? m.judge(false) : m.trim('out')),
  row('Edit', 'I  O', 'Mark the start, the end', ['i'], m => m.setMark(true)),
  row('Edit', null, '', ['o'], m => m.setMark(false)),
  row('Edit', 'X', 'Clear the mark', ['x'], m => m.clearMark()),
  row('Edit', 'Delete', 'Remove the mark or the clip and close the gap', ['delete'], m => m.remove()),
  row('Edit', 'H', 'Hold the picture here for two seconds', ['h'], m => { if (m.canEdit) m.freeze() }),
  row('Edit', 'Ctrl Z  Shift Ctrl Z', 'Undo, redo', ['mod+z'], m => m.undo(-1), true),
  row('Edit', null, '', ['mod+shift+z', 'mod+y'], m => m.undo(1), true),
  row('Edit', 'P', 'Before and after of a suggestion', ['p'], m => { const p = m.state?.edit.proposals[0]; if (p) m.preview(p.id) }),
  row('Montazhier', 'A', 'Ask Montazhier for a change', ['a'], m => m.beginAsk()),
  row('Notes', 'C', 'Write a note here, or draw on the picture', ['c'], m => m.beginNote()),
  row('Notes', 'Enter', 'Add the note and go on', ['enter'], m => { if (m.composing) m.submitNote() }),
  row('Notes', 'Shift Enter', 'New line', [], none),
  row('Notes', 'Esc', 'Leave the note, the words stay', ['escape'], m => m.escape()),
  row('Notes', '[  ]', 'Note before, next note', ['['], m => m.toNote(-1)),
  row('Notes', null, '', [']'], m => m.toNote(1)),
  row('Versions', 'B', 'Compare on or off', ['b'], m => m.toggleCompare()),
  row('Versions', 'V', 'Side by side or wipe', ['v'], m => { m.wipe = !m.wipe }),
  row('Versions', 'Y', 'Check fixes', ['y'], m => m.toggleCheck()),
  row('Versions', 'G', 'Looks good', ['g'], m => { if (m.checking) m.judge(true) }),
  row('Versions', 'W', 'Still wrong, while checking', [], none),
  row('Timeline', '+  Minus', 'Zoom in, out', ['+', '='], m => m.zoom(1.5), true),
  row('Timeline', null, '', ['-'], m => m.zoom(1 / 1.5), true),
  row('Timeline', 'Z or 0', 'Fit the whole film', ['z', '0'], m => m.zoom(0)),
  row('Timeline', 'N', 'Snapping on or off', ['n'], m => { m.snapping = !m.snapping; m.say(m.snapping ? 'Snapping on' : 'Snapping off') }),
  row('Timeline', 'Shift Drag', 'Mark a stretch on the ruler', [], none),
  row('Timeline', '\\', 'Show or hide the side panel', ['\\'], m => { m.side = !m.side }),
  row('Timeline', '?', 'All keys', ['?'], m => { m.sheet = m.sheet === 'help' ? null : 'help' }),
]
/** The File menu. The Mac has it at the top of the screen. */
export const FILE = [
  { label: 'Open...', combo: 'mod+o', run: m => m.openPanel() },
  { label: 'Add Version...', combo: 'mod+shift+o', run: m => m.openPanel(true) },
  { label: 'Record...', combo: 'mod+shift+r', run: m => m.beginRecording() },
  { label: 'Save This Frame...', combo: null, run: m => m.saveFrame() },
]

const SPECIAL = { ' ': 'space', Spacebar: 'space', ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'down', ArrowUp: 'up', Backspace: 'delete', Delete: 'delete', Enter: 'enter', Escape: 'escape' }
/** The right Alt key writes [ and \ on many keyboards; it is no shortcut then. */
const writes = e => e.getModifierState?.('AltGraph') ?? false
/** What was pressed, as in the table: `mod+shift+z`. */
export function combo(e) {
  let key = SPECIAL[e.key] ?? (e.key.length === 1 ? e.key.toLowerCase() : '')
  if (key === '/' && e.shiftKey) key = '?'
  const mod = !writes(e) && (e.ctrlKey || e.metaKey), letter = /^\p{L}$/u.test(key)
  const shift = e.shiftKey && (letter || ['left', 'right', 'up', 'down'].includes(key))
  return (mod ? 'mod+' : '') + (shift ? 'shift+' : '') + key
}
/** True in a field that takes text. */
export function typing(el) {
  if (!el) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  return (tag === 'TEXTAREA' || (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'color'].includes(el.type))) && !el.readOnly && !el.disabled
}

/** What a key does now. True when it was used. Keys never fire while typing. */
export function press(model, e, field = globalThis.document?.activeElement) {
  if (e.isComposing || (e.altKey && !writes(e))) return false
  const c = combo(e), busy = layerOpen()
  if (c === '' || c === 'mod+') return false
  const file = FILE.find(f => f.combo === c)
  if (file && !busy) { if (!e.repeat) file.run(model); return true }
  if (busy) return false
  // A button reached with Tab answers to its own keys, and a list to its arrows.
  if (field?.tagName === 'BUTTON' && (c === 'space' || c === 'enter')) return false
  if (field?.tagName === 'SELECT') return false
  if (model.showStudio) {
    if (typing(field)) return false
    const s = model.studio
    switch (c) {
      case 'space': s.toggle(); return true
      case 'mod+z': s.undo(-1); return true
      case 'mod+shift+z': case 'mod+y': s.undo(1); return true
      case 'left': s.stop(); s.seek(s.time - 1 / s.fps); return true
      case 'right': s.stop(); s.seek(s.time + 1 / s.fps); return true
      default: return false
    }
  }
  if (model.showStory) {
    if (typing(field) || model.storyProgress !== null) return false
    switch (c) {
      case 'space': model.playStory(); return true
      case 'mod+z': model.undoStory(-1); return true
      case 'mod+shift+z': case 'mod+y': model.undoStory(1); return true
      case 'left': model.stepCard(-1); return true
      case 'right': model.stepCard(1); return true
      default: return false
    }
  }
  if (!model.project) return false
  if (typing(field)) {
    if (c === 'escape') { model.escape(); field.blur(); return true }
    return false
  }
  if (c === 'delete') for (let el = field; el; el = el.parentElement) if (el.cutSelection?.()) return true
  const found = KEYS.find(k => k.combos.includes(c))
  if (!found) return false
  if (e.repeat && !found.repeats) return true
  found.run(model)
  return true
}
export const Keys = {
  combo,
  /** Gives back a function that takes the keys away again. */
  install(model) {
    const down = e => { if (!e.defaultPrevented && press(model, e)) e.preventDefault() }
    // As on the Mac, a click on a button does not take the keyboard away from where it was.
    const mouse = e => { const b = e.target.closest?.('button'); if (b && !b.closest('[draggable="true"]')) e.preventDefault() }
    addEventListener('keydown', down); addEventListener('mousedown', mouse)
    return () => { removeEventListener('keydown', down); removeEventListener('mousedown', mouse) }
  },
}
