import { SceneFilm } from '../src/scene/sceneFilm.js';
import { SceneCheck } from '../src/scene/sceneCheck.js';
import { SceneWorker } from '../src/scene/sceneWorker.js';
import { Examples } from '../src/scene/examples.js';
import { Kit } from '../src/scene/kit.js';
import { Card, WAYS } from '../src/scene/effects2D.js';
import { Shaders } from '../src/scene/footage.js';
import { Path, SVG } from '../src/scene/painter.js';
import { Type } from '../src/scene/type.js';

const ok = (v, m = 'is not so') => { if (!v) throw new Error(m); };
const same = (a, b, m = '') => ok(JSON.stringify(a) === JSON.stringify(b), `${m} ${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
const near = (a, b, by, m = '') => ok(Math.abs(a - b) <= by, `${m} ${a} is not within ${by} of ${b}`);
const over = (a, b, m = '') => ok(a > b, `${m} ${a} is not over ${b}`), under = (a, b, m = '') => ok(a < b, `${m} ${a} is not under ${b}`);
const throws = async (f, m = 'nothing was thrown') => { let e = null; try { await f(); } catch (x) { e = x; } ok(e, m); return e; };
const spot = (i, x, y) => { const k = (Math.floor(i.height * y) * i.width + Math.floor(i.width * x)) * 4, a = i.data[k + 3] / 255; return { r: i.data[k] * a, g: i.data[k + 1] * a, b: i.data[k + 2] * a }; };
/** Every film made here is closed after its test. */
let open = [], ask = null;
const scene = async (script, more = {}) => { const f = await SceneFilm.open(script, { ask, ...more }); open.push(f); return f; };
/** A film about one of the files that were made beforehand; `m1` in the script stands for it, as main knows them by these names. */
const about = (file, script) => scene(script.replaceAll("'m1'", `'${file}'`), { names: { [file]: { file, stamp: '1' } } });
const film = (body, top = '', given = {}) => scene(`film({ size: [320, 180], fps: 30, length: 1, background: '#000' });\n${top}\ndraw(t => { ${body} });`, { given });
const nodes = (f, t) => f.things.settled(() => f.nodes(t));

const tests = {
  // SceneTests -------------------------------------------------------------------------------------------------
  async 'shapes stand where the script puts them'() {
    const i = await (await film("rect({ x: 80, y: 45, w: 60, h: 40, fill: '#f00' }); circle({ x: 240, y: 135, r: 20, fill: '#00ff00' });")).image(0);
    over(spot(i, 0.25, 0.25).r, 240); over(spot(i, 0.75, 0.75).g, 240); under(spot(i, 0.75, 0.25).g, 10);
  },
  async 'groups move, turn, fade and mix'() {
    const c = spot(await (await film("group({ x: 160, y: 90, scale: 2, turn: 90, opacity: 0.5 }, () => rect({ x: 30, y: 0, w: 20, h: 10, fill: '#fff' }));")).image(0), 0.5, 150 / 180); near(c.r, 128, 6);
    const d = spot(await (await film("rect({ x: 160, y: 90, w: 320, h: 180, fill: '#400000' }); rect({ x: 160, y: 90, w: 100, h: 100, fill: '#004000', mix: 'add' });")).image(0), 0.5, 0.5); near(d.r, 64, 5); near(d.g, 64, 5);
  },
  async 'a mask and a clip show only what they cover'() {
    const i = await (await film("mask(() => rect({ x: 80, y: 90, w: 160, h: 180 }), () => rect({ x: 160, y: 90, w: 320, h: 180, fill: '#00f' }));")).image(0);
    over(spot(i, 0.25, 0.5).b, 240); under(spot(i, 0.75, 0.5).b, 10);
    const j = await (await film("group({ x: 160, y: 90, clip: { w: 40, h: 40 } }, () => rect({ w: 300, h: 160, fill: '#0f0' }));")).image(0);
    over(spot(j, 0.5, 0.5).g, 240); under(spot(j, 0.75, 0.5).g, 10);
  },
  async 'words are drawn and arrive'() {
    const f = await film("text('HHH', { size: 90, reveal: { how: 'pop', k: ramp(t, 0, 0.5, 0, 1, 'linear') } });");
    const lit = async (t) => { const i = await f.image(t); let n = 0; for (let x = 0; x < 320; x += 2) for (let y = 0; y < 180; y += 2) if (i.data[(y * 320 + x) * 4] > 127) n++; return n; };
    same(await lit(0), 0); const half = await lit(0.2), all = await lit(0.9); over(half, 50); over(all, half);
  },
  async 'glow, blur, shadow, gradient and every effect draw'() {
    over(spot(await (await film("circle({ x: 160, y: 90, r: 20, fill: linear(['#f00', '#ff0']), glow: 20, shadow: 10 });")).image(0), 0.6, 0.5).r, 8);
    for (const e of ['grade', 'bloom', 'pixels', 'halftone', 'grain', 'vignette', 'split', 'rays', 'bulge', 'twirl', 'ripple', 'posterize', 'mono']) over(spot(await (await film(`group({ effects: [{ kind: '${e}', t: 0.1 }] }, () => rect({ x: 160, y: 90, w: 320, h: 180, fill: '#a08060' }));`)).image(0), 0.52, 0.5).r, 20, e);
  },
  async 'every way to the graphics card gives the same picture'({ say }) {
    const a = new OffscreenCanvas(320, 180).getContext('2d', { colorType: 'float16', willReadFrequently: true });
    a.fillStyle = '#ff2000'; a.fillRect(0, 0, 320, 90); a.fillStyle = '#0080ff80'; a.fillRect(0, 90, 320, 90);
    say(`this one uses way ${WAYS.indexOf(new Card().way) + 1}`);
    // The last way has to be right on every machine: it is what the others fall back to.
    const card = new Card(WAYS.at(-1)), b = new OffscreenCanvas(320, 180).getContext('2d', { willReadFrequently: true }); b.drawImage(card.effect('invert', [a.canvas]), 0, 0);
    const top = [...b.getImageData(160, 40, 1, 1).data], low = [...b.getImageData(160, 140, 1, 1).data]; card.close();
    [0, 223, 255, 255].forEach((v, i) => near(top[i], v, 3)); [255, 127, 0, 128].forEach((v, i) => near(low[i], v, 5));
  },
  async 'edges are found where colours meet'() {
    const i = await (await film("group({ effects: [{ kind: 'edges', amount: 1 }] }, () => { rect({ x: 160, y: 90, w: 320, h: 180, fill: '#000' }); rect({ x: 80, y: 90, w: 160, h: 180, fill: '#fff' }); });")).image(0);
    over(Math.max(...Array.from({ length: 8 }, (_, k) => spot(i, (156.5 + k) / 320, 0.5).r)), 60); under(spot(i, 0.2, 0.5).r, 10);
  },
  async 'any order gives the same picture and nothing knows the day'() {
    const f = await film('const r = random(4); for (let i = 0; i < 50; i++) circle({ x: r(320), y: r(180) + 20 * noise(t * 3, i), r: 5, fill: hue(r()) });'), a = (await f.image(0.5)).data;
    await f.image(0.9);
    const b = (await f.image(0.5)).data; ok(a.every((v, i) => v === b[i]), 'the pictures differ');
    const day = await film('text(Date.now());'); await throws(() => day.image(0));
  },
  async 'mistakes say where'({ say }) {
    const e = await throws(() => scene('film({});\n\nnothing.at.all();\ndraw(t => {});')); say(e.message); ok(e.message.includes('line 3'), e.message);
    const s = await throws(() => scene('film({});\n\nlet x = = 2;\ndraw(t => {});')); say(s.message); ok(s.message.includes('line 3'), s.message);
    await throws(() => scene('film({});'));
    const a = await film('rect({}); mesh.sphere({});'); await throws(() => nodes(a, 0));
    const b = await film("image('../../etc/passwd');"); await throws(() => b.image(0));
  },
  async 'settings can be changed from outside'() {
    const top = "const c = color('main', '#f00'); const n = number('size', 10, 5, 50);", body = 'rect({ x: 160, y: 90, w: n, h: n, fill: c });';
    over(spot(await (await film(body, top)).image(0), 0.5, 0.5).r, 240);
    const f = await film(body, top, { main: '#0000ff', size: 999 }), i = await f.image(0);
    over(spot(i, 0.57, 0.5).b, 240); under(spot(i, 0.6, 0.5).b, 10); same(f.params.size.high, 50);
  },
  async 'the shutter blurs what moves but not across a cut'() {
    const i = await (await scene("film({ size: [320, 180], fps: 10, length: 1, background: '#000', shutter: 1, taps: 8 }); draw(t => rect({ x: t < 0.1 ? 60 + t * 1600 : 300, y: 90, w: 20, h: 40, fill: '#fff' }));")).image(0), v = spot(i, 130 / 320, 0.5).r;
    ok(v >= 10 && v <= 200, `${v}`);
  },
  async 'an outline does not break the line and k does not replace the kind'() {
    same(Type.set('WIDE', { stroke: '#fff', width: 4 }).lines, 1); over(Type.set('WIDE AS THIS', { stroke: '#fff', width: 4, wrap: 300 }).lines, 1); over(Type.set('WIDE AS THIS', { width: 300 }).lines, 1);
    const n = await nodes(await film("text('A', { k: 0.5, reveal: 'rise' }); circle({});"), 0); same([n[0].k, n[0].reveal.k, n[1].w], ['text', 0.5, 100]);
  },
  async 'our words may be used as names'() {
    const f = await scene("film({ size: [320, 180] }); const line = words('Line', 'Hi'), path = [1, 2], card = 3; function star() { return 4; }\ndraw(t => { text(line, { x: path[1], y: card + star() }); }); // the end");
    same((await nodes(f, 0))[0].y, 7);
    const e = await throws(() => scene('film({});\nnothing();')); ok(e.message.includes('line 2'), e.message);
  },
  async 'outlines of every kind'() {
    same(SVG.path('M10 10h80v80H10z').box, { x: 10, y: 10, width: 80, height: 80 });
    const c = SVG.path('M0,50a50,50 0 1,0 100,0a50 50 0 1 0 -100 0').box; near(c.width, 100, 0.1); near(c.height, 100, 0.1);
    for (const s of ['L10 10', 'M0 0 z 5', 'M0 x']) await throws(() => SVG.path(s), s);
    same(Path.trimmed(SVG.path('M0 0L100 0'), 0.25, 0.5).box, { x: 25, y: 0, width: 25, height: 0 });
  },
  async 'a video is read at any moment and backwards'() {
    const f = await about('halves.mp4', "film({ size: [320, 180] }); draw(t => video('m1', { t: t, w: 160 }));");
    for (const [t, red] of [[0.1, true], [0.7, false], [0.2, true], [0.45, true], [0.55, false]]) { const c = spot(await f.image(t), 0.5, 0.5); same([c.r > 200, c.b > 200], [red, !red], `${t}`); }
    under(spot(await f.image(0), 0.1, 0.1).r, 20);
    const g = await scene("film({}); draw(t => video('m9'));"); await throws(() => g.image(0));
  },
  async 'the worker answers and says what is wrong'() {
    const w = new SceneWorker(ask);
    await throws(() => w.handle({ do: 'look' }));
    const a = await w.handle({ do: 'open', script: "film({ size: [640, 360], length: 2 }); cut(1); marker(0.5, 'Here'); number('n', 3, 0, 9); draw(t => rect({ x: 9, y: 9 }));" });
    same([a.frames, a.params.n.value, a.markers[0].label], [60, 3, 'Here']);
    const i = await createImageBitmap(new Blob([Uint8Array.fromBase64((await w.handle({ do: 'look', t: 99, side: 320 })).jpeg)])); same(i.width, 320);
    await throws(() => w.handle({ do: 'open', script: 'nonsense(' }));
    await throws(() => w.handle({ do: 'look' }), 'a script that does not open leaves none behind');
  },
  async 'a script reaches nothing outside'({ say }) {
    // `Function` gives the real outside, whatever names are hidden.
    const f = await film("text(JSON.stringify(found));", "const g = (function () {}).constructor('return globalThis')(), found = ['fetch','XMLHttpRequest','WebSocket','EventSource','Worker','importScripts','indexedDB','caches','postMessage','BroadcastChannel','WebTransport'].filter((n) => typeof g[n] !== 'undefined').concat(Object.keys(g.navigator), typeof require, typeof process, typeof g.navigator.storage);");
    same(JSON.parse((await nodes(f, 0))[0].text), ['gpu', 'undefined', 'undefined', 'undefined']);
    const p = await film("text(globalThis.__was ?? '');", "import('https://example.com/a.js').then(() => { globalThis.__was = 'loaded'; }, (e) => { globalThis.__was = 'refused'; });");
    for (let i = 0; i < 40 && !(await nodes(p, 0))[0]?.text; i++) await new Promise((r) => setTimeout(r, 50));
    same((await nodes(p, 0))[0].text, 'refused');
    for (const [what, args] of [['bytes', { name: '/etc/passwd' }], ['bytes', { name: '__proto__' }], ['begin', { width: 2, height: 2 }], ['reel', { name: 'nope' }], ['anything', {}]]) say((await throws(() => ask(what, args), what)).message);
    same((await ask('near', { name: 'swap.cube', relative: '../../../../../../etc/passwd' })).length, 0);
  },

  async 'the finders of faces and people start and find nobody in an empty picture'() {
    const p = { width: 320, height: 240, data: new Uint8ClampedArray(320 * 240 * 4).fill(128) };
    same(await ask('faces', p), []); same(await ask('bodies', p), []);
    const m = await ask('person', p); ok(m.width > 0 && m.data.length === m.width * m.height); under(m.data.reduce((a, b) => a + b, 0) / m.data.length, 60);
  },

  // FootageTests -----------------------------------------------------------------------------------------------
  async 'a moving thing is followed and a word sits on it'() {
    const f = await about('ball.mp4', "film({ size: [640, 360], length: 1.5 }); const p = track.point('m1', { x: 120, y: 180, size: 76 }); draw(t => { const q = on(p.at(t), [640, 360], { w: W }); rect({ x: q.x, y: q.y, w: 10, h: 10 }); });");
    for (const t of [0.1, 0.7, 1.3]) { const n = (await nodes(f, t))[0]; near(n.x, 120 + t * 220, 12, `at ${t}`); near(n.y, 180 + 40 * Math.sin(t * 3), 12, `at ${t}`); }
  },
  async 'a shaking video is held steady'() {
    const f = await about('shake.mp4', "film({ size: [640, 360], length: 1.5 }); const p = track.shake('m1', { calm: 0.6 }); draw(t => { const q = p.at(t); rect({ x: q.x, y: q.y }); });");
    // What is taken away is the shake itself.
    for (let k = 12; k < 34; k++) { const t = k / 30, n = (await nodes(f, t))[0], s = Math.sin(t * 40) * 9; near(n.x, -s, 3.5, `at ${t}`); near(n.y, s / 2, 3, `at ${t}`); }
  },
  async 'a green screen goes and the rest stays'() {
    const i = await (await about('green.mp4', "film({ size: [320, 180], length: 0.2, background: '#0000ff' }); draw(t => video('m1', { t, w: W, key: '#00b140' }));")).image(0), out = spot(i, 0.1, 0.5), keep = spot(i, 0.5, 0.5);
    over(out.b, 235); under(out.g, 20); near(keep.r, 192, 14); under(keep.b, 125);
  },
  async 'a colour table and its mistakes'() {
    const script = (f) => `film({ size: [320, 180] }); draw(t => group({ effects: [{ kind: 'lut', src: '${f}' }] }, () => rect({ x: 160, y: 90, w: 320, h: 180, fill: '#ff2000' })));`, names = { 'swap.cube': { file: 'swap.cube', stamp: '1' }, 'broken.cube': { file: 'broken.cube', stamp: '1' } };
    const c = spot(await (await scene(script('swap.cube'), { names })).image(0), 0.5, 0.5); under(c.r, 6); over(c.b, 250); near(c.g, 32, 4);
    const b = await scene(script('broken.cube'), { names }); await throws(() => b.image(0));
  },
  async 'a shader paints and a wrong one says so'({ say }) {
    const c = spot(await (await scene("film({ size: [320, 180] }); draw(t => shader('return vec4(p.x, p.y, a.x, 1.0);', { a: [0.5] }));")).image(0), 0.8, 0.2); near(c.r, 204, 4); near(c.g, 51, 4); near(c.b, 128, 4);
    const b = await scene("film({}); draw(t => shader('return nonsense;'));"); say((await throws(() => b.image(0))).message);
    // Whole numbers where one with a point is meant, and the Mac's own names, work too.
    const d = spot(await (await scene("film({ size: [320, 180] }); draw(t => shader('float3 c = float3(0); for (int i = 0; i < 4; i++) { c.x += 1 / 8.0; } if (i2(p) > 2) { c.y = 1; } return float4(saturate(c), 1);'.replace('i2(p)', 'p.x * 4'), {}));")).image(0), 0.8, 0.2); near(d.r, 128, 4); near(d.g, 255, 4);
  },
  async 'a shader cannot reach a file'() {
    const card = new Card(), s = new Shaders(card), none = [[], [], [], []];
    for (const b of ['\n#include "/x"\nreturn vec4(1.0);', '\n%:include "/x"\nreturn vec4(1.0);', '\n??=include "/x"\nreturn vec4(1.0);', '\n#\\\ninclude "/x"\nreturn vec4(1.0);', 'return vec4(1.0); } static float4 more() { return vec4(1.0);', 'if (t > 0) { return vec4(1.0);']) await throws(() => s.paint(b, 4, 4, 0, none), b);
    s.paint('vec4 c = a; if (p.x > 0.5) { c.r = 1.0; } return c;', 4, 4, 0, none); card.close();
  },
  async 'a sound moves the picture'() {
    const f = await about('beat.wav', "film({ size: [320, 180], length: 2 }); const l = listen('m1', { band: 'low' }), h = listen('m1', { band: 'high' }); draw(t => rect({ x: l.at(t), y: h.at(t) }));");
    over((await nodes(f, 0.52))[0].x, 0.7); under((await nodes(f, 0.95))[0].x, 0.35); over((await nodes(f, 0.95))[0].y, 0.7);
  },
};

// CheckTests ---------------------------------------------------------------------------------------------------
const box = "rect({ x: 160, y: 90, w: 100, h: 60, fill: '#888' });";
const small = (body, { top = '', length = 1, fps = 30, size = '[320, 180]' } = {}) => scene(`film({ size: ${size}, fps: ${fps}, length: ${length}, background: '#000' });\n${top}\ndraw(t => { ${body} });`);
const check = async (body, o = {}) => SceneCheck.run(await small(body, o), { loop: o.loop ?? false });
const expect = async (rule, body, o) => { const f = await check(body, o); ok(f.some((x) => x.rule === rule), `no ${rule}: ${SceneCheck.report(f)}`); return f; };
const clean = async (body, o) => { const f = await check(body, o); ok(!f.length, `${body}: ${SceneCheck.report(f)}`); };
Object.assign(tests, {
  async 'words in and out of the picture'({ say }) {
    const c = (await check("text('Launch day', { x: 290, size: 24 });")).find((f) => f.rule === 'cut-off'); ok(c?.serious); same([c.frame, c.until], [0, 29]); say(c.text);
    ok(c.text.includes('"Launch day"') && c.text.includes('past the right edge from 0.0s to 1.0s'), c.text);
    await expect('outside', "text('Gone', { x: 600, size: 24 });"); await expect('title-safe', "text('Edge', { x: 6, size: 24, align: 'left' });"); await clean("text('Edge', { x: 18, size: 24, align: 'left' });");
    // Sliding in from outside and leaving again is how films move.
    await clean("text('Hello', { x: ramp(t, 0, 0.4, -200, 160), size: 24 });", { length: 1.5 }); await clean("text('Hello', { x: ramp(t, 1.2, 1.5, 160, 600, 'leave'), size: 24 });", { length: 1.5 }); await clean("text('Ticker words go by', { x: 400 - t * 400, size: 24, loose: true });");
  },
  async 'words over words and too small'() {
    await expect('overlap', "text('First', { y: 90, size: 24 }); text('Second', { y: 96, size: 24 });"); await clean("text('First', { y: 70, size: 24 }); text('Second', { y: 100, size: 24 });"); await clean("text('Echo', { y: 90, size: 24, fill: '#777' }); text('Echo', { y: 88, size: 24 });");
    await expect('small', "text('tiny words', { size: 3 });"); ok(!(await check("text('small words', { size: 7 });")).some((f) => f.rule === 'small'));
  },
  async 'contrast is read from the picture'() {
    await expect('contrast', "text('Dim words', { size: 30, fill: '#333' });"); await clean("text('Grey words', { size: 30, fill: '#999' });"); await expect('contrast', "rect({ x: 160, y: 90, w: 300, h: 100, fill: '#eee' }); text('Pale', { size: 30, fill: '#fff' });");
    // The outline is what the letters stand against.
    await clean("rect({ x: 160, y: 90, w: 300, h: 100, fill: '#eee' }); text('Edged', { size: 40, fill: '#fff', stroke: '#000' });"); await clean("text('Edged', { size: 40, fill: '#000', stroke: '#fff' });");
  },
  async 'words stay long enough to read'() {
    await expect('too-brief', "if (t < 0.4) text('Blink', { size: 30 });"); await clean("if (t < 0.7) text('Blink', { size: 30 });"); await expect('too-brief', "if (t < 0.9) text('one two three four', { size: 20 });", { length: 1.5 }); await clean("if (t < 1.2) text('one two three four', { size: 20 });", { length: 1.5 });
    // A counter and words being typed are one thing to read.
    await clean('text(String(Math.floor(t * 30)), { size: 30 });'); await clean("text('Typed out'.slice(0, 1 + Math.floor(t * 30)), { size: 30, x: 80, align: 'left' });", { length: 1.5 });
  },
  async 'blank and frozen'() {
    ok((await expect('empty', ''))[0].serious); await expect('blank', 'if (t > 1.4) rect({ x: 40 + t * 40, y: 90, w: 40, h: 40 });', { length: 2, fps: 10 }); await clean('if (t > 0.7) rect({ x: 40 + t * 40, y: 90, w: 40, h: 40 });', { length: 2, fps: 10 });
    await expect('frozen', box, { length: 5, fps: 10 }); await clean(box, { length: 3.5, fps: 10 });
  },
  async 'three flashes a second pass and four do not'() {
    const flash = (hz, w, c) => `rect({ x: 160, y: 90, w: ${w}, h: 180, fill: Math.floor(t * ${hz * 2} + 1e-6) % 2 ? '${c}' : '#000' }); rect({ x: 5, y: 5, w: 8, h: 8, fill: '#888' });`, has = (l) => l.some((f) => f.rule === 'flashing');
    for (const fps of [30, 60]) { const a = await check(flash(3, 320, '#fff'), { length: 3, fps }), b = await check(flash(4, 320, '#fff'), { length: 3, fps }); ok(!has(a), SceneCheck.report(a)); ok(b.some((f) => f.rule === 'flashing' && f.serious), SceneCheck.report(b)); }
    ok(!has(await check(flash(5, 60, '#fff'), { length: 2 }))); await expect('flashing', flash(5, 160, '#f00'), { length: 2 }); ok(!has(await check(flash(3, 320, '#f00'), { length: 2 })));
  },
  async 'flickers, jumps and cuts'() {
    await expect('flicker', `${box} if (Math.round(t * 30) == 15) rect({ x: 60, y: 40, w: 80, h: 60 });`); ok(!(await check(`${box} if (t > 0.5) rect({ x: 60, y: 40, w: 80, h: 60 });`)).some((f) => f.rule === 'flicker'));
    const two = `rect({ x: 160, y: 90, w: 320, h: 180, fill: t < 0.5 ? '#246' : '#a63' }); ${box}`;
    await expect('jump', two); await clean(two, { top: 'cut(0.5);' }); await clean(`rect({ x: 160, y: 90, w: 320, h: 180, fill: blend('#246', '#a63', ramp(t, 0.2, 0.8, 0, 1, 'linear')) }); ${box}`); await expect('empty-cut', box, { top: 'cut(0.5);' });
    await expect('loop', 'rect({ x: 40 + t * 200, y: 90, w: 40, h: 40 });', { loop: true }); await clean('rect({ x: 160 + 100 * Math.sin(t * TAU), y: 90, w: 40, h: 40 });', { loop: true });
  },
  async 'values that make no sense'() {
    await expect('bad-number', `rect({ x: 1 / 0, y: 90 }); ${box}`); await expect('bad-number', `path([[0, 0], [0 / 0, 10]], { stroke: '#fff' }); ${box}`); await expect('opacity', `rect({ x: 60, y: 90, opacity: 1.5 }); ${box}`); await expect('colour', `rect({ x: 60, y: 90, w: 20, h: 20, fill: 'red' }); ${box}`);
    const o = await check("rect({ x: 60, y: 90, colour: '#f00' }); text('Hi', { siz: 20 });"); for (const w of ['fill', 'size']) ok(o.some((f) => f.text.includes(`Did you mean ${w}?`)), SceneCheck.report(o));
    await expect('unknown-option', `group({ effects: [{ kind: 'blom' }] }, () => ${box.slice(0, -1)});`); await expect('missing-picture', `image('nothing.png'); ${box}`); await expect('wrap', `text('Edged', { size: 40, wrap: 4 }); ${box}`);
    await expect('size', `rect({ x: 60, y: 90, w: 0, h: 20 }); ${box}`, { length: 1.5, fps: 10 }); await clean(`rect({ x: 60, y: 90, w: ramp(t, 0, 0.5, 0, 40), h: 20 }); circle({ x: 200, y: 90, r: 20 }); ${box}`);
    await expect('too-many', `for (let i = 0; i < 4100; i++) rect({ x: i % 320, y: 90, w: 1, h: 1 }); ${box}`, { length: 0.1, fps: 10 }); await expect('slow', `if (t > 0.45 && t < 0.55) { let s = 0; for (let i = 0; i < 4e7; i++) s += Math.sin(i); } ${box}`, { fps: 10 }); await expect('script', `if (t > 0.5) nothing(); ${box}`);
  },
  async sounds() {
    const f = await small(box, { top: 'sound.note({ at: 0 });' }), n = 48000, tone = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.05) * 0.5 * Math.min(1, (n - i) / 4800));
    const rules = async (a, of = f) => (await SceneCheck.run(of, { heard: () => ({ left: a, right: a }) })).map((x) => x.rule);
    same(await rules(tone), []); same(await rules(new Float32Array(n)), ['silent']); same(await rules(tone.map((v) => Math.max(-1, Math.min(1, v * 4)))), ['clipping']); same(await rules(Float32Array.from({ length: n }, (_, i) => Math.cos(i * 0.001) * 0.5)), ['click']);
    const hit = async (b) => rules(tone, await small(b, { top: 'sound.hit({ at: 0.5 });' })); same(await hit(box), ['hit']); same(await hit(`${box} if (t >= 0.5) rect({ x: 40, y: 40, w: 30, h: 30 });`), []);
  },
  async 'good films have nothing to say'({ say }) {
    const card = `film({ size: [1280, 720], fps: 30, length: 4, background: linear(['#101828', '#1d2b4a'], 90) });
      draw(t => { circle({ x: 1040 - t * 12, y: 170, r: 90, fill: '#f2a23a', opacity: ramp(t, 0, 0.6, 0, 1) }); text('Launch day', { x: 640, y: 330, size: 130, reveal: { how: 'rise', k: ramp(t, 0.1, 1.0, 0, 1, 'linear') } });
      text('Everything you made, in one place', { x: 640, y: 450, size: 44, fill: '#c9d4ea', opacity: ramp(t, 0.8, 1.3, 0, 1) }); rect({ x: 640, y: 530, w: ramp(t, 1.0, 1.8, 0, 360), h: 8, round: 4, fill: '#f2a23a' }); });`;
    const montage = `film({ size: [720, 1280], fps: 30, length: 4, tempo: 120 }); cut(1, 2, 3); for (let i = 0; i < 8; i++) sound.kick({ at: beat(i) }); for (let i = 1; i < 4; i++) sound.hit({ at: i });
      const shots = [['Plan', '#14324a'], ['Build', '#4a1f3d'], ['Test', '#1f4a32'], ['Ship', '#3d2a12']];
      draw(t => { const i = Math.min(3, Math.floor(t + 1e-6)), x = t - i; rect({ x: 360, y: 640, w: 720, h: 1280, fill: shots[i][1] }); circle({ x: 360, y: 420, r: 150 + 25 * pulse(t), fill: hue(i / 4 + 0.05, 0.7, 0.62) }); text(shots[i][0], { x: 360, y: 800, size: 150, reveal: { how: 'pop', k: clamp(x / 0.2) } }); });`;
    for (const script of [card, montage]) {
      const f = await scene(script), n = f.seconds * 48000, tone = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.03) * 0.3 * Math.min(1, (n - i) / 4800)), began = performance.now(), found = await SceneCheck.run(f, { heard: () => ({ left: tone, right: tone }) });
      say(`checked in ${((performance.now() - began) / 1000).toFixed(2)}s`); ok(!found.length, SceneCheck.report(found)); over((await SceneCheck.sheet(f)).height, 100);
    }
  },
  async 'ten seconds are checked quickly'({ say }) {
    const f = await small("rect({ x: 960, y: 540, w: 1920, h: 1080, fill: radial(['#234', '#000']) }); for (let i = 0; i < 60; i++) circle({ x: 960 + 700 * Math.cos(t + i), y: 540 + 400 * Math.sin(t * 1.3 + i), r: 20, fill: hue(i / 60) }); group({ glow: 20 }, () => rect({ x: 960, y: 800, w: 400, h: 30, fill: '#fa0' })); text('Ten seconds of film', { x: 960, y: 300, size: 120, stroke: '#000' });", { length: 10, size: '[1920, 1080]' });
    let told = 0; const began = performance.now(), found = await SceneCheck.run(f, { progress: (x) => { told = x; return true; } }), took = (performance.now() - began) / 1000;
    say(`10 s at 1080p checked in ${took.toFixed(2)}s`); for (const x of found) say(`${x.rule}: ${x.text}`); under(took, 10); same(told, 1); await throws(() => SceneCheck.run(f, { progress: () => false }));
  },
  async 'sheet, strip, compare and report'() {
    const f = await small('rect({ x: 40 + t * 200, y: 90, w: 40, h: 40 });', { length: 2 }), s = await SceneCheck.sheet(f, { columns: 4, width: 1200 }); same(s.width, 1200); near(s.height, 8 + 3 * (164 + 22 + 8), 3); same((await SceneCheck.strip(f, 0.5, 3)).width, 1200);
    const a = await f.image(0), b = await f.image(0.5); same(SceneCheck.compare(a, a).share, 0); const d = SceneCheck.compare(a, b); near(d.share, 2 * 1600 / 57600, 0.003); same(d.box, { x: 20, y: 70, width: 140, height: 40 });
    same(SceneCheck.report([]), 'Nothing found.'); same(SceneCheck.report([{ rule: 'blank', frame: 3, until: 9, text: 'Blank.', serious: false }]), '0 serious, 1 warnings.\nwarning  frame 3-9  [blank]  Blank.');
  },
});

// KitTests -----------------------------------------------------------------------------------------------------
/** One call of every piece, with what it needs to stand by itself. `t` is its own time. */
const samples = [
  ["title", "title(t, { kicker: 'Montart', text: 'Say what is wrong. Watch it change.', sub: 'A free video editor for the Mac.' })"],
  ["subtitle", "subtitle(t, { words: speech('Every word is lit as it is said, two lines at a time, and never cut off.', 0) })"],
  ["lowerThird", "lowerThird(t, { name: 'Alex Rivera', role: 'Editor and narrator' })"],
  ["kinetic", "kinetic(t, { mode: 'stack', words: 'CUT|ON THE|BEAT', every: 0.5 })"],
  ["counter", "counter(t, { to: 1284500, prefix: '$', label: 'frames looked over', roll: true, dur: 2 })"],
  ["bigNumber", "bigNumber(t, { to: 98.6, decimals: 1, suffix: '%', label: 'on time' })"],
  ["quote", "quote(t, {})"],
  ["list", "list(t, { title: 'Three moves', items: ['Watch the film through', 'Say what is wrong with it', 'Undo what you do not like'] })"],
  ["marquee", "marquee(t, { rows: 4 })"],
  ["highlight", "highlight(t, {})"],
  ["underline", "underline(t, { text: 'Cut less, but cut better', mark: 'better' })"],
  ["typewriter", "typewriter(t, { text: 'Start with a sentence. The rest of the film follows from it.' })"],
  ["scramble", "scramble(t, {})"],
  ["wordSwap", "wordSwap(t, {})"],
  ["glitch", "glitch(t, {})"],
  ["credits", "credits(t, { from: H * 0.75, speed: 40 })"],
  ["endCard", "endCard(t, { url: 'Open source, free for good' })"],
  ["chapter", "chapter(t, { number: 2, title: 'The part where it all comes together' })"],
  ["outlineFill", "outlineFill(t, {})"],
  ["pathText", "pathText(t, {})"],
  ["barChart", "barChart(t, { title: 'Where an hour goes', note: 'Minutes', unit: ' min' })"],
  ["racingBars", "racingBars(t, { title: 'What gets used' })"],
  ["lineChart", "lineChart(t, { title: 'Films finished', labels: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug'], compare: [10,12,14,17,19,22,25,28] })"],
  ["areaChart", "areaChart(t, { title: 'Minutes watched', values: [120, 340, 280, 610, 900, 1240] })"],
  ["donut", "donut(t, { title: 'Where the time goes' })"],
  ["progress", "progress(t, {})"],
  ["ring", "ring(t, { label: 'of the film is checked' })"],
  ["timeline", "timeline(t, { title: 'One week, one film' })"],
  ["table", "table(t, { title: 'What you can export', hot: 1 })"],
  ["compare", "compare(t, {})"],
  ["stats", "stats(t, {})"],
  ["dotMap", "dotMap(t, { title: 'Made anywhere' })"],
  ["gauge", "gauge(t, { unit: '%', label: 'of the voice is clear' })"],
  ["browser", "browser(t, {})"],
  ["phone", "phone(t, {})"],
  ["laptop", "laptop(t, {})"],
  ["terminal", "terminal(t, {})"],
  ["codeWindow", "codeWindow(t, { highlight: [3] })"],
  ["cursor", "button(t, { x: W * 0.5, y: H * 0.5 }), cursor(t, {})"],
  ["keycaps", "keycaps(t, { keys: ['cmd', 'shift', 'Z'], label: 'Bring it back' })"],
  ["chat", "chat(t, {})"],
  ["notification", "notification(t, {})"],
  ["toggle", "toggle(t, {})"],
  ["button", "button(t, {})"],
  ["searchBox", "searchBox(t, {})"],
  ["spotlight", "(title(5, { text: 'Find the moment' }), spotlight(t, { w: W * 0.6, h: 300, label: 'This one line' }))"],
  ["arrow", "arrow(t, { label: 'start here' })"],
  ["scribble", "(title(5, { text: 'Once' }), scribble(t, {}))"],
  ["checklist", "checklist(t, {})"],
  ["gridLines", "gridLines(t, {})"],
  ["dotGrid", "dotGrid(t, {})"],
  ["waves", "waves(t, {})"],
  ["contours", "contours(t, {})"],
  ["blobs", "blobs(t, {})"],
  ["flowLines", "flowLines(t, {})"],
  ["starfield", "starfield(t, {})"],
  ["rays", "rays(t, {})"],
  ["paper", "paper(t, { theme: 'paper' })"],
  ["confetti", "confetti(t, { loop: true })"],
  ["halftone", "halftone(t, {})"],
  ["grain", "(rect({ x: W/2, y: H/2, w: W, h: H, fill: '#555555' }), grain(t, {}))"],
  ["person", "['stand','walk','run','wave','jump','point','think','cheer'].forEach((p, i) => person(t, { pose: p, x: W * (0.14 + 0.24 * (i % 4)), y: H * (i < 4 ? 0.46 : 0.93), size: Math.min(W * 0.3, H * 0.4), mood: ['happy','flat','glad','happy','surprised','happy','thinking','glad'][i] }))"],
  ["face", "['rest','closed','small','open','wide','round','teeth'].forEach((m, i) => face(t, { mouth: m, x: W * (0.16 + 0.22 * (i % 4)), y: H * (i < 4 ? 0.3 : 0.7), r: Math.min(W, H) * 0.09, mood: i === 0 ? 'sad' : 'happy' }))"],
];
const kinds = ['cut', 'dissolve', 'wipe', 'slide', 'push', 'iris', 'blinds', 'zoom', 'whip', 'morph', 'tiles', 'ink', 'bars'];
const sampleScript = (w, h) => `film({ size: [${w}, ${h}], length: ${samples.length * 10}, background: '#0e0e10' });
const S = [${samples.map(([n, s]) => `['${n}', t => { ${s}; }]`).join(',\n')}];
draw(t => { const missing = __pieces.filter(n => !S.some(s => s[0] === n)); if (missing.length) throw new Error('no sample for ' + missing); if (t >= S.length * 10 - 0.001) return; const i = Math.floor(t / 10); S[i][1](t - i * 10); });`;
const settledWords = async (f, t) => { const out = []; f.done(await f.picture(t, 0.1, (m) => { if (m.kind === 'text' && !m.loose && m.opacity > 0.6) out.push(m); })); return out; };
// The boxes hold the room above and below the letters, which is larger in the fonts of Windows, so a little of it may leave the picture.
const outside = (l, s) => l.filter(({ box: b }) => b.x < -3 || b.y < -3 - b.height * 0.08 || b.x + b.width > s.width + 3 || b.y + b.height * 0.92 > s.height + 3).map((m) => `${m.text.slice(0, 24)} ${Object.values(m.box).map(Math.trunc)}`);
/** Words lying on other words. The boxes hold the room above and below the letters, so only the middle of each counts. */
const crossing = (l) => {
  const out = [], inner = ({ box: b }) => [b.x + 1, b.y + b.height * 0.22, b.x + b.width - 1, b.y + b.height * 0.78], area = (p) => (p[2] - p[0]) * (p[3] - p[1]);
  l.forEach((a, i) => { for (const b of l.slice(i + 1)) if (a.text !== b.text) { const p = inner(a), q = inner(b), w = Math.min(p[2], q[2]) - Math.max(p[0], q[0]), h = Math.min(p[3], q[3]) - Math.max(p[1], q[1]); if (w > 0 && h > 0 && w * h > 0.12 * Math.min(area(p), area(q))) out.push(`${a.text.slice(0, 20)} / ${b.text.slice(0, 20)}`); } });
  return out;
};
const every = async (w, h, progress) => {
  const f = await scene(sampleScript(w, h)), bad = [];
  for (const [i, [name]] of samples.entries()) {
    progress(i / samples.length);
    for (const at of [0, 0.2, 0.7, 2.2, 6]) { try { f.done(await f.picture(i * 10 + at, 0.1)); } catch (e) { bad.push(`${name} at ${at}: ${e.message}`); } }
    try {
      if (!(await nodes(f, i * 10 + 2.2)).length) bad.push(`${name} draws nothing`);
      for (const at of [2.6, 6]) { const m = await settledWords(f, i * 10 + at), out = outside(m, f.size), x = ['person', 'face', 'spotlight', 'scribble', 'pathText'].includes(name) ? [] : crossing(m); if (out.length) bad.push(`${name} at ${at}: words outside ${out}`); if (x.length) bad.push(`${name} at ${at}: words on words ${x}`); }
    } catch (e) { bad.push(`${name}: ${e.message}`); }
  }
  ok(!bad.length, bad.join('\n'));
};
Object.assign(tests, {
  async 'every example has its sound'({ progress }) { for (const e of Examples.all) { progress(0.5); const s = await (await scene(e.script)).sound(); ok(s.left.some((v) => Math.abs(v) > 0.05), e.name); } },
  'every piece draws wide': ({ progress }) => every(1920, 1080, progress),
  'every piece draws tall': ({ progress }) => every(1080, 1920, progress),
  async 'every piece leaves when told'() { for (const n of ['title', 'lowerThird', 'quote', 'stats', 'browser', 'chat', 'endCard']) { const f = await scene(`film({ size: [640, 360], length: 4 }); draw(t => ${n}(t, { out: 2 }));`); ok((await nodes(f, 1.5)).length, n); ok(!(await nodes(f, 3)).length, n); } },
  async 'every move goes from one to the other'() {
    const f = await scene(`film({ size: [320, 180], length: 20, background: '#000' }); const K = ${JSON.stringify(kinds)}; const all = c => () => rect({ x: W/2, y: H/2, w: W, h: H, fill: c });
      draw(t => { const i = Math.floor(t); transition(K[i], (t - i) * 1.25, all('#ff0000'), all('#0000ff'), { edge: '#00ff00', colors: ['#00ff00'] }); });`);
    for (const [i, k] of kinds.entries()) { const a = await f.image(i), b = await f.image(i + 0.85); over(spot(a, 0.5, 0.5).r, 230, k); over(spot(b, 0.5, 0.5).b, 230, k); under(spot(b, 0.04, 0.9).r, 25, k); await f.image(i + 0.4); }
    const g = await scene("film({}); draw(t => transition('nope', 0.5, () => {}, () => {}));"); await throws(() => nodes(g, 0));
  },
  async 'numbers count and land'() {
    const f = await scene("film({ length: 5 }); draw(t => counter(t, { to: 12500, prefix: '$', roll: t > 3, dur: 2 }));"), said = async (t) => (await nodes(f, t)).flatMap((n) => n.children ?? [n]).filter((n) => n.k === 'text').map((n) => n.text).join('');
    same(await said(2.9), '$12,500'); same(await said(4), '$12,500'); ok(await said(0.3) !== '$12,500');
  },
  async helpers() { same((await nodes(await scene(`film({ size: [800, 600], length: 1 });
const bad = [];
const q = fit('A rather long line of words that will not fit', 300, { size: 90 });
if (measure('A rather long line of words that will not fit', q).w > 300.5) bad.push('fit');
const c = gridOf(6, { cols: 3, box: { x: 0, y: 0, w: 320, h: 210 }, gap: 10 });
if (c.length !== 6 || Math.abs(c[5].right - 320) > 0.01 || Math.abs(c[5].bottom - 210) > 0.01) bad.push('gridOf');
const r = reach([0, 0], [100, 0], 60, 60, 1);
if (Math.abs(Math.hypot(...r.joint) - 60) > 0.01 || Math.abs(Math.hypot(r.joint[0] - 100, r.joint[1]) - 60) > 0.01) bad.push('reach');
const s = speech('map feet', 1);
if (mouthAt(s, 0) !== 'rest' || mouthAt(s, 0.97) !== 'closed' || mouthAt(s, s[1].at) !== 'teeth') bad.push('mouth ' + mouthAt(s, 0.97) + mouthAt(s, s[1].at));
if (morph(outline('circle'), outline('square'), 0.5, 48).length !== 48) bad.push('morph');
draw(t => text(bad.join(' ') || 'ok'));`), 0))[0].text, 'ok'); },
  async 'a script may use the piece names for its own'() { await nodes(await scene("film({}); const title = 'x', list = [1], card = 2, row = 3; let face = 1; draw(t => text(title));"), 0); },
  async 'themes and the guide'() {
    same((await nodes(await scene("film({ length: 1 }); theme('paper'); draw(t => { theme('signal'); title(5, { text: 'A' }); });"), 0))[0].fill, '#1d1b17');
    for (const n of (await nodes(await scene("film({}); draw(t => text(__pieces.join(' ')));"), 0))[0].text.split(' ')) ok(Kit.guide.includes(n), `${n} is not in the guide`);
  },
  async 'someone in 3D stands, walks and talks'() {
    const f = await scene(`const a = actor({ style: 'spiky', glasses: true }), said = speech('Papa and mama', 0), bad = [];
const flat = (o, m) => [o, ...(o.objects ?? []).flatMap((x) => flat(x))];
const mouth = (t) => Math.max(0, ...flat(a.at(t, { talk: said })).filter((x) => x.material?.color === '#4a1512').map((x) => x.scale[1]));
if (mouth(5) !== 0) bad.push('the mouth is open at rest');
if (!(Math.max(...[...Array(40).keys()].map((i) => mouth(i / 40))) > 0.05)) bad.push('the mouth never opens');
for (const pose of ['stand', 'talk', 'wave', 'point', 'think', 'cheer', 'walk', 'run']) for (let t = 0; t < 3; t += 0.1) {
  const all = flat(a.at(t, { pose, look: [1, 1, 3], point: [2, 1, 1] }));
  if (JSON.stringify(all).match(/null|NaN/) && all.some((x) => [...(x.at ?? []), ...(x.quat ?? []), ...(Array.isArray(x.scale) ? x.scale : [x.scale ?? 1])].some((v) => !Number.isFinite(v)))) bad.push(pose + ' has no place at ' + t);
  const shoes = all.filter((x) => x.material?.color === '#f4f1ea').map((x) => x.at[1]);
  if (shoes.length !== 2 || Math.min(...shoes) > 0.03 || Math.min(...shoes) < -0.03) bad.push(pose + ' leaves the ground ' + shoes);
}
const m = shape('Mask', [[0, [[0, 0], [100, 0], [100, 100]]], [2, [[100, 0], [200, 0], [200, 100]]]]);
if (m.at(1)[0][0] !== 50 || m.at(9)[0][0] !== 100 || m.at(-1)[0][0] !== 0) bad.push('the outline does not move');
film({ size: [200, 200], length: 1, background: '#000000' });
if (bad.length) throw new Error(bad.slice(0, 5).join('; '));
draw((t) => cutout(shape_(t), () => rect({ x: 100, y: 100, w: 200, h: 200, fill: '#ff0000' }), { out: t > 0.5, smooth: false }));
const shape_ = () => [[0, 0], [100, 0], [100, 200], [0, 200]];`); same(f.params.Mask.kind, 'shape');
    const red = async (t, x) => (await f.image(t)).data[(100 * 200 + x) * 4] / 255; over(await red(0, 40), 0.9); under(await red(0, 160), 0.1); under(await red(0.8, 40), 0.1); over(await red(0.8, 160), 0.9);
  },
});
/** One test for each example. */
for (const e of Examples.all) tests[`example ${e.name} draws every half second`] = async ({ say, progress }) => {
  const f = await scene(e.script), bad = [], began = performance.now(); ok(f.seconds >= 5 && f.seconds <= 20, `${f.seconds}`); ok(f.score.length);
  for (let i = 0; i <= Math.trunc(f.seconds * 2); i++) {
    const t = Math.min(i / 2, f.seconds - 1 / f.fps); progress(t / f.seconds);
    try {
      // Settled words: those that stand where they will still stand a moment later, not on their way through a transition.
      const later = await settledWords(f, Math.min(t + 0.1, f.seconds - 0.001)), m = (await settledWords(f, t)).filter((a) => later.some((b) => b.text === a.text && Math.abs(b.box.x - a.box.x) < 3 && Math.abs(b.box.y - a.box.y) < 3));
      bad.push(...outside(m, f.size).map((b) => `${t}s outside: ${b}`), ...crossing(m).map((b) => `${t}s crossing: ${b}`));
    } catch (x) { bad.push(`${t}s ${x.message}`); }
  }
  say(`${((performance.now() - began) / 1000).toFixed(1)}s`); ok(!bad.length, bad.slice(0, 8).join('\n'));
};
tests['there are examples enough, one of them tall'] = async () => { over(Examples.all.length, 7); ok(Examples.all.some((e) => { const s = /size:\s*\[(\d+),\s*(\d+)\]/.exec(e.script); return s && Number(s[2]) > Number(s[1]); })); };

export const CASES = Object.fromEntries(Object.entries(tests).map(([name, body]) => [name, async (o) => { ask = o.ask; open = []; try { await body(o); } finally { for (const f of open) f.close(); } }]));
export const NAMES = Object.keys(CASES);
