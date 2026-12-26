// Runs the scene engine as the app does, in a hidden window, and says what came out, a line of JSON for each test.
import fs from 'node:fs'
import path from 'node:path'
import electron from 'electron'
import { ffmpeg, ffprobe } from '../src/main/ffmpeg.js'
import { SceneEngine, register } from '../src/main/sceneHost.js'
import { wav } from '../src/scene/filmMaker.js'

const { app } = electron, dir = process.env.MONTART_TEST_DIR, only = process.env.MONTART_ONLY ?? '', here = import.meta.dirname
app.setPath('userData', path.join(dir, 'data')); app.dock?.hide()
app.on('window-all-closed', () => {})
const say = o => process.stdout.write(`@@${JSON.stringify(o)}\n`)
const at = name => path.join(dir, name)
const test = async (name, body) => {
  if (!name.includes(only)) return
  const said = [], began = Date.now()
  try { await body(s => said.push(String(s))); say({ name, said, took: Date.now() - began }) } catch (e) { say({ name, said, wrong: String(e?.stack ?? e).slice(0, 3000), took: Date.now() - began }) }
}
const ok = (v, m = 'is not so') => { if (!v) throw new Error(m) }, near = (a, b, by, m = '') => ok(Math.abs(a - b) <= by, `${m} ${a} is not within ${by} of ${b}`)
const wrong = async p => { try { await p } catch (e) { return e } throw new Error('nothing was thrown') }
const outside = { media: () => null, speak: async () => ({ samples: new Float32Array(48000).map((_, i) => Math.sin(i * 0.05) * 0.4), words: [{ s: 0, e: 0.5, t: 'one' }, { s: 0.5, e: 1, t: 'two' }] }) }

