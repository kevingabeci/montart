// Starts the real app with no window to be seen, opens a film, cuts it, adds words, exports it and looks at what came out.
// Run with: npm run smoke. Screenshots go to out/. Anything wrong ends with a number other than zero.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron } from 'playwright-core'
import { ffmpeg, ffprobe } from '../src/main/ffmpeg.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'out')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montart-smoke-')), film = path.join(dir, 'smoke film.mp4'), made = path.join(dir, 'made.mp4')
const program = createRequire(import.meta.url)('electron')
const step = text => console.log(`- ${text}`)
const late = setTimeout(() => { console.error('The test took longer than four minutes.'); app?.process().kill('SIGKILL'); process.exit(2) }, 240_000)
let app = null, failed = null
const complaints = []

try {
  fs.mkdirSync(out, { recursive: true })
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', film])
  step('made a film of 3 seconds')

  app = await _electron.launch({ executablePath: program, args: [root, '--hidden', `--user-data=${path.join(dir, 'data')}`], cwd: root, timeout: 30_000 })
  app.process().stderr.on('data', d => { for (const l of String(d).split('\n')) if (/^(sceneHost|agent|account|eleven|mcp|handoffs|the page stopped)\b/.test(l)) complaints.push(l) })
  const page = await app.firstWindow()
  page.on('pageerror', e => complaints.push(`page: ${e.message}`))
  // The refusal of the address tried below is what should happen.
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('https://example.com/')) complaints.push(`console: ${m.text()} ${m.location().url}`) })
  await page.waitForFunction(() => window.model, null, { timeout: 30_000 })
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.isVisible())), false, 'the window must stay hidden')
  // The page can reach nothing but the bridge.
  assert.deepEqual(await page.evaluate(() => [typeof require, typeof process, Object.keys(window.montart).sort().join()]), ['undefined', 'undefined', 'invoke,on,pathOf'])
  assert.ok(await page.evaluate(() => fetch('https://example.com').then(() => false, () => true)), 'the page must not reach the internet')
  step('the app started, hidden and shut off')

  // The opening plays to its end by itself, then the first start asks for accounts. That is put away as a person would.
  await page.waitForFunction(() => !document.querySelector('.opening'), null, { timeout: 30_000 })
  await page.waitForTimeout(500)
  await page.evaluate(() => { window.model.showAccounts = false })
  step('the opening played and ended')

  const shot = async name => {
    // The first picture of a hidden window can come before anything is drawn, so one is taken and thrown away.
    await app.evaluate(async ({ BrowserWindow }) => { await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true }) }); await page.waitForTimeout(500)
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true })).toPNG().toString('base64'))
    assert.ok(png.length > 2000, `${name} is empty`)
    fs.writeFileSync(path.join(out, name), Buffer.from(png, 'base64'))
  }
  await page.evaluate(f => window.model.open([f]), film)
  assert.equal(await page.evaluate(() => window.model.shown?.total), 90, 'the film has 90 frames')
  await page.evaluate(() => { const m = window.model; m.seek(30); m.cut(); m.seek(40); m.addText('Montart on Windows', 'title') })
  await page.waitForFunction(() => { const e = window.model.shown; return e?.clips.length === 2 && e.total === 90 && JSON.stringify(e.json).includes('Montart on Windows') }, null, { timeout: 15_000 })
  // Taken away between two cuts, so that the film is shorter than it was.
  await page.evaluate(() => { window.model.edit({ op: 'remove', from: 0, to: 15 }) })
  await page.waitForFunction(() => window.model.shown?.total === 75, null, { timeout: 15_000 })
  await page.waitForTimeout(1500)
  await shot('smoke-editor.png')
  step('opened it, cut it, took half a second away and added words')

  await app.evaluate(({ dialog }, to) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: to }) }, made)
  const result = await page.evaluate(async () => { const m = window.model; await m.startExport('youtube', false); return { result: m.exportResult && { ...m.exportResult }, said: m.toast ?? m.message ?? null } })
  assert.ok(fs.existsSync(made), `nothing was exported: ${JSON.stringify(result)}`)
  await shot('smoke-exported.png')

  const info = await ffprobe(made), v = info.streams.find(s => s.codec_type === 'video'), a = info.streams.find(s => s.codec_type === 'audio')
  assert.ok(Math.abs(Number(info.format.duration) - 2.5) < 0.06, `it lasts ${info.format.duration} seconds, not 2.5`)
  assert.equal(`${v.width}x${v.height}`, '640x360'); assert.equal(v.codec_name, 'h264'); assert.ok(a, 'it has no sound')
  for (const t of [0.2, 1.2, 2.2]) {
    const px = async f => ffmpeg(['-ss', String(f === film ? t + 0.5 : t), '-i', f, '-frames:v', '1', '-vf', 'scale=64:36', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
    const now = await px(made), was = await px(film), mean = now.reduce((s, x) => s + x, 0) / now.length, off = now.reduce((s, x, i) => s + Math.abs(x - was[i]), 0) / now.length
    assert.ok(mean > 30, `the picture at ${t} s is black (${mean.toFixed(1)})`); assert.ok(off < 30, `the picture at ${t} s is not the one of the film (off by ${off.toFixed(1)})`)
  }
  step('exported it: 2.5 seconds, 640x360, with sound, and the pictures are the right ones')
  if (complaints.length) throw new Error(`the app complained:\n${[...new Set(complaints)].join('\n')}`)
} catch (error) { failed = error } finally {
  clearTimeout(late)
  await app?.close().catch(() => app.process().kill('SIGKILL'))
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
if (failed) { console.error(`\nFailed: ${failed.stack ?? failed}`); if (complaints.length) console.error([...new Set(complaints)].join('\n')); process.exit(1) }
console.log('\nAll good.')
