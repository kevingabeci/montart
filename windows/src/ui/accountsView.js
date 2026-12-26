// The logo in the corner, and who Montazhier and ElevenLabs are signed in as.
import { Chip, IconButton, Progress, Segmented, Toggle, h, icon, onCleanup, openSheet, region, svg, watch } from './dom.js'

const upper = s => s.slice(0, 1).toUpperCase() + s.slice(1)

/** The plain M, drawn from the same shapes as the app's icon. */
export function LogoMark(size = 20) {
  return svg('svg', { width: size, height: size, viewBox: '22 22 56 56', class: 'logo-mark', 'aria-hidden': 'true' },
    svg('rect', { x: 22, y: 27, width: 13.5, height: 46, rx: 4.2, fill: '#fff' }), svg('rect', { x: 64.5, y: 27, width: 13.5, height: 46, rx: 4.2, fill: '#fff' }),
    svg('path', { d: 'M40 27H60Q63.2 27 61.6 29.8L51.6 47.4Q50 50.2 48.4 47.4L38.4 29.8Q36.800 27 40 27Z', fill: '#ff6a5c' }))
}

/** Logo, name and the accounts button, at the left of every top bar. */
export function Wordmark(model) {
  return h('div', { class: 'wordmark' }, LogoMark(19), h('span', { class: 'wordmark-name' }, 'Montart'), IconButton('person.crop.circle', 'Accounts', () => { model.showAccounts = true }))
}

function state(s) {
  switch (s.kind) {
    case 'on': return h('span', { class: 'account-state green' }, icon('checkmark', 12), 'Connected')
    case 'looking': return Progress()
    case 'unsure': return h('span', { class: 'yellow' }, 'Could Not Check')
    case 'out': return h('span', { class: 'yellow' }, 'Not Connected')
    default: return h('span', { class: 'yellow' }, 'Not Installed')
  }
}
const head = (name, status) => h('div', { class: 'account-head' }, h('span', { class: 'account-name' }, name), state(status))
const waiting = accounts => h('div', { class: 'row' }, Progress(), h('span', { class: 'dim' }, 'Finish signing in in your browser.'), h('span', { class: 'spacer' }), Chip('Cancel', () => accounts.cancel(), { on: true }))