app.whenReady().then(async () => {
  const plain = new SceneEngine('plain', { outside }), S = 'film({ size: [320, 180], fps: 30, length: 1, background: \'#000\' });'
  const film = (script, name, more = {}) => plain.ask('film', { script }, more, { to: at(name) })
  const colour = async (file, t) => [...await ffmpeg(['-ss', String(t), '-i', at(file), '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709,crop=2:2', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'])].slice(0, 4)
  await test('', async () => {
    await film("film({ size: [320, 180], fps: 30, length: 1 }); draw(t => rect({ x: 160, y: 90, w: 320, h: 180, fill: t < 0.5 ? '#ff0000' : '#0000ff' }));", 'halves.mp4')
    await film("film({ size: [640, 360], length: 1.5, background: '#30506a' }); const r = random(2), d = Array.from({ length: 60 }, () => [r(640), r(360), 6 + r(14)]); draw(t => { dots(d, { fill: '#48708c' }); group({ x: 120 + t * 220, y: 180 + 40 * Math.sin(t * 3) }, () => { circle({ r: 34, fill: '#fff' }); rect({ w: 34, h: 12, fill: '#e02020' }); rect({ w: 12, h: 34, fill: '#202020' }); }); });", 'ball.mp4')
    await film("film({ size: [640, 360], length: 1.5, background: '#203040' }); const r = random(5), d = Array.from({ length: 260 }, () => [r(-60, 700), r(-60, 420), 4 + r(16)]); draw(t => { const s = Math.sin(t * 40) * 9; group({ x: s, y: -s / 2 }, () => dots(d, { fill: '#d0c0a0' })); });", 'shake.mp4')
    await film("film({ size: [320, 180], length: 0.2, background: '#00b140' }); draw(t => rect({ x: 160, y: 90, w: 80, h: 80, fill: '#c08060' }));", 'green.mp4')
    // Red and blue change places.
    let cube = 'TITLE "x"\nLUT_3D_SIZE 2\n'; for (const b of [0, 1]) for (const g of [0, 1]) for (const r of [0, 1]) cube += `${b} ${g} ${r}\n`
    fs.writeFileSync(at('swap.cube'), cube); fs.writeFileSync(at('broken.cube'), 'LUT_3D_SIZE 2\n0 0 0\n')
    // Low thumps twice a second under a steady high tone.
    const beat = Float32Array.from({ length: 96000 }, (_, i) => { const t = i / 48000; return Math.sin(t * 2 * Math.PI * 80) * Math.exp(-(t % 0.5) * 18) * 0.7 + Math.sin(t * 2 * Math.PI * 7000) * 0.1 })
    fs.writeFileSync(at('beat.wav'), wav(beat, beat))
  })
  await test('a whole film is written', async () => {
    const told = []
    await plain.ask('film', { script: `${S} sound.kick({ at: 0 }); draw(t => rect({ x: 160, y: 90, w: 320, h: 180, fill: t < 0.5 ? '#f00' : '#00f' }));` }, {}, { to: at('whole.mp4'), tell: x => told.push(x) })
    const j = await ffprobe(at('whole.mp4')), v = j.streams.filter(s => s.codec_type === 'video'), a = j.streams.filter(s => s.codec_type === 'audio')
    ok(v.length === 1 && a.length === 1); near(Number(j.format.duration), 1, 0.05); ok(v[0].profile === 'High' && v[0].color_space === 'bt709', JSON.stringify(v[0])); ok(told.length > 0)
    const c = await colour('whole.mp4', 0.9), d = await colour('whole.mp4', 0.1); ok(c[2] > 235 && c[0] < 20, `${c}`); ok(d[0] > 235 && d[2] < 20, `${d}`)
    ok(!fs.readdirSync(dir).some(f => f.startsWith('making-')), 'something was left behind')
  })
  await test('a film without a background keeps it so', async () => {
    await film("film({ size: [320, 180], fps: 24, length: 0.25, background: '#00000000' }); draw(t => rect({ x: 160, y: 90, w: 100, h: 180, fill: '#f00', opacity: 0.5 }));", 'clear.mov', { clear: true })
    const v = (await ffprobe(at('clear.mov'))).streams[0]; ok(v.codec_name === 'prores' && /^yuva444p/.test(v.pix_fmt), `${v.codec_name} ${v.pix_fmt}`)
    const [r, , , a] = await colour('clear.mov', 0); near(a, 128, 4); near(r, 128, 6)
    const j = await plain.ask('look', { script: "film({ size: [320, 180], background: '#0000ff' }); draw(t => video('m1', { t, w: W }));", names: { m1: at('clear.mov') } }, { t: 0 })
    const [x, , z] = await ffmpeg(['-i', 'pipe:0', '-vf', 'crop=2:2', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: Buffer.from(j.jpeg, 'base64') }); near(x, 128, 10); near(z, 128, 10)
  })
  await test('sound and picture are of one length', async say_ => {
    // Slow pictures, quick pictures, large and small, with music all the way and sounds past the end.
    for (const [size, length, slow] of [['1920, 1080', 5, 0], ['320, 180', 12, 0], ['640, 360', 5, 3_000_000]]) {
      const began = Date.now()
      await film(`film({ size: [${size}], length: ${length}, tempo: 100 }); sound.music({ mood: 'epic', from: 0, to: ${length} }); sound.boom({ at: ${length - 0.2} }); draw(t => { let q = 0; for (let i = 0; i < ${slow}; i++) q += i % 7; for (let i = 0; i < 40; i++) circle({ x: noise(i, t) * W, y: noise(t, i) * H, r: 40, fill: hue(i / 40) }); });`, 'length.mp4')
      for (const s of (await ffprobe(at('length.mp4'))).streams) near(Number(s.duration), length, 0.06, `${size} ${s.codec_type}`)
      say_(`${size}: ${length}s in ${((Date.now() - began) / 1000).toFixed(1)}s`); fs.rmSync(at('length.mp4'))
    }
  })
  await test('a picture keeps every value as EXR', async () => {
    const { file } = await plain.ask('picture', { script: `${S} draw(t => rect({ x: 160, y: 90, w: 320, h: 180, fill: '#ff0000' }));` }, { t: 0, exr: true })
    fs.writeFileSync(at('p.exr'), file)
    const s = (await ffprobe(at('p.exr')).catch(() => null))?.streams[0], d = await ffmpeg(['-i', at('p.exr'), '-f', 'rawvideo', '-pix_fmt', 'gbrpf32le', 'pipe:1']), f = new Float32Array(new Uint8Array(d).buffer)
    ok(!s || s.width === 320); ok(f.length === 320 * 180 * 3); near(f[320 * 180 * 2 + 5000], 1, 0.01); near(f[5000], 0, 0.01)
  })
  await test('spoken words come at the asked speed', async () => {
    const f = await plain.ask('open', { script: `${S} const s = say('one two', { at: 0, speed: 2 }); draw(t => rect({ x: 9, y: 9 }));` }); ok(f.sounds === 1, JSON.stringify(f))
    const s = await plain.ask('sound', { script: `${S} const s = say('one two', { at: 0, speed: 2 }); draw(t => rect({ x: 9, y: 9 }));` }), loud = (a, b) => s.l.subarray(a, b).some(v => Math.abs(v) > 0.02); ok(loud(0, 20000)); ok(!loud(36000, 48000), 'it goes on for too long')
  })
  await test('a script that never ends is ended, and the next one works', async () => {
    const e = new SceneEngine('slow', { outside, patience: { open: 1.5, look: 30 } }), began = Date.now()
    const x = await wrong(e.ask('open', { script: 'film({}); for (;;) {}' })); ok(x.message.startsWith('The script did not finish.'), x.message); ok(Date.now() - began < 20_000)
    const y = await e.ask('look', { script: `${S} draw(t => rect({ x: 9, y: 9 }));` }, { t: 0 }); ok(y.jpeg.length > 100)
    const busy = wrong(e.ask('open', { script: 'film({}); while (true) {}' })); setTimeout(() => e.stop(), 700); ok((await busy).cancelled === true, 'it was not stopped')
    e.stop(); ok(!e.window)
  })
  await test('stopping a film leaves nothing behind', async () => {
    const e = new SceneEngine('stopped', { outside }), p = wrong(e.ask('film', { script: "film({ size: [640, 360], length: 60 }); draw(t => rect({ x: t, y: 9 }));" }, {}, { to: at('never.mp4'), tell: x => { if (x > 0.01) e.stop() } }))
    ok((await p).cancelled); await new Promise(r => setTimeout(r, 500)); ok(!fs.readdirSync(dir).some(f => /^(making-|never)/.test(f)), String(fs.readdirSync(dir)))
  })
  await test('the bridge has all the window asks for', async () => {
    const handlers = new Map(), sent = [], wrote = []
    const { end } = register({ handle: (n, f) => handlers.set(n, f), send: (n, v) => sent.push([n, v]), app, call: async (n, a) => { if (n === 'project.filmPath') return at(`v1.${a.ending}`); if (n === 'media.facts') return { path: at('halves.mp4') }; if (n === 'dialog.write') { wrote.push(a); return } throw new Error(n) } })
    const go = (n, a) => handlers.get(`scene.${n}`)(a), script = `${S} draw(t => { rect({ x: 40 + 200 * t, y: 90 }); });`
    ok((await go('open', { worker: 'studio', job: 's1', script, given: {}, names: {} })).frames === 30)
    ok((await go('frame', [script, {}, 0.5, 0.5])).jpeg); ok((await go('sheet', { script, columns: 3 })).jpeg); ok((await go('strip', { script, t: 0.5, frames: 3 })).jpeg)
    const c = await go('check', { script, job: 's2' }); ok(Array.isArray(c.findings) && typeof c.report === 'string'); ok(sent.some(([n, v]) => n === 'scene.progress' && v.job === 's2' && v.progress > 0))
    ok((await go('sound', { script })).l.length === 48000)
    await go('picture', { script, t: 0, path: at('a.png') }); ok(wrote[0].data.length > 100); await wrong(go('picture', { script, t: 0, path: at('a.exe') }))
    ok((await go('make', { script, id: 'x', clear: false })).path === at('v1.mp4')); ok(fs.existsSync(at('v1.mp4')))
    ok((await go('frame', { script: "film({ size: [320, 180] }); draw(t => video('m1', { t, w: W }));", names: { m1: { project: 'p', media: 'm1' } }, t: 0 })).jpeg)
    await go('stop', { worker: 'studio' }); await wrong(go('open', { worker: '../x', script })); end()
  })
  // Contact sheets, for looking at. Made only where a folder for them is named.
  if (process.env.MONTART_SHEETS) {
    const { Examples } = await import('../src/scene/examples.js')
    for (const e of Examples.all) await test(`sheet of ${e.name}`, async () => fs.writeFileSync(path.join(process.env.MONTART_SHEETS, `ex-${e.name}.jpg`), Buffer.from((await plain.ask('sheet', { script: e.script }, { columns: 4, width: 1400 })).jpeg, 'base64')))
  }
  plain.stop()

  // The tests that need a canvas run inside the thread itself.
  const serve = rel => ['test/sceneThread.js', 'test/sceneCases.js'].includes(rel) ? path.join(here, '..', rel) : null, inner = new SceneEngine('inner', { outside, extra: serve, thread: '../../test/sceneThread.js', patience: { open: 60, case: 120 } })
  const names = Object.fromEntries(['halves.mp4', 'ball.mp4', 'shake.mp4', 'green.mp4', 'swap.cube', 'broken.cube', 'beat.wav'].flatMap(f => [[f, at(f)]])), script = `${S} draw(t => {});`
  for (const name of JSON.parse(process.env.MONTART_CASES)) await test(name, async say_ => { const r = await inner.ask('case', { script, names }, { name }); r.said.forEach(say_); if (r.wrong) throw new Error(r.wrong) })
  inner.stop()
  app.exit(0)
}).catch(e => { say({ name: 'the run itself', said: [], wrong: String(e?.stack ?? e) }); app.exit(1) })
