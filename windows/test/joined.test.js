// The parts fit: every name imported exists where it is asked for, and every channel asked for is offered.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src')
const files = fs.readdirSync(src, { recursive: true }).map(f => path.join(src, f)).filter(f => /\.(js|cjs|html)$/.test(f))
const text = new Map(files.map(f => [f, fs.readFileSync(f, 'utf8')]))
const short = f => path.relative(src, f)

function offers(file, seen = new Set()) {
  if (seen.has(file)) return new Set()
  seen.add(file)
  const s = text.get(file), names = new Set()
  for (const m of s.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class)\s+([\w$]+)/gm)) names.add(m[1])
  if (/^export default/m.test(s)) names.add('default')
  for (const m of s.matchAll(/^export\s+(?:const|let|var)\s+(.+)$/gm)) {
    const shape = m[1].match(/^[{[]([^}\]]*)[}\]]/)
    if (shape) for (const n of shape[1].split(',')) names.add(n.split(':').pop().split('=')[0].trim())
    else for (const n of m[1].matchAll(/(?:^|,\s*)([\w$]+)\s*=/g)) names.add(n[1])
  }
  for (const m of s.matchAll(/^export\s*\{([^}]*)\}/gm)) for (const n of m[1].split(',')) if (n.trim()) names.add(n.trim().split(/\s+as\s+/).pop())
  for (const m of s.matchAll(/^export\s*\*\s*from\s*['"]([^'"]+)['"]/gm)) for (const n of offers(path.resolve(path.dirname(file), m[1]), seen)) names.add(n)
  return names
}

test('every import finds its file and its names', () => {
  const wrong = []
  for (const [file, s] of text) {
    if (!file.endsWith('.js')) continue
    for (const m of s.matchAll(/(?:^|\n)\s*(?:import|export)\s+([^'"\n;]*?|\{[^}]*\})\s*from\s*['"](\.[^'"]+)['"]/g)) {
      const to = path.resolve(path.dirname(file), m[2])
      if (!text.has(to)) { if (!fs.existsSync(to)) wrong.push(`${short(file)}: ${m[2]} is not there`); continue }
      const list = m[1].match(/\{([^}]*)\}/)
      if (!list) continue
      const have = offers(to)
      for (const n of list[1].split(',')) { const name = n.trim().split(/\s+as\s+/)[0]; if (name && !have.has(name)) wrong.push(`${short(file)}: ${name} is not in ${short(to)}`) }
    }
    for (const m of s.matchAll(/import\(\s*['"](\.[^'"]+)['"]\s*\)/g)) if (!fs.existsSync(path.resolve(path.dirname(file), m[1]))) wrong.push(`${short(file)}: ${m[1]} is not there`)
  }
  assert.deepEqual(wrong, [])
})

const offered = new Set(), AREAS = 'project|media|export|source|scene|agent|account|eleven|mcp|record|settings|dialog|window|handoff|handoffs'
for (const [f, s] of text) if (short(f).startsWith('main')) {
  // A module gives its channels with `handle`, or with a short word of its own that calls it.
  for (const m of s.matchAll(/\b(?:handle|on)\(\s*['"`]([a-z]+\.\w+)['"`]/g)) offered.add(m[1])
  if (short(f).endsWith('sceneHost.js')) for (const m of s.matchAll(/\bverb\('(\w+)'/g)) offered.add(`scene.${m[1]}`)
}

test('every channel the window asks for is offered by main', () => {
  const wrong = []
  for (const [f, s] of text) if (/^(ui|scene)/.test(short(f))) for (const m of s.matchAll(new RegExp(`\\b(?:invoke|call|ask)\\??\\.?\\(\\s*['"\`]((?:${AREAS})\\.\\w+)['"\`]`, 'g'))) if (!offered.has(m[1])) wrong.push(`${short(f)}: ${m[1]}`)
  assert.ok(offered.size > 60, `only ${offered.size} channels were found`)
  assert.deepEqual(wrong, [])
})

test('every event the window listens for is said by main', () => {
  const main = [...text].filter(([f]) => short(f).startsWith('main')).map(([, s]) => s).join('\n'), wrong = []
  for (const [f, s] of text) if (/^ui/.test(short(f))) for (const m of s.matchAll(new RegExp(`\\.on\\??\\.?\\(\\s*['"\`]((?:${AREAS})\\.\\w+)['"\`]`, 'g'))) if (!new RegExp(`['"\`]${m[1].replace('.', '\\.')}['"\`]`).test(main)) wrong.push(`${short(f)}: ${m[1]}`)
  assert.deepEqual(wrong, [])
})
