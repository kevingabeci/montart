import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const here = path.dirname(fileURLToPath(import.meta.url))
/** Runs scripts in a hidden window and gives what each of them answered. */
async function inWindow(steps) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montart-window-')), job = path.join(dir, 'job.json'), answer = path.join(dir, 'answer.json')
  try {
    fs.writeFileSync(job, JSON.stringify({ steps, answer, data: path.join(dir, 'data') }))
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    await new Promise((ok, no) => execFile(electron, [path.join(here, 'window.main.mjs'), job], { env, timeout: 90000 }, e => e ? no(e) : ok()))
    return JSON.parse(fs.readFileSync(answer, 'utf8'))
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}
const page = body => `(async () => { ${body} })()`

test('the Rive file has both artboards and every property', async () => {
  const { results: [r] } = await inWindow([{ page: 'empty', script: page(`
    const { BrandRive } = await import('./brand.js'), out = {}
    const canvas = () => { const c = Object.assign(document.createElement('canvas'), { width: 80, height: 100 }); document.body.append(c); return c }
    for (const a of ['Bird', 'Opening']) {
      const r = await BrandRive.make(canvas(), a, 'contain'), v = r?.values
      out[a] = { made: !!r, numbers: ['lookX', 'lookY'].filter(n => v?.number(n)), booleans: ['busy', 'bird', 'quick', 'hungry', 'sleepy', 'awake'].filter(n => v?.boolean(n)), triggers: ['wave', 'cheer', 'gulp'].filter(n => v?.trigger(n)) }
      r?.close()
    }
    out.nothing = await BrandRive.make(canvas(), 'Nothing', 'contain')
    out.broken = await BrandRive.make(canvas(), 'Bird', 'contain', () => {}, new TextEncoder().encode('broken').buffer)
    return out`) }])
  assert.equal(r.failed, undefined)
  for (const a of ['Bird', 'Opening']) assert.deepEqual(r[a], { made: true, numbers: ['lookX', 'lookY'], booleans: ['busy', 'bird', 'quick', 'hungry', 'sleepy', 'awake'], triggers: ['wave', 'cheer', 'gulp'] })
  assert.equal(r.nothing, null); assert.equal(r.broken, null)
})

test('the dashed box goes around the whole title, however long it is', async () => {
  const { results: [r] } = await inWindow([{ page: 'empty', script: page(`
    const { textBox } = await import('./stageView.js'), { Overlay } = await import('./overlay.js'), { TEXT_LOOKS } = await import('../core/words.js')
    const size = { width: 888, height: 500 }, out = []
    for (const text of ['Hi', 'Three Parts of My Day', 'A much longer title that has to wrap onto a second line of the picture']) for (const style of Object.keys(TEXT_LOOKS)) {
      const l = TEXT_LOOKS[style], drawn = Overlay.laid(text, l.size, l.weight, l.boxed, size).size, box = textBox({ text, style }, size)
      out.push({ style, text, ok: box.width > drawn.width && box.height > drawn.height })
    }
    return out`) }])
  assert.equal(r.failed, undefined)
  assert.ok(r.length >= 9)
  for (const x of r) assert.ok(x.ok, `${x.style} ${x.text}`)
})
