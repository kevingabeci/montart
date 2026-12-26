// SceneTests, FootageTests, CheckTests and KitTests of the Mac. They need a real browser, so one hidden Electron runs them all.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

test('the scene engine', { timeout: 900_000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'montart-scene-')), here = import.meta.dirname
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  // The names only: the tests themselves are read where there is a canvas.
  const { NAMES } = await import('./sceneCases.js')
  const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env
  const p = spawn(createRequire(import.meta.url)('electron'), [path.join(here, 'sceneMain.js')], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...env, MONTART_TEST_DIR: dir, MONTART_CASES: JSON.stringify(NAMES) } })
  t.after(() => p.kill('SIGKILL'))
  let rest = '', wrong = '', seen = 0
  const waits = []
  p.stderr.on('data', d => { wrong = (wrong + d).slice(-4000) })
  p.stdout.on('data', d => {
    rest += d
    const lines = rest.split('\n'); rest = lines.pop()
    for (const l of lines) if (l.startsWith('@@')) { const r = JSON.parse(l.slice(2)); seen++; waits.push(t.test(r.name || 'the films for the tests are made', s => { for (const x of r.said) s.diagnostic(x); assert.equal(r.wrong, undefined) })) }
  })
  const code = await new Promise(done => p.on('close', done))
  await Promise.all(waits)
  assert.equal(code, 0, wrong); if (!process.env.MONTART_ONLY) assert.ok(seen > NAMES.length, wrong)
})
