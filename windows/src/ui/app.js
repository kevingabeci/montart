// Puts the window together: the Model with all its parts, the keys, and the first view.
import { h, mount } from './dom.js'
import { Model, extendModel } from './model.js'
import { cleanerExtension, filmExtension, libraryOf, studioExtension } from './modelParts.js'
import { Accounts, Agent, SoundShelf, StyleBook, modelExtension as agentExtension } from './agentModel.js'
import { modelExtension as mediaExtension } from './mediaBin.js'
import { modelExtension as checkExtension } from './filmCheck.js'
import { modelExtension as reframeExtension } from './reframe.js'
import { Recorder, modelExtension as recorderExtension } from './recorder.js'
import { extendStory } from './storyView.js'
import { Studio } from './studio.js'
import { StudioTools } from './studioTools.js'
import { Player } from './player.js'
import { Keys } from './keys.js'
import { RootView } from './rootView.js'

const api = window.montart

/** The Model with everything the Mac app's `extension Model` files give it. */
export function makeModel(api) {
  extendModel(mediaExtension, agentExtension, cleanerExtension, studioExtension, filmExtension, checkExtension, reframeExtension, recorderExtension, StudioTools)
  const model = new Model(api, { accounts: new Accounts(api), agent: new Agent(api), style: new StyleBook(api), shelf: new SoundShelf(api), library: libraryOf(api) })
  model.player = new Player(document.createElement('canvas'))
  model.recorder = new Recorder(api)
  extendStory(model)
  model.studio = new Studio(model)
  return model
}

async function begin() {
  const model = makeModel(api)
  Keys.install(model)
  mount(document.getElementById('root'), () => RootView(model, { playsOpening: true }))
  // Notes and edits another program wrote are picked up when the person comes back.
  addEventListener('focus', () => model.reload())
  api.on('project.openFiles', paths => model.open(Array.isArray(paths) ? paths : paths?.paths ?? []))
  addEventListener('beforeunload', () => { model.agent.quit(); model.accounts.cancel() })
  await Promise.all([model.start(), model.agent.attach(model).catch(e => model.say(e))])
  model.accounts.refresh()
  return model
}
begin().then(model => { if (new URLSearchParams(location.search).has('test')) window.model = model }, error => {
  console.error(error)
  document.getElementById('root').replaceChildren(h('div', { class: 'root broken' }, h('b', {}, 'Montart could not start.'), h('span', {}, String(error?.message ?? error))))
})
