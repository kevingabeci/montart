// Goes through the real app with no window to be seen and keeps a picture of every place in out/tour, at 1440 by 900.
// Run with: node tools/tour.js [part of a name ...]. It looks as on Windows, buttons included, also when run elsewhere. Nothing is bought:
// the app gets a home folder of its own, so it finds no account.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright-core'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'out', 'tour'), only = process.argv.slice(2)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montart-tour-')), home = path.join(dir, 'home'), complaints = new Set()
const wants = name => !only.length || only.some(o => name.includes(o))
/** One script of each kind the Studio draws; the names are those of its examples. */
const DRAWN = [
  ['2d', 'logo', 0.6], ['kit', 'data', 0.35], ['kit-launch', 'launch', 0.33], ['3d', 'product', 0.6], ['simulation', 'dominoes', 0.45], ['gold', 'gold', 0.6],
  ['simulation-smoke', "film({ size: [1280, 720], length: 3, background: '#0b0a0d' }); const s = sim.smoke({ size: [2, 2, 2], res: 48, seconds: 3, emitters: [{ at: [0, 0.2, 0], r: 0.25 }] }); draw(t => scene3d({ camera: { at: [0, 1, 4.4], look: [0, 0.9, 0], fov: 34 }, sky: { studio: true }, floor: '#2a2a30', objects: [s.at(t)] }));", 0.8],
  ['shader', "film({ size: [1280, 720], length: 4 }); draw(t => { shader('vec2 q = p * 6.0; for (int i = 1; i < 6; i++) { q += vec2(sin(q.y * float(i) * 0.6 + t), cos(q.x * float(i) * 0.5 - t * 0.7)) * 0.45; } float v = 0.5 + 0.5 * sin(q.x + q.y); vec3 k = mix(vec3(0.05, 0.03, 0.12), vec3(1.0, 0.42, 0.36), v); return vec4(k, 1.0);', { x: 640, y: 360, w: 1280, h: 720, t }); text('Shader', { x: 640, y: 360, size: 160, weight: 800, fill: '#fff' }); });", 0.5],
]
let app = null, failed = null
const late = setTimeout(() => { console.error('The tour took longer than eight minutes.'); app?.process().kill('SIGKILL'); process.exit(2) }, 480_000)

