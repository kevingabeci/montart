// All the window can ever ask for goes through these two functions.
const { contextBridge, ipcRenderer, webUtils } = require('electron')

const listeners = new Map()
ipcRenderer.on('montart:event', (_event, name, value) => {
  for (const fn of [...(listeners.get(name) ?? [])]) { try { fn(value) } catch (error) { console.error(error) } }
})

contextBridge.exposeInMainWorld('montart', {
  async invoke(name, args) {
    const answer = await ipcRenderer.invoke('montart:invoke', String(name), args)
    if (answer && answer.error !== undefined) {
      const error = new Error(answer.error)
      if (answer.cancelled) error.name = 'AbortError'
      throw error
    }
    return answer?.value
  },
  on(name, fn) {
    const set = listeners.get(name) ?? new Set()
    listeners.set(name, set)
    set.add(fn)
    return () => { set.delete(fn) }
  },
  /** Where a file dropped on the window lies. Empty for anything that is not a real file. */
  pathOf(file) { try { return webUtils.getPathForFile(file) } catch { return '' } },
})
