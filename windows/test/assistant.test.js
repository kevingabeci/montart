// How programs are found on Windows, and what sounds an agent may buy.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { findProgram, mergeEnv, programFolders, readShim } from '../src/main/assistant.js'
import { SoundShelf, trouble } from '../src/main/eleven.js'
import { FFMPEG } from '../src/main/ffmpeg.js'

let dir
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'mt-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
const put = (f, s = 'x') => { const p = path.join(dir, f); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, s, { mode: 0o755 }); return p }
const shim = to => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${to}" %*\r\n`
const JS = 'node_modules\\@openai\\codex\\bin\\codex.js', win = more => ({ platform: 'win32', folders: [dir], ...more })

test('an npm shim is read, never started', () => {
  assert.deepEqual(readShim(shim(JS), 'C:\\npm', path.win32.join), { script: `C:\\npm\\${JS}` })
  assert.deepEqual(readShim('@"%~dp0\\node_modules\\x\\bin\\tool.exe" %*', 'C:\\npm', path.win32.join), { program: 'C:\\npm\\node_modules\\x\\bin\\tool.exe' })
  assert.equal(readShim('@echo off\r\ndel "%TEMP%\\x"', 'C:\\npm'), null)
})
test('the real program is found behind the shim', () => {
  put('codex.cmd', shim(JS))
  assert.equal(findProgram('codex', win()), null, 'a shim that points nowhere is no program')
  const script = put(JS.replaceAll('\\', '/'))
  // Without node, Montart's own program runs the script.
  assert.deepEqual(findProgram('codex', win()), { path: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } })
  const node = put('node.exe')
  assert.deepEqual(findProgram('codex', win()), { path: node, args: [script], env: {} })
  const inner = put('inside/codex.exe')
  assert.deepEqual(findProgram('codex', win({ native: () => [inner] })), { path: inner, args: [], env: {} })
  const exe = put('codex.exe')
  assert.equal(findProgram('codex', win()).path, exe)
})
test('folders and names of the environment on Windows', () => {
  const all = programFolders({ USERPROFILE: 'C:\\Users\\a', APPDATA: 'C:\\Users\\a\\AppData\\Roaming', Path: '.;"C:\\Tools";relative\\bin;C:\\Tools' }, 'win32')
  assert.ok(all.includes('C:\\Users\\a\\AppData\\Roaming\\npm')); assert.equal(all.filter(d => d === 'C:\\Tools').length, 1)
  assert.ok(all.every(d => path.win32.isAbsolute(d)), 'never the folder one happens to stand in')
  assert.deepEqual(mergeEnv({ PATH: 'b' }, { Path: 'a', X: '1' }, 'win32'), { X: '1', PATH: 'b' })
})
test('an agent may buy only so much, a person may go on', async () => {
  const s = new SoundShelf(path.join(dir, 'Sounds')), bell = path.join(dir, 'b.mp3'), agent = { agent: true }
  execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=0.5', '-c:a', 'libmp3lame', bell])
  let bought = 0
  s.maker = async () => { bought += 1; return { sound: readFileSync(bell) } }
  s.startCount()
  const [a, b] = await Promise.all([s.effect('pop', 0.5, agent), s.effect('pop', 0.5, agent)])
  assert.equal(a, b); assert.equal(bought, 1, 'the same sound is bought once')
  await assert.rejects(s.voice('word '.repeat(900), 'JBFqnCBsd6RMkjVDRZzb', agent), /more ElevenLabs sound/)
  assert.equal(bought, 1)
  let refused = false
  for (let i = 0; i < 45; i++) try { await s.effect(`pop ${i}`, 0.5, agent) } catch { refused = true }
  assert.ok(refused); assert.equal(bought, SoundShelf.mostSounds)
  await s.effect('one more', 0.5)
  assert.equal(bought, SoundShelf.mostSounds + 1)
  assert.equal(new SoundShelf(s.root).has('fx', SoundShelf.effectBody('pop', 0.5)), true, 'what was paid for is kept')
  assert.throws(() => s.url('../style.json'))
  assert.match(trouble('Error: quota_exceeded'), /credits/); assert.match(trouble('sk_secret in a strange answer'), /^ElevenLabs could not make that sound$/)
})
test('letters with times become words', () => {
  const t = [...'[laughs] Hi, you.'], w = SoundShelf.timed({ characters: t, character_start_times_seconds: t.map((_, i) => i), character_end_times_seconds: t.map((_, i) => i + 1) })
  assert.deepEqual(w.map(x => x.t), ['Hi,', 'you.']); assert.equal(w[0].s, 9); assert.equal(w[0].e, 12)
})