try {
  fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(home)
  app = await _electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [root, '--hidden', '--force-device-scale-factor=1', `--user-data=${path.join(dir, 'data')}`], cwd: root, timeout: 30_000, env: { ...process.env, HOME: home, USERPROFILE: home } })
  app.process().stderr.on('data', d => { for (const l of String(d).split('\n')) if (/^(sceneHost|agent|account|eleven|mcp|handoffs|the page stopped|3D)\b/.test(l)) complaints.add(l) })
  const page = await app.firstWindow()
  page.on('pageerror', e => complaints.add(`page: ${e.message}`))
  page.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().startsWith('Electron Security Warning (enableBlinkFeatures)')) complaints.add(`console: ${m.text()}`) })
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]
    w.setContentSize(1440, 900)
    if (process.platform !== 'win32') w.webContents.setUserAgent(w.webContents.getUserAgent().replace(/\([^)]*\)/, '(Windows NT 10.0; Win64; x64)'))
    w.webContents.reload()
  })
  await page.waitForTimeout(1500)
  await page.waitForFunction(() => window.model, null, { timeout: 30_000 })
  const shot = async (name, wait = 900) => {
    await page.waitForTimeout(wait)
    const png = await app.evaluate(async ({ BrowserWindow }) => { const i = await BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('montart:')).webContents.capturePage(undefined, { stayHidden: true }); return i.toPNG().toString('base64') })
    fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(png, 'base64'))
    // What runs out of its own box, or the window, without being a list that scrolls.
    const over = await page.evaluate(() => [...document.querySelectorAll('button, .chip, h1, h2, strong, label')].filter(e => e.checkVisibility?.({ opacityProperty: true, visibilityProperty: true })).flatMap(e => { const b = e.getBoundingClientRect(); return b.width && (b.right > innerWidth + 1 || b.left < -1) && !e.closest('.scroll, .timeline-place') ? [`${e.className || e.tagName} "${e.textContent.slice(0, 30)}"`] : [] }))
    console.log(`- ${name}${over.length ? `  OUTSIDE: ${over.join('; ')}` : ''}`)
  }
  await page.waitForFunction(() => !document.querySelector('.opening'), null, { timeout: 30_000 })
  await shot('01-accounts')
  await page.evaluate(() => { window.model.showAccounts = false })
  await shot('02-welcome')

  // New Video, and a story of its own.
  await page.evaluate(() => window.model.newStory())
  await shot('03-new-video-voice')
  await page.evaluate(() => window.model.leaveStory())

  // The Studio: the start, an example, and the film made of it.
  await page.evaluate(() => window.model.newScript())
  await shot('04-new-video', 12_000)
  const example = id => page.evaluate(async id => { const { Examples } = await import('../scene/examples.js'), m = window.model, e = Examples.all.find(x => x.id === id || x.name === id || Object.values(x)[0] === id), [, title, , script] = Object.values(e); m.studio.change(d => { d.name = title }); m.studio.write(script) }, id)
  await example('data')
  await page.waitForFunction(() => window.model.studio.picture, null, { timeout: 60_000 })
  await page.evaluate(() => { window.model.studio.seek(5); window.model.studio.play() })
  await shot('05-studio-playing', 3500)
  await page.evaluate(() => window.model.studio.stop())
  await page.evaluate(() => window.model.studio.make())
  await page.waitForFunction(() => window.model.shown?.total > 100, null, { timeout: 120_000 })

  // The editor and each tab beside it.
  await page.evaluate(async () => {
    const m = window.model
    m.words = { ...m.words, [m.viewing]: 'This is where an hour of editing goes, and most of it is not the fun part'.split(' ').map((t, i) => ({ s: 0.6 + i * 0.4, e: 0.95 + i * 0.4, t })) }
    m.seek(90); m.cut(); m.seek(300); m.cut(); m.seek(120); m.addText('Montart on Windows', 'title')
  })
  await page.waitForTimeout(1500)
  for (const tab of ['helper', 'notes', 'media', 'words', 'sound', 'text']) {
    await page.evaluate(t => { const m = window.model; m.tab = t; if (t === 'notes' && !m.notes.length) m.note(b => b.create(m.viewing, m.frame / m.fps, 'Slower here, please', {})) }, tab)
    await shot(`06-editor-${tab}`)
  }
  await page.evaluate(() => { const m = window.model; m.selectedClip = 1; m.tab = 'text' })
  for (const [name, sheet] of [['07-export', 'export'], ['08-help', 'help']]) { await page.evaluate(s => { window.model.sheet = s }, sheet); await shot(name, 2500) }
  await page.evaluate(() => { window.model.sheet = null })
  // The checks before an export and a smaller screen, as on a laptop.
  const found = await page.evaluate(async () => { const m = window.model; m.sheet = 'export'; await m.checkFilm(); return { problems: m.problems?.map(p => p.text) ?? null, reads: typeof TextDetector, inside: [innerWidth, innerHeight] } })
  console.log(`  the checks found: ${JSON.stringify(found)}`)
  await shot('10-checked')
  await page.evaluate(() => { window.model.sheet = null })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('montart:')).setContentSize(1100, 700))
  await shot('11-small-window', 1500)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('montart:')).setContentSize(1440, 900))
  await page.evaluate(() => window.model.closeProject())
  await shot('09-welcome-with-a-film', 1500)

  for (const [name, script, part] of DRAWN) {
    if (!wants(name)) continue
    const at = Date.now(), jpeg = await page.evaluate(async ([script, part]) => {
      const { Examples } = await import('../scene/examples.js'), known = Examples.all.map(e => Object.values(e)).find(v => v[0] === script), given = { worker: 'tour', script: known ? known[3] : script }
      try { const f = await window.montart.invoke('scene.open', given); return (await window.montart.invoke('scene.frame', { ...given, t: f.seconds * part, side: 1280 })).jpeg } catch (e) { return { error: e.message } }
    }, [script, part])
    if (jpeg.error) { complaints.add(`${name}: ${jpeg.error}`); continue }
    fs.writeFileSync(path.join(out, `studio-${name}.jpg`), Buffer.from(jpeg, 'base64'))
    console.log(`- studio-${name} (${((Date.now() - at) / 1000).toFixed(1)} s)`)
  }
} catch (error) { failed = error } finally {
  clearTimeout(late)
  await app?.close().catch(() => app.process().kill('SIGKILL'))
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
if (complaints.size) console.error(`The app said:\n${[...complaints].join('\n')}`)
if (failed) { console.error(`\nFailed: ${failed.stack ?? failed}`); process.exit(1) }
process.exit(complaints.size ? 1 : 0)