/** Shown the first time the app opens, and from the accounts button after that. `done()` closes it. */
export function AccountsView(model, accounts = model.accounts, done = () => {}) {
  accounts.refresh()
  onCleanup(() => { accounts.cancel(); accounts.clearTrouble() })

  let greeting = null
  watch(accounts, ['assistants'], () => {
    const on = accounts.chat?.greeting === true
    if (on && !greeting) greeting = openSheet(close => Greeting(close), { class: 'greeting-sheet', onClose: () => { greeting = null; accounts.greeted() } })
  })

  // The helper, and which of the assistants on this PC it works through.
  const montazhier = region(accounts, ['assistants', 'current', 'signing'], () => {
    const a = accounts.now, on = a.status.kind === 'on'
    return h('div', { class: 'account-card' }, head('Montazhier', a.status), h('div', { class: 'dim' }, 'Edits your films and writes new ones.'),
      accounts.assistants.length > 1 && Segmented(accounts.assistants.map(x => [x.id, x.name]), a.id, id => accounts.choose(id), { label: 'Works With', disabled: accounts.busy }),
      on ? h('div', { class: 'selectable' }, a.detail ? `${a.status.text}, ${a.detail}` : a.status.text) : a.status.kind === 'missing' && h('div', { class: 'dim' }, a.missing),
      a.signing ? waiting(accounts) : h('div', { class: 'row account-buttons' },
        a.actions.map(x => Chip(x.id, () => accounts.act(a.id, x.id), { on: !x.solid, solid: x.solid, disabled: accounts.busy })),
        a.status.kind === 'unsure' && Chip('Look Again', () => accounts.refresh(), { on: true, disabled: accounts.busy }),
        on && a.usage && Usage(accounts)))
  })

  const eleven = region(accounts, ['eleven', 'left', 'signing', 'assistants'], () => {
    const s = accounts.eleven, more = accounts.left === null ? '' : `${accounts.left.toLocaleString()} credits left`
    return h('div', { class: 'account-card' }, head('ElevenLabs', s),
      s.kind === 'on' ? h('div', {}, more ? `${s.text} plan, ${more}` : `${s.text} plan`) : h('div', { class: 'dim' }, 'Makes the voice, music and sound effects.'),
      accounts.signing ? waiting(accounts)
        : s.kind === 'out' ? h('div', { class: 'row' }, Chip('Sign In', () => accounts.signInEleven(), { solid: true, disabled: accounts.busy }))
          : s.kind === 'unsure' ? h('div', { class: 'row' }, Chip('Look Again', () => accounts.refresh(), { on: true, disabled: accounts.busy }))
            : s.kind === 'missing' && h('div', { class: 'dim' }, 'Install the ElevenLabs command line program, then open Montart again.'))
  })

  const others = region(accounts, ['outside'], () => {
    const toggle = Toggle('Other Agents', accounts.outside, async on => { await accounts.letIn(on); toggle.show(accounts.outside) }, { switch: true, class: 'agents-switch' })
    return h('div', { class: 'account-card' }, toggle, h('div', { class: 'dim' }, 'Lets Claude Code, Codex or any agent on this PC see and edit the film that is open.'),
      accounts.outside && [h('div', { class: 'dim' }, 'Copy the line for your agent, paste it in Terminal once, then start the agent.'), CopyLines(model, accounts)])
  })

  const trouble = region(accounts, ['trouble', 'assistants', 'current'], () => { const t = accounts.trouble ?? accounts.now.trouble; return t && h('div', { class: 'yellow' }, upper(t)) })
  const finish = Chip('', () => { accounts.seen(); done() }, { solid: true, height: 32, class: 'default' }), title = h('span', { class: 'accounts-title' })
  let begun = null
  watch(accounts, ['welcomed', 'signing', 'assistants', 'known'], () => {
    // The words stay as they were when the window opened, even after the button is pressed.
    if (begun === null || (!begun.known && accounts.known)) begun = { known: accounts.known, welcomed: accounts.welcomed }
    title.textContent = begun.welcomed ? 'Accounts' : 'Connect Your Accounts'
    finish.textContent = begun.welcomed ? 'Done' : 'Continue'
    finish.disabled = accounts.busy
  })
  return h('div', { class: 'accounts' }, h('div', { class: 'accounts-top' }, LogoMark(26), title), montazhier, eleven, others, trouble, h('div', { class: 'accounts-end' }, finish))
}

/** Opens the page where the person sees what they have used. */
export const Usage = accounts => h('button', { type: 'button', class: 'link', onClick: () => accounts.openUsage() }, 'Manage Usage')

function CopyLines(model, accounts) {
  const buttons = [['Claude Code', 'claude'], ['Codex', 'codex']].map(([name, tool]) => {
    const b = Chip(`Copy for ${name}`, async () => {
      try {
        await accounts.api.invoke('dialog.copy', { text: await accounts.command(tool) })
        for (const x of buttons) x.textContent = x === b ? 'Copied' : x.copy
      } catch (e) { accounts.trouble = e.message }
    }, { on: true })
    b.copy = `Copy for ${name}`
    return b
  })
  return h('div', { class: 'row' }, buttons)
}

function Greeting(close) {
  return h('div', { class: 'greeting' }, h('div', { class: 'greeting-title' }, "You're using your ChatGPT plan"),
    h('div', { class: 'dim' }, "What you ask Montazhier uses your ChatGPT plan. You can see and manage that in ChatGPT's settings."),
    h('div', { class: 'accounts-end' }, Chip('Got it', () => close(), { solid: true, class: 'default' })))
}

/** One line on the first screen that says which accounts are in use. */
export function AccountLine(model, accounts = model.accounts) {
  const words = h('span', {}), b = Chip(words, () => { model.showAccounts = true }, { height: 30, help: 'Accounts', symbol: 'person.crop.circle' })
  watch(accounts, ['assistants', 'current', 'eleven'], () => {
    const { now, eleven } = accounts
    let s = now.status.kind === 'on' ? `${now.name}: ${now.status.text}` : now.status.kind === 'looking' ? 'Looking for your accounts' : 'Montazhier not connected'
    if (eleven.kind === 'on') s += ', ElevenLabs connected'; else if (eleven.kind === 'out' || eleven.kind === 'missing') s += ', ElevenLabs not connected'
    words.textContent = s
  })
  return b
}
