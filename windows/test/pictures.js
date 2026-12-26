// Runs a script in the hidden window of pictures.main.mjs.
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

export async function inPictures(dir, { media, stills, script }) {
  const job = path.join(dir, 'job.json'), answer = path.join(dir, 'answer.json'), env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  fs.writeFileSync(job, JSON.stringify({ dir, media, stills, script, answer, data: path.join(dir, 'data') }))
  await new Promise((ok, no) => execFile(electron, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'pictures.main.mjs'), job], { env, timeout: 450000 }, (e, _o, said) => e ? no(new Error(`${e.message}\n${said}`)) : ok()))
  const out = JSON.parse(fs.readFileSync(answer, 'utf8'))
  if (out.failed) throw new Error(`${out.failed}\n${out.said.join('\n')}`)
  return out
}
/** Starts every script of these tests. */
export const PARTS = `
const { Edit } = await import('./../core/edl.js'), { Exporter } = await import('./exporter.js'), { Player } = await import('./player.js')
const film = (ops = []) => { let e = Edit.fresh('v1', media.v1.fps, media.v1.frames); for (const o of ops) e = e.apply(o).edit; return e }
const input = (ops, more = {}) => ({ edit: film(ops), sources: media, words: {}, ...more })
`
