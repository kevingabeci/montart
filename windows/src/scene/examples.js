// Complete films, each with its own look. They are what a new film can start from. The scripts are the same as in Examples.swift.

const gold = `film({ size: [1920, 1080], fps: 30, length: 5, tempo: 100, background: '#050507' });
const word = words('Word', 'MONTART');
const metal = choice('Metal', 'gold', ['gold', 'rose-gold', 'chrome', 'copper']);
const title = mesh.text({ text: word, size: 1, depth: 0.28, bevel: 0.035, weight: 800, foot: true });
const dust = sim.particles({ emitters: [{ at: [0, 0.6, 0.2], rate: 90, dir: [0, 1, 0], spread: 180, speed: 0.25, radius: 2.6, life: 4, size: 0.008, colors: ['#ffe3a0', '#ffb347'] }], gravity: -0.03, drag: 0.8, curl: 0.4 });
sound.music({ mood: 'epic', from: 0, to: 5, gain: -2 });
sound.whoosh({ at: 0.2 });
sound.boom({ at: 1.2 });
draw((t) => {
  const go = ramp(t, 0, 5, 0, 1, 'out');
  scene3d({
    camera: { at: [mix(-2.4, 0.7, go), mix(0.3, 0.75, go), mix(3.4, 5.6, go)], look: [mix(-0.7, 0, go), 0.42, 0], fov: 38, aperture: 0.02 },
    sky: { top: '#30333c', bottom: '#08080a', strength: 0.9, seen: '#050507' },
    lights: [
      { kind: 'panel', at: [mix(-4, 4, go), 2.6, 4.5], size: [1, 3], color: '#ffe2b8', strength: 0.9, seen: false },
      { kind: 'panel', at: [-5, 1.6, 1.5], size: [2, 3], color: '#ffd9a0', strength: 0.6, seen: false },
      { kind: 'panel', at: [0, 4, -2.5], size: [6, 0.5], color: '#9fbcff', strength: 0.8, seen: false },
    ],
    floor: { color: '#08080b', rough: 0.22 },
    objects: [{ ...title, material: metal }, dust.at(t)],
    samples: 48,
  });
  rect({ x: W / 2, y: H / 2, w: W, h: H, fill: '#000', opacity: 1 - ramp(t, 0, 0.5) + ramp(t, 4.6, 5) });
});`;

const dominoes = `film({ size: [1920, 1080], fps: 30, length: 7, tempo: 120, background: '#f3efe6' });
const first = color('Colour', '#ee7563');
const path = Array.from({ length: 9 }, (_, i) => [-2.6 + i * 0.65, Math.sin(i * 0.9) * 0.75]);
const run = sim.bodies({ dominoes: [{ path, count: 46, size: [0.07, 0.46, 0.24], push: 1.3 }] });
const tile = mesh.box({ size: [0.07, 0.46, 0.24], bevel: 0.012 });
const paint = [first, '#f2b84b', '#4aa38c', '#35607f'];
run.hits.filter((h) => h.force > 0.05).slice(0, 160).forEach((h, i) => sound.strike({ at: h.t, material: 'wood', force: h.force, gain: -10 }));
sound.music({ mood: 'playful', from: 0, to: 7, gain: -8 });
draw((t) => {
  const go = ramp(t, 0, 5.5, 0, 1, "both");
  scene3d({
    camera: { at: [mix(-3.8, 2.4, go), mix(1.3, 2.7, go), mix(2.6, 4.2, go)], look: [mix(-1.8, 0.5, go), 0.15, 0], fov: 36, aperture: 0.015 },
    sky: { sun: { turn: -40, height: 38, strength: 1.2 }, top: '#dfe9f5', bottom: '#fff6e8', strength: 0.45, seen: '#f3efe6' },
    floor: { color: '#f3efe6', rough: 0.7 },
    objects: [{ ...run.at(t), ...tile, colors: paint, material: 'glossy-plastic' }],
    samples: 48,
  });
  text('Start One Thing', { x: W / 2, y: 170, size: 104, weight: 800, fill: '#22252b', opacity: ramp(t, 5.4, 5.9), blur: 0 });
});`;

const product = `film({ size: [1920, 1080], fps: 30, length: 6, tempo: 96, background: '#10131a' });
const name = words('Name', 'Glow Cup');
const line = words('Line', 'Porcelain, poured by hand');
const glaze = color('Glaze', '#2f6f6a');
const cup = mesh.lathe({ profile: [[0, 0], [0.24, 0], [0.27, 0.03], [0.33, 0.3], [0.36, 0.66], [0.335, 0.66], [0.3, 0.3], [0.24, 0.07], [0, 0.06]] });
const handle = mesh.tube({ path: [[0.33, 0.52, 0], [0.5, 0.54, 0], [0.55, 0.38, 0], [0.48, 0.22, 0], [0.31, 0.2, 0]], r: 0.032 });
const drink = mesh.disc({ r: 0.342 });
const steam = sim.smoke({ size: [1, 1.6, 1], res: 48, emitters: [{ at: [0, 0.05, 0], r: 0.16, amount: 1.2 }], fade: 0.5 });
sound.music({ mood: 'warm', from: 0, to: 6, gain: -2 });
sound.ding({ at: 1.4, gain: -8 });
draw((t) => {
  const go = ramp(t, 0, 6, 0, 1, "both");
  scene3d({
    camera: { at: [mix(1.5, 0.9, go), mix(0.7, 1.05, go), mix(1.9, 2.3, go)], look: [0.55, 0.42, 0], fov: 34, aperture: 0.025, focus: [0, 0.4, 0.3] },
    sky: { top: '#5a6578', bottom: '#1b1f28', strength: 0.8, seen: '#10131a' },
    lights: [{ kind: 'panel', at: [-2, 2.4, 1.6], size: [1.4, 1.4], color: '#fff0da', strength: 1.7, seen: false }, { kind: 'panel', at: [-1.6, 1.6, -2], size: [0.6, 2], color: '#8fc7ff', strength: 1.2, seen: false }],
    floor: { color: '#171b24', rough: 0.6 },
    objects: [
      { turn: [0, mix(-30, 25, go), 0], objects: [{ ...cup, material: { like: 'porcelain', color: glaze } }, { ...handle, material: { like: 'porcelain', color: glaze } }] },
      { ...drink, at: [0, 0.55, 0], material: { color: '#3a1c0d', rough: 0.05, coat: 1 } },
      { ...steam.at(t), at: [0, 0.6, 0], color: '#ffffff', density: 4 },
    ],
    samples: 128,
  });
  text(name, { x: 1340, y: 470, size: 120, weight: 800, fill: '#fff', opacity: ramp(t, 1.2, 1.8) });
  text(line, { x: 1340, y: 570, size: 40, fill: '#dfe5ee', opacity: ramp(t, 1.6, 2.2) });
});`;

const talk = `film({ size: [1920, 1080], fps: 30, length: 9, tempo: 96, background: '#f2c9a8' });
const first = words('First Line', 'Hi! We made a video editor.');
const second = words('Second Line', 'And you just tell it what to change.');
const one = color('First Shirt', '#ff6a5c'), two = color('Second Shirt', '#2f6f6a');
const a = say(first, { at: 0.7, voice: 'en-GB' }), b = say(second, { at: a.end + 0.35, voice: 'en-US' });
const mira = actor({ style: 'bob', shirt: one }), leo = actor({ style: 'curly', skin: '#8a5a3c', hair: '#1c1310', shirt: two, glasses: true, seed: 4 });
const turn = b[0].at - 0.15, both = b.end + 0.6;
cut(turn, both);
sound.music({ mood: 'playful', from: 0, to: 9, gain: -9 });
sound.pop({ at: both, gain: -6 });
draw((t) => {
  const shot = t < turn ? 0 : t < both ? 1 : 2, x = [-0.42, 0.42, 0][shot], close = shot < 2, apart = close ? 0.42 : 0.62;
  const eye = close ? [x + (shot ? 0.35 : -0.35), 1.2, mix(2.15, 2.0, clamp((t - [0, turn][shot]) / 3))] : [0, 1.2, mix(4.7, 4.5, clamp((t - both) / 3))];
  scene3d({
    camera: { at: eye, look: [x, close ? 1.08 : 0.98, 0], fov: 32 },
    sky: { studio: true, strength: 0.7, seen: '#f2c9a8' },
    lights: [{ kind: 'panel', at: [-1.8, 2.6, 2.4], size: [1.4, 1.4], look: [0, 1, 0], color: '#fff6ec', strength: 1.05, seen: false }],
    floor: '#eebd98', samples: 32,
    objects: [
      mira.at(t, { at: [-apart, 0, 0], turn: 8, talk: a, look: shot === 1 ? [0.42, 1.25, 0.1] : eye, pose: shot === 2 ? 'wave' : 'talk', from: both }),
      leo.at(t, { at: [apart, 0, 0], turn: -8, talk: b, look: shot === 0 ? [-0.42, 1.25, 0.1] : eye, pose: shot === 2 ? 'cheer' : 'talk', from: both }),
    ],
  });
  if (close) subtitle(t, { words: shot ? b : a });
  else text('Montart', { y: 130, size: 120, weight: 800, fill: '#3a2418', reveal: { how: 'rise', k: ramp(t, both, both + 0.6, 0, 1, 'linear') } });
});`;

const launch = `film({ length: 16, tempo: 120, background: '#0e0e10' });
theme('ink');

sound.music({ mood: 'driving', from: 0, to: 16 });
sound.impact({ at: 0.1 }); sound.whoosh({ at: 1.3 }); sound.kick({ at: 1.5 });
sound.whoosh({ at: 3.0 });
sound.pop({ at: 4.0 }); sound.pop({ at: 5.5 });
for (let i = 0; i < 8; i++) sound.key({ at: 4.1 + i * 0.07 });
sound.click({ at: 6.0 }); sound.whoosh({ at: 6.1 }); sound.ding({ at: 7.0 });
sound.key({ at: 8.0 }); sound.click({ at: 8.07 }); sound.whoosh({ at: 8.3 });
sound.whoosh({ at: 9.4 });
for (let i = 0; i < 4; i++) sound.hat({ at: 9.9 + i * 0.5 });
sound.riser({ at: 11.6, for: 1.0 }); sound.impact({ at: 12.7 }); sound.ding({ at: 13.7 });

const ground = () => rect({ x: W / 2, y: H / 2, w: W, h: H, fill: '#0e0e10' });

function opening(t) {
  ground();
  gridLines(t, { step: 120, color: '#ffffff08' });
  lineUp(t - 0.1, 'Say what is wrong.', 440, '#f4f1ea');
  lineUp(t - 1.3, 'Watch it change.', 640, '#ff5a36');
  const k = ramp(t, 1.9, 2.6, 0, 1, 'glide');
  if (k > 0) rect({ x: 160 + 800 * k, y: 790, w: 1600 * k, h: 3, fill: '#313137' });
  if (t > 2.0) text('MONTART', { x: 160, y: 850, size: 30, weight: 700, spacing: 0.4, align: 'left', fill: '#a09c93', opacity: ramp(t, 2, 2.6) });
}
function lineUp(t, s, y, c) {
  if (t <= 0) return;
  group({ clip: { x: 960, y: y + 8, w: 1920, h: 200 } }, () =>
    text(s, { x: 160, y: y + ramp(t, 0, 0.7, 190, 0), size: 150, weight: 800, spacing: -0.035, align: 'left', fill: c, loose: t < 0.7 }));
}

// A small editor: picture, side panel and timeline.
function editor(t) {
  ground();
  const cut = ramp(t, 3.1, 3.8, 0, 1, 'whip'), back = ramp(t, 5.3, 5.9, 0, 1, 'whip'), trimmed = cut - back;
  const q = ramp(t, 0, 0.8);
  group({ x: 960, y: 540 + (1 - q) * 120, fromX: 960, fromY: 540, scale: 0.95 + 0.05 * q + Math.max(0, t - 0.8) * 0.004 }, () => {
    card({ x: 960, y: 540, w: 1720, h: 940, round: 24, fill: '#161619', stroke: '#2c2c32' });
    for (let i = 0; i < 3; i++) circle({ x: 134 + i * 28, y: 108, r: 8, fill: '#46464d' });
    text('Summer trip.mov', { x: 960, y: 108, size: 26, weight: 600, fill: '#8f8d88' });
    // The picture: a quiet landscape, so that a change in the film is seen.
    const view = { x: 565, y: 405, w: 890, h: 500 };
    group({ clip: { ...view, round: 12 } }, () => {
      const push = 1 + trimmed * 0.08 + t * 0.006;
      group({ x: 565, y: 405, scale: push, fromX: 565, fromY: 405 }, () => {
        rect({ x: 565, y: 405, w: 890, h: 500, fill: linear(['#24333f', '#c9825a'], 90) });
        circle({ x: 760 - trimmed * 180, y: 420, r: 66, fill: '#ffd9a0' });
        path('M100 520C260 430 380 470 500 510S760 440 1030 500V700H100Z', { fill: '#5b3f3a' });
        path('M100 600C300 520 470 590 640 570S900 560 1030 590V700H100Z', { fill: '#2a2326' });
      });
      text(trimmed > 0.5 ? 'Day one' : 'So, um, hello', { x: 565, y: 590, size: 46, weight: 700, fill: '#ffffff', shadow: 14 });
    });
    rect({ x: 1420, y: 505, w: 2, h: 700, fill: '#2c2c32' });
    text('Montazhier', { x: 1470, y: 190, size: 30, weight: 700, align: 'left', fill: '#f4f1ea' });
    chat(t, { x: 1622, y: 440, w: 340, h: 430, size: 30, typing: true, messages: [
      { from: 'me', text: 'The start drags.', at: 1.0 },
      { from: 'them', text: 'Cut the first seven seconds.', at: 2.9 },
    ] });
    // Timeline.
    rect({ x: 960, y: 680, w: 1720, h: 2, fill: '#2c2c32' });
    const x0 = 140, lost = 230 * trimmed;
    const clip = (x, w, c, name) => { if (w < 4) return; rect({ x: x + w / 2, y: 760, w: w - 6, h: 96, round: 10, fill: c }); if (w > 130) text(name, { x: x + 20, y: 760, size: 23, weight: 600, align: 'left', fill: '#101012' }); };
    clip(x0, 360 - lost, blend('#ff5a36', '#8a8780', 1 - show(t, 2.3, 3.2)), 'Intro');
    clip(x0 + 360 - lost, 330, '#d8d3c8', 'The road');
    clip(x0 + 690 - lost, 260, '#b7b2a7', 'Lunch');
    clip(x0 + 950 - lost, 300, '#d8d3c8', 'The lake');
    for (let i = 0; i < 150; i++) { const x = x0 + i * 8.3; if (x < x0 + 1250 - lost) rect({ x: x + 2, y: 860, w: 4, h: 6 + 46 * noise(i * 0.35, 2) * (i < 40 ? 0.35 : 1), round: 2, fill: '#4b6b62' }); }
    const head = x0 + 40 + ramp(t, 0.5, 6, 0, 620, 'linear');
    rect({ x: head, y: 802, w: 4, h: 210, fill: '#ffffff' });
    circle({ x: head, y: 697, r: 10, fill: '#ffffff' });
    text(trimmed > 0.5 ? '02:11' : '02:18', { x: 1470, y: 760, size: 62, weight: 700, align: 'left', font: 'mono', spacing: 0, fill: trimmed > 0.5 ? '#ff5a36' : '#f4f1ea' });
  });
  keycaps(t - 4.6, { keys: ['ctrl', 'Z'], press: 0.65, x: 565, y: 330, size: 120, out: 1.5 });
}

function features(t) {
  ground();
  text('Edit by hand. Or ask.', { x: 160, y: 300, size: 96, weight: 800, spacing: -0.03, align: 'left', fill: '#f4f1ea', opacity: ramp(t, 0.1, 0.5) });
  list(t - 0.3, { x: 160, y: 650, width: 1600, size: 58, every: 0.5, items: ['Cut, trim, speed, captions and looks', 'Write "too slow here" on a moment', 'Shorts from your best moments, with captions', 'A check for cut off words before you export'] });
}

draw(t => {
  transition('push', ramp(t, 2.9, 3.4, 0, 1, 'linear'), () => opening(t + 0.25), () => {
    transition('wipe', ramp(t, 9.3, 9.9, 0, 1, 'linear'), () => editor(t - 3), () => {
      transition('iris', ramp(t, 12.4, 13.1, 0, 1, 'linear'), () => features(t - 9.4), () => {
        ground();
        rays(t, { y: 450, color: '#ff5a3610' });
        endCard(t - 12.7, { title: 'Montart', sub: 'A free video editor for Windows', button: 'Get it free', url: 'Open source. Your videos stay on your PC.' });
      }, { y: 450 });
    }, { dir: 'left' });
  }, { dir: 'up' });
});`;

const beatType = `film({ length: 10, tempo: 120, background: '#efe7d4' });
const cream = '#efe7d4', black = '#141211', red = '#e23b22';

sound.music({ mood: 'punchy', from: 0, to: 10 });
for (let i = 0; i < 16; i++) { sound.kick({ at: beat(i) }); sound.hat({ at: beat(i + 0.5) }); if (i % 2) sound.snare({ at: beat(i) }); }
sound.riser({ at: beat(10), for: beat(2) });
sound.impact({ at: beat(12) }); sound.chord({ at: beat(16), pitch: 'C3', for: 2 }); sound.impact({ at: beat(16) });
cut(beat(1), beat(2), beat(3), beat(4), beat(5), beat(6), beat(7), beat(8), beat(12), beat(16));

const fill = (c) => rect({ x: W / 2, y: H / 2, w: W, h: H, fill: c });
const big = (t, s, col, o = {}) => kinetic(t, { words: [s], at: [0], colors: [col], drift: 0.05, ...o });
const tag = (s, col, i) => {
  text(s, { x: 90, y: 90, size: 30, weight: 700, spacing: 0.3, align: 'left', fill: col });
  text(String(i).padStart(2, '0') + ' / 08', { x: W - 90, y: 90, size: 30, weight: 700, font: 'mono', spacing: 0, align: 'right', fill: col });
};

const shots = [
  (t) => { fill(cream); circle({ x: 1560, y: 760, r: spring(t, 0, 0, 260), fill: red }); big(t, 'CUT', black); tag('ON THE BEAT', black, 1); },
  (t) => { fill(red); rect({ x: W / 2, y: 930, w: ramp(t, 0, 0.4, 0, W - 180), h: 34, fill: cream }); big(t, 'TRIM', cream); tag('THE DRAG', cream, 2); },
  (t) => { fill(black); for (let i = 0; i < 9; i++) rect({ x: 100 + i * 215, y: 940, w: 150, h: ramp(t - i * 0.015, 0, 0.3, 0, 60 + 90 * noise(i, 3)), fill: red }); big(t, 'DROP', cream); tag('THE DEAD AIR', cream, 3); },
  (t) => { fill(cream); group({ x: 320, y: 790, turn: ramp(t, 0, 0.5, -90, 0, 'back') }, () => rect({ w: 230, h: 230, fill: black })); big(t, 'ZOOM', red, { x: 1060 }); tag('ON THE FACE', black, 4); },
  (t) => { fill(black); ellipse({ x: 960, y: 540, w: ramp(t, 0, 0.45, 1400, 1760), h: ramp(t, 0, 0.45, 600, 900), fill: null, stroke: red, width: 26 }); big(t, 'SLOW', cream, { width: 1200 }); tag('LET IT BREATHE', cream, 5); },
  (t) => { fill(red); path([[1500, 620], [1800, 800], [1500, 980]], { closed: true, fill: black, opacity: ramp(t, 0, 0.15) }); big(t, 'PLAY', black); tag('WATCH IT BACK', black, 6); },
  (t) => { fill(cream); big(t, 'AGAIN', black); rect({ x: 960, y: 540, w: ramp(t, 0.1, 0.4, 0, 1800), h: 30, fill: red }); tag('UNDO IF YOU MUST', black, 7); },
  (t) => { fill(black); big(t, 'EXPORT', cream); progress(t, { y: 930, w: 1400, label: 'Writing the film', value: 1, dur: 0.45, delay: 0, theme: { fg: cream, line: '#34302c', accent: red, body: 'sans' } }); tag('DONE', cream, 8); },
];

draw(t => {
  const i = Math.floor(t / beat(1) + 1e-6);
  if (i < 8) return shots[i](t - beat(i));
  if (i < 12) {
    fill(cream);
    kinetic(t, { mode: 'stack', words: ['SAY', 'WHAT IS', 'WRONG'], at: [beat(8), beat(9), beat(10)], colors: [black, black, red], width: 1500 });
  } else if (i < 16) {
    fill(red);
    kinetic(t, { mode: 'stack', words: ['WATCH', 'IT', 'CHANGE'], at: [beat(12), beat(13), beat(14)], colors: [cream, black, cream], width: 1200 });
  } else {
    const s = t - beat(16);
    fill(black);
    rect({ x: 960, y: 540, w: 1920, h: ramp(s, 0, 0.5, 1080, 8), fill: red });
    if (s > 0.25) {
      text('MONTART', { x: 960, y: 400, size: 250, font: 'HelveticaNeue-CondensedBlack', fill: cream, reveal: { how: 'rise', k: ramp(s, 0.25, 0.9, 0, 1, 'linear') } });
      text('THE FREE VIDEO EDITOR FOR THE MAC', { x: 960, y: 680, size: 44, weight: 700, spacing: 0.24, fill: cream, opacity: ramp(s, 0.6, 1) });
    }
  }
});`;

const data = `film({ length: 16, tempo: 90, background: '#f3eee3' });
theme('paper');

sound.music({ mood: 'calm', from: 0, to: 16 });
sound.note({ at: 0.1, pitch: 'C4', for: 0.6 }); sound.note({ at: 0.5, pitch: 'G4', for: 0.8 });
sound.whoosh({ at: 2.6 });
for (let i = 0; i < 5; i++) sound.pop({ at: 3.35 + i * 0.09 });
sound.ding({ at: 4.6 });
sound.whoosh({ at: 7.4 }); sound.riser({ at: 8.2, for: 2.2 }); sound.ding({ at: 10.4 });
sound.whoosh({ at: 11.6 });
for (let i = 0; i < 3; i++) sound.click({ at: 11.9 + i * 0.18 });
sound.chord({ at: 14.0, pitch: 'C4', for: 1.8 });

const foot = (n) => text('Figures are an example, not a study.  ' + n + ' / 3', { x: W - 134, y: H - 56, size: 22, weight: 500, align: 'right', fill: '#8a8272' });
const sheet = (t, f) => { paper(t); f(); };

draw(t => {
  transition('slide', ramp(t, 2.5, 3.1, 0, 1, 'linear'), () => sheet(t, () => {
    text('AN HOUR AT THE DESK', { x: 160, y: 300, size: 28, weight: 700, spacing: 0.3, align: 'left', fill: '#c2431f', opacity: ramp(t, -0.3, 0.4) });
    highlight(t + 0.15, { text: 'Where does the\\nediting time go?', mark: 'time', kind: 'underline', align: 'left', x: 160, y: 560, size: 150, at: 1.0 });
  }), () => {
    transition('slide', ramp(t, 7.3, 7.9, 0, 1, 'linear'), () => sheet(t, () => {
      barChart(t - 3.0, { title: 'Most of it is the fine cut', note: 'Minutes in an hour of editing', unit: ' min', w: 1600, h: 800, y: 520, data: [['Import', 6], ['Rough cut', 11], ['Fine cut', 24], ['Sound', 12], ['Titles', 7]] });
      arrow(t - 4.8, { from: [1420, 330], to: [1070, 390], label: 'trim, check, trim again', bend: 0.25, color: '#1f5f5b' });
      foot(1);
    }), () => {
      transition('slide', ramp(t, 11.5, 12.1, 0, 1, 'linear'), () => sheet(t, () => {
        areaChart(t - 7.7, { title: 'It gets faster when you stop redoing', note: 'Films finished in a month', w: 1600, h: 800, y: 520, dur: 2.4, values: [2, 3, 3, 5, 6, 9, 11, 14], labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'] });
        foot(2);
      }), () => sheet(t, () => {
        text('What to take from it', { x: 160, y: 240, size: 84, font: 'serif', weight: 700, align: 'left', fill: '#1d1b17', opacity: ramp(t, 11.9, 12.4) });
        stats(t - 11.9, { y: 600, hot: 0, items: [{ value: 24, suffix: ' min', label: 'go on the fine cut' }, { value: 7, suffix: 'x', label: 'more films by August' }, { value: 1, label: 'sentence to ask for a change' }] });
        foot(3);
      }));
    });
  });
});`;

const code = `film({ length: 15, tempo: 120, background: '#111112' });
theme('mono');

sound.music({ mood: 'focused', from: 0, to: 15 });
for (let i = 0; i < 46; i++) sound.key({ at: 0.9 + i * 0.075 });
sound.pop({ at: 5.0 });
sound.click({ at: 7.6 }); sound.whoosh({ at: 8.0 }); sound.ding({ at: 8.6 });
sound.kick({ at: 9.0 }); sound.kick({ at: 10.0 }); sound.kick({ at: 11.0 });
sound.whoosh({ at: 11.9 }); sound.impact({ at: 12.4 });

const before = "film({ length: 4, tempo: 120 });\\n\\ndraw(t => {\\n  dotGrid(t);\\n  title(t, {\\n    text: 'Hello',\\n  });\\n});";
const after = "film({ length: 4, tempo: 120 });\\n\\ndraw(t => {\\n  dotGrid(t);\\n  title(t, {\\n-   text: 'Hello',\\n+   text: 'On the beat',\\n+   kicker: 'new',\\n  });\\n});";

// What the script on the left draws, shown small.
function preview(t, changed) {
  const b = { x: 1530, y: 480, w: 640, h: 360 };
  rect({ ...b, w: 656, h: 376, round: 18, fill: '#2a2a2d' });
  group({ clip: { ...b, round: 12 } }, () => {
    rect({ ...b, fill: '#0e0e10' });
    const step = 40, list_ = [];
    for (let i = 0; i < 16; i++) for (let j = 0; j < 9; j++) list_.push([1230 + i * step, 320 + j * step, 1.5 + 2.5 * noise(i * 0.4, j * 0.4, t * 0.6)]);
    dots(list_, { fill: '#ffffff40' });
    const loop_ = changed ? ((t % 1) + 1) % 1 : Math.min(t, 1);
    const q = ease.snap(loop_ / 0.45), s = changed ? 1 + 0.06 * pulse(t, 2) : 1;
    if (changed) text('NEW', { x: 1530, y: 420, size: 20, weight: 700, spacing: 0.3, fill: '#d8f34e', opacity: q });
    text(changed ? 'On the beat' : 'Hello', { x: 1530, y: 490 + (1 - q) * 40, size: changed ? 68 : 84, weight: 800, fill: '#f4f1ea', opacity: q, scale: s, loose: q < 1 });
  });
  circle({ x: 1232, y: 700, r: 9, fill: '#d8f34e', opacity: 0.4 + 0.6 * pulse(t, 1) });
  text('preview', { x: 1256, y: 700, size: 24, font: 'mono', weight: 500, spacing: 0, align: 'left', fill: '#8a8a86' });
  rect({ x: 1530, y: 746, w: 640, h: 6, round: 3, fill: '#2a2a2d' });
  const k = (t % 4) / 4;
  rect({ x: 1210 + 320 * k, y: 746, w: 640 * k, h: 6, round: 3, fill: '#d8f34e' });
  for (let i = 0; i < 8; i++) rect({ x: 1212 + i * 80, y: 768, w: 3, h: i % 2 ? 8 : 16, fill: '#55555a' });
}

draw(t => {
  transition('bars', ramp(t, 11.8, 12.8, 0, 1, 'linear'), () => {
    rect({ x: W / 2, y: H / 2, w: W, h: H, fill: '#111112' });
    text('A film is a script', { x: 110, y: 110, size: 58, font: 'mono', weight: 700, align: 'left', fill: '#ececea', reveal: { how: 'type', k: ramp(t, -0.2, 0.7, 0, 1, 'linear') } });
    const changed = t >= 8.3;
    if (t < 7.2) codeWindow(t - 0.4, { code: before, reveal: 'type', cps: 24, x: 605, y: 600, w: 990, h: 700, size: 36 });
    else codeWindow(t - 6.6, { code: after, x: 605, y: 600, w: 990, h: 700, size: 36, changeAt: 1.4, reveal: 'all' });
    if (t > 4.4) group({ opacity: ramp(t, 4.4, 5), y: ramp(t, 4.4, 5.2, 60, 0) }, () => preview(changed ? t - 8.3 : t - 4.4, changed));
    chat(t, { x: 1530, y: 870, w: 640, h: 200, size: 32, typing: false, messages: [{ from: 'me', text: 'Land it on the beat.', at: 6.0 }] });
    cursor(t, { path: [{ at: 6.4, x: 1800, y: 980 }, { at: 7.6, x: 700, y: 640, click: true }, { at: 9.6, x: 1840, y: 950 }] });
  }, () => {
    rect({ x: W / 2, y: H / 2, w: W, h: H, fill: '#111112' });
    halftone(t, { color: '#d8f34e16', step: 40, angle: 20, max: 0.42 });
    scramble(t - 12.4, { text: 'MONTART', y: 450, size: 210, dur: 1.0 });
    text('write it, watch it, keep it', { x: W / 2, y: 660, size: 44, font: 'mono', weight: 500, fill: '#8a8a86', reveal: { how: 'type', k: ramp(t, 13.2, 14.2, 0, 1, 'linear') } });
  }, { colors: ['#d8f34e', '#ececea'], n: 6 });
});`;

const logo = `film({ length: 8, tempo: 100, background: '#10382c' });
theme('forest');
const cream = '#f2e9d6', orange = '#ff8a3d';

sound.riser({ at: 0.2, for: 1.3 });
sound.whoosh({ at: 0.3 }); sound.click({ at: 1.5 });
sound.whoosh({ at: 2.0 }); sound.impact({ at: 2.45 }); sound.click({ at: 3.3 }); sound.impact({ at: 3.35 });
sound.chord({ at: 3.9, pitch: 'F3', for: 3 }); sound.ding({ at: 4.3 });
sound.music({ mood: 'warm', from: 3.9, to: 8 });

// The mark: an M made as one solid shape.
const M = 'M-210 160V-160H-110L0 -20L110 -160H210V160H110V-20L0 118L-110 -20V160Z';

draw(t => {
  rect({ x: W / 2, y: H / 2, w: W, h: H, fill: '#10382c' });
  contours(t, { color: '#f2e9d60d', accent: '#f2e9d638', levels: 7, scale: 620, speed: 0.06 });
  const move = ramp(t, 3.7, 4.35, 0, 1, 'whip');
  const cx = mix(960, 560, move), size = mix(1, 0.72, move);
  // The outline draws itself, then fills from below.
  const drawn = ramp(t, 0.3, 1.5, 0, 1, 'glide'), up = ramp(t, 1.4, 2.0, 0, 1, 'whip');
  const apart = ramp(t, 2.45, 2.7, 0, 1, 'snap') - ramp(t, 3.15, 3.35, 0, 1, 'leave');
  const thud = show(t, 3.35, 3.6, 0.05, 0.22);
  group({ x: cx, y: 540, scale: size * (1 + 0.05 * thud) }, () => {
    if (t < 2.45) {
      if (drawn > 0) path(M, { fill: null, stroke: cream, width: 6, trim: [0, drawn] });
      if (up > 0) group({ clip: { x: 0, y: 160 - 160 * up, w: 460, h: 320 * up } }, () => path(M, { fill: cream }));
    } else {
      // Cut in two along the playhead, slid apart and joined.
      group({ x: -34 * apart, y: -46 * apart, clip: { x: -130, y: 0, w: 260, h: 420 } }, () => path(M, { fill: cream }));
      group({ x: 34 * apart, y: 46 * apart, clip: { x: 130, y: 0, w: 260, h: 420 } }, () => path(M, { fill: t > 3.35 ? cream : blend(cream, orange, apart) }));
    }
  });
  const head = ramp(t, 2.0, 2.45, -700, 0, 'whip') + ramp(t, 3.4, 3.9, 0, 800, 'leave');
  if (t > 2.0 && t < 3.9) {
    rect({ x: 960 + head, y: 540, w: 8, h: 560, fill: orange });
    path([[936 + head, 232], [984 + head, 232], [984 + head, 256], [960 + head, 282], [936 + head, 256]], { closed: true, fill: orange });
  }
  if (t > 4.2) {
    group({ clip: { x: 1270, y: 540, w: 1060, h: 340 } }, () => {
      const q = ramp(t, 4.25, 5.1);
      text('Montart', { x: 770 - (1 - q) * 300, opacity: clamp(q * 3), y: 505, size: 230, font: 'AvenirNext-Bold', spacing: -0.035, align: 'left', fill: cream, loose: q < 1 });
    });
    text('Cut by asking.', { x: 780, y: 662 + ramp(t, 4.7, 5.4, 30, 0), size: 52, font: 'AvenirNext-Medium', align: 'left', fill: orange, opacity: ramp(t, 4.7, 5.3) });
  }
  group({ opacity: ramp(t, 5.6, 6.2) }, () => text('A FREE VIDEO EDITOR FOR THE MAC', { x: 960, y: 960, size: 28, weight: 700, spacing: 0.34, fill: '#9db8a9' }));
  grain(t, { amount: 0.07 });
});`;

const explainer = `film({ length: 18, tempo: 100, background: '#f7e6c8' });
theme('warm');

const hello = speech('Editing used to eat my evenings.', 3.0);
const ask = speech('Now I just say what is wrong.', 6.0);
const show_ = speech('Montazhier makes the change, right in front of me.', 9.6);
const undo = speech('And if I hate it? Undo.', 14.0);
const said = [...hello, ...ask, ...show_, ...undo];

sound.music({ mood: 'playful', from: 0, to: 18 });
for (let i = 0; i < 8; i++) sound.click({ at: 0.15 + i * 0.32 });
sound.pop({ at: 2.7 });
for (const w of said) sound.note({ at: w.at, pitch: 'E4', for: 0.08, volume: 0.25 });
sound.pop({ at: 6.9 }); sound.whoosh({ at: 9.2 });
sound.pop({ at: 10.6 }); sound.pop({ at: 11.6 }); sound.pop({ at: 12.6 });
sound.ding({ at: 13.0 }); sound.key({ at: 15.6 }); sound.whoosh({ at: 15.7 }); sound.ding({ at: 16.4 });

function room(t) {
  rect({ x: W / 2, y: H / 2, w: W, h: H, fill: '#f7e6c8' });
  rect({ x: W / 2, y: 985, w: W, h: 190, fill: '#e9cfa0' });
  // A window, which goes before the cards come, and a plant.
  group({ opacity: 1 - ramp(t, 9.6, 10.3, 0, 1, 'both') }, () => {
  rect({ x: 1530, y: 390, w: 420, h: 400, round: 210, fill: '#bfe0d8' });
  circle({ x: 1600, y: 320, r: 46, fill: '#ffd27a' });
  path('M1322 520C1400 470 1470 500 1530 530S1660 490 1738 520V590H1322Z', { fill: '#7fb3a3' });
  rect({ x: 1530, y: 390, w: 10, h: 400, fill: '#fff6e4' }); rect({ x: 1530, y: 420, w: 420, h: 10, fill: '#fff6e4' });
  });
  for (let i = 0; i < 5; i++) group({ x: 165, y: 840, turn: -52 + i * 26 + Math.sin(t * 1.3 + i) * 3 }, () => ellipse({ y: -105 - (i % 2) * 30, w: 62, h: 190, fill: i % 2 ? '#2d6e62' : '#3f8a78' }));
  path([[100, 828], [230, 828], [210, 930], [120, 930]], { closed: true, fill: '#df4f24' });
}

draw(t => {
  room(t);
  const arrive = 2.6;
  const speed = strideSpeed(640, 'walk');
  const x = t < arrive ? 560 - speed * (arrive - t) : ramp(t, 9.0, 9.8, 560, 480, 'both');
  const pose = t < arrive ? 'walk' : t < 3.0 ? 'stand' : t < 4.4 ? 'wave' : t < 10.0 ? 'stand' : t < 13.6 ? 'point' : t < 16.0 ? 'stand' : 'cheer';
  const mood = t > 15.6 ? 'glad' : t > 3 && t < 5.8 ? 'flat' : t > 14 && t < 15 ? 'surprised' : 'happy';
  person(t, {
    x, y: 932, size: 640, pose, mood, talk: said, shirt: '#df4f24',
    at: pose === 'wave' ? 3.0 : pose === 'point' ? 10.0 : pose === 'cheer' ? 16.0 : undefined,
    point: [920, t < 11.5 ? 300 : t < 12.5 ? 430 : 560],
  });
  title(t - 0.4, { kicker: 'How it works', text: 'Just ask', x: 560, y: 190, size: 130, width: 800, out: 8.4 });
  chat(t, { x: 1010, y: 480, w: 560, h: 200, size: 42, messages: [{ from: 'me', text: 'Cut the slow start.', at: 6.9 }], out: 9.2 });
  if (t > 9.4) {
    const steps = [['1', 'Watch your film'], ['2', 'Say what is wrong'], ['3', 'Undo anything']];
    steps.forEach(([n, s], i) => {
      const at = 10.6 + i, q = spring(t, at, 0, 1, { period: 0.5, calm: 0.65 });
      if (q <= 0.01) return;
      const y = 270 + i * 190;
      group({ x: 1340, y, scale: q }, () => {
        card({ x: 0, y: 0, w: 860, h: 150 });
        circle({ x: -340, y: 0, r: 46, fill: i === 2 && t > 15.6 ? '#2d6e62' : '#df4f24' });
        text(n, { x: -340, y: 0, size: 48, font: 'round', weight: 800, fill: '#fff6e4', loose: q < 1 });
        text(s, { x: -260, y: 0, size: 48, font: 'round', weight: 700, align: 'left', fill: '#2e221b', loose: q < 1 });
      });
    });
  }
  keycaps(t - 14.9, { keys: ['ctrl', 'Z'], press: 0.7, x: 1300, y: 830, size: 104 });
  subtitle(t, { words: hello, y: 1010, size: 44, hold: 0.15 });
  subtitle(t, { words: ask, y: 1010, size: 44, hold: 0.15 });
  subtitle(t, { words: show_, y: 1010, size: 44, hold: 0.15 });
  subtitle(t, { words: undo, y: 1010, size: 44, hold: 2 });
});`;

const vertical = `film({ size: [1080, 1920], length: 13, tempo: 110, background: '#e7f3ec' });
theme('mint');

sound.music({ mood: 'upbeat', from: 0, to: 13 });
sound.pop({ at: 0.15 }); sound.pop({ at: 0.6 });
sound.whoosh({ at: 1.9 });
sound.click({ at: 4.4 }); sound.whoosh({ at: 4.5 }); sound.ding({ at: 6.4 });
for (let i = 0; i < 6; i++) sound.hat({ at: 3 + i * beat(1) });
sound.whoosh({ at: 8.6 }); sound.impact({ at: 9.3 }); sound.click({ at: 11.4 }); sound.ding({ at: 11.5 });

const ink = '#0f231b', green = '#0b8a60', orange = '#ff7442';
const ground = (t) => { rect({ x: W / 2, y: H / 2, w: W, h: H, fill: '#e7f3ec' }); dotGrid(t, { color: '#0f231b16', step: 54 }); };

// A tall video playing, its captions on it.
function clip(b, t) {
  const step = Math.floor(Math.max(0, t) / 2.2) % 3;
  rect({ x: b.cx, y: b.cy, w: b.w, h: b.h, fill: linear([['#1c4b63', '#f0a36b'], ['#3b2f4a', '#e86f51'], ['#0e3b34', '#9fd3b4']][step], 90) });
  circle({ x: b.x + b.w * (0.68 - step * 0.16), y: b.y + b.h * 0.33, r: b.w * 0.14, fill: '#ffe2b0' });
  path([[b.x, b.y + b.h * 0.62], [b.x + b.w * 0.35, b.y + b.h * 0.45], [b.x + b.w * 0.62, b.y + b.h * 0.6], [b.right, b.y + b.h * 0.5], [b.right, b.bottom], [b.x, b.bottom]], { closed: true, fill: '#00000066' });
  subtitle(t, { words: speech('this is the part everyone replays so it goes first', 0.3), x: b.cx, width: b.w * 0.84, y: b.y + b.h * 0.72, size: b.w * 0.075, box: false, hot: '#ffd84d' });
  rect({ x: b.cx, y: b.bottom - 26, w: b.w - 60, h: 8, round: 4, fill: '#ffffff44' });
  const k = clamp(t / 7);
  rect({ x: b.x + 30 + (b.w - 60) * k / 2, y: b.bottom - 26, w: (b.w - 60) * k, h: 8, round: 4, fill: '#ffffff' });
}

draw(t => {
  transition('tiles', ramp(t, 8.6, 9.5, 0, 1, 'linear'), () => {
    ground(t);
    text('Long film in.', { x: 540, y: 230, size: 126, font: 'AvenirNext-Heavy', fill: ink, reveal: { how: 'pop', by: 'word', k: ramp(t, -0.25, 0.7, 0, 1, 'linear') } });
    text('Shorts out.', { x: 540, y: 370, size: 126, font: 'AvenirNext-Heavy', fill: green, reveal: { how: 'pop', by: 'word', k: ramp(t, 0.55, 1.15, 0, 1, 'linear') } });
    phone(t - 1.7, { x: 540, y: 1140, h: 1300, content: (b) => clip(b, t - 2.2) });
    notification(t - 6.3, { y: 660, x: 540, w: 900, size: 36, app: 'Montart', title: 'Three Shorts are ready', body: 'Captions on, cut to the best moments.', out: 1.9 });
    button(t - 3.4, { label: 'Make Shorts', press: 1.0, x: 540, y: 1700, size: 54, color: orange, out: 2.0 });
    cursor(t - 3.4, { path: [{ at: 0, x: 960, y: 1900 }, { at: 1.0, x: 700, y: 1720, click: true }, { at: 2.4, x: 1180, y: 1760 }] });
  }, () => {
    ground(t);
    confetti(t - 9.3, { n: 90, colors: [green, orange, '#ffd84d'], spread: 0.8 });
    card({ x: 540, y: 900, w: 940, h: 860, round: 60 }, () => {
      endCard(t - 9.3, { x: 540, y: 900, title: 'Montart', size: 215, sub: 'Free video editor for Windows', button: 'Get it free' });
    });
  }, { n: 6 });
});`;

const countdown = `film({ length: 10, tempo: 60, background: '#111110' });
theme('signal');
const yellow = '#ffcc00', black = '#111110';

for (let i = 0; i < 5; i++) { sound.impact({ at: i }); sound.click({ at: i + 0.5 }); }
sound.riser({ at: 3, for: 2 });
sound.impact({ at: 5 }); sound.chord({ at: 5, pitch: 'D3', for: 4 }); sound.music({ mood: 'triumphant', from: 5, to: 10 });
cut(1, 2, 3, 4, 5);

// Hazard tape along an edge.
function tape(t, y, dir, ground, ink) {
  rect({ x: 960, y, w: 1920, h: 90, fill: ground });
  for (let i = -2; i < 22; i++) {
    const x = i * 100 + ((t * 120 * dir) % 100);
    path([[x, y + 45], [x + 50, y + 45], [x + 104, y - 45], [x + 54, y - 45]], { closed: true, fill: ink });
  }
}

draw(t => {
  if (t < 5) {
    const i = Math.floor(t), s = t - i, inverse = i % 2 === 1;
    const bg = inverse ? yellow : black, fg = inverse ? black : yellow;
    rect({ x: 960, y: 540, w: 1920, h: 1080, fill: bg });
    rays(t, { color: fg + '0d', n: 18 });
    circle({ x: 960, y: 540, r: 380, fill: null, stroke: fg + '33', width: 6 });
    path(Array.from({ length: 101 }, (_, k) => { const a = -Math.PI / 2 + TAU * k / 100; return [960 + Math.cos(a) * 380, 540 + Math.sin(a) * 380]; }), { stroke: fg, width: 30, cap: 'butt', trim: [0, ramp(s, 0, 1, 0, 1, 'linear')] });
    const q = ramp(s, 0, 0.3, 0, 1, 'snap');
    text(String(5 - i), { x: 960, y: 540, size: 640, font: 'DINCondensed-Bold', fill: fg, scale: 1 + (1 - q) * 0.4 - s * 0.05, loose: q < 1 });
    tape(t, 45, 1, fg, bg); tape(t, 1035, -1, fg, bg);
    text('PREMIERE IN', { x: 120, y: 540, size: 64, font: 'DINCondensed-Bold', spacing: 0.12, align: 'left', fill: fg });
    text('SECONDS', { x: 1800, y: 540, size: 64, font: 'DINCondensed-Bold', spacing: 0.12, align: 'right', fill: fg });
  } else {
    const s = t - 5;
    rect({ x: 960, y: 540, w: 1920, h: 1080, fill: black });
    rays(t, { color: '#ffcc0012', n: 30, speed: 0.15 });
    confetti(s, { n: 160, colors: [yellow, '#f7f3e8', '#d9301c'], spread: 1.0 });
    text('NOW SHOWING', { x: 960, y: 300, size: 80, font: 'DINCondensed-Bold', spacing: 0.5, fill: '#f7f3e8', opacity: ramp(s, 0.3, 0.8) });
    const k = spring(s, 0, 2.4, 1, { period: 0.5, calm: 0.6 });
    text('MOVIE NIGHT', { x: 960, y: 540, size: 340, font: 'DINCondensed-Bold', fill: yellow, scale: k, loose: s < 0.7 });
    rect({ x: 960, y: 735, w: ramp(s, 0.5, 1.1, 0, 1200, 'glide'), h: 8, fill: yellow });
    text('Friday at eight. Bring the popcorn.', { x: 960, y: 830, size: 60, font: 'DINAlternate-Bold', fill: '#f7f3e8', opacity: ramp(s, 0.9, 1.4) });
    const d = ramp(s, 0, 0.45);
    tape(t, ramp(d, 0, 1, 45, -60), 1, yellow, black); tape(t, ramp(d, 0, 1, 1035, 1140), -1, yellow, black);
  }
});`;

const titles = `film({ length: 19, tempo: 70, background: '#110c0c' });
theme('noir');
const bone = '#ebe1d2', blood = '#b4332a', gold = '#c9a86a';

sound.music({ mood: 'tense', from: 0, to: 19 });
sound.note({ at: 0.6, pitch: 'D2', for: 3 });
sound.note({ at: 4.6, pitch: 'F2', for: 3 });
sound.note({ at: 8.6, pitch: 'A2', for: 3 });
sound.whoosh({ at: 3.8 }); sound.whoosh({ at: 7.8 }); sound.riser({ at: 10.8, for: 2.0 });
sound.impact({ at: 12.8 }); sound.chord({ at: 12.8, pitch: 'D2', for: 5 });

const ground = (t) => {
  rect({ x: 960, y: 540, w: 1920, h: 1080, fill: '#110c0c' });
  contours(t, { color: '#ebe1d20c', accent: '#b4332a', levels: 9, scale: 520, speed: 0.05 });
};

// One credit: a small line, a large name, a hair rule that opens between them.
function credit(t, role, name, x, al) {
  const q = ramp(t, 0.2, 1.4, 0, 1, 'glide'), away = ramp(t, 3.3, 4.0, 0, 1, 'both');
  const drift = t * 14 * (al === 'left' ? 1 : -1);
  group({ x: drift, opacity: 1 - away }, () => {
    text(role, { x, y: 448, size: 46, font: 'Baskerville-Italic', spacing: 0.06, align: al, fill: gold, opacity: q });
    rect({ x: x + (al === 'left' ? 1 : -1) * 210 * q, y: 505, w: 420 * q, h: 2, fill: blood });
    text(name, { x, y: 610, size: 130, font: 'Didot', spacing: 0.02, align: al, fill: bone, reveal: { how: 'fade', k: ramp(t, 0.5, 2.0, 0, 1, 'linear'), overlap: 0.85 }, loose: t < 2 });
  });
}

draw(t => {
  if (t < 4) {
    ground(t);
    credit(t, 'a film by', 'Your Name', 200, 'left');
  } else if (t < 8) {
    ground(t);
    circle({ x: 620, y: 540, r: ramp(t, 4, 8, 260, 330, 'linear'), fill: '#b4332a26' });
    credit(t - 4, 'starring', 'The Lake at Dawn', 1720, 'right');
  } else if (t < 12) {
    ground(t);
    for (let i = 0; i < 7; i++) rect({ x: 1180 + i * 110, y: 540, w: 2, h: ramp(t, 8.2 + i * 0.1, 9.6 + i * 0.1, 0, 760, 'glide'), fill: '#ebe1d21c' });
    credit(t - 8, 'music and editing', 'Also You', 200, 'left');
  } else {
    transition('ink', ramp(t, 12, 13.2, 0, 1, 'linear'), () => ground(t), () => {
      ground(t);
      const z = 1 + (t - 12) * 0.008;
      group({ x: 960, y: 540, fromX: 960, fromY: 540, scale: z }, () => {
        const open = ramp(t, 12.9, 14.6, 0, 1, 'glide');
        rect({ x: 960, y: 318, w: 1240 * open, h: 2, fill: gold });
        rect({ x: 960, y: 762, w: 1240 * open, h: 2, fill: gold });
        circle({ x: 960, y: 318, r: 7 * open, fill: blood }); circle({ x: 960, y: 762, r: 7 * open, fill: blood });
        text('THE', { x: 960, y: 405, size: 58, font: 'Didot', spacing: 0.9, fill: gold, opacity: ramp(t, 13.2, 14.2) });
        text('LONG CUT', { x: 960, y: 560, size: 230, font: 'Didot', spacing: ramp(t, 13, 17, 0.02, 0.07, 'out'), fill: bone, reveal: { how: 'fade', k: ramp(t, 13.0, 14.8, 0, 1, 'linear'), overlap: 0.8 }, loose: t < 14.8 });
        text('a story in one take', { x: 960, y: 700, size: 50, font: 'Baskerville-Italic', fill: '#b3a392', opacity: ramp(t, 14.8, 15.8) });
      });
    }, { edge: blood, dir: 'right' });
  }
  group({ opacity: ramp(t, 18, 19, 0, 1, 'linear') }, () => rect({ x: 960, y: 540, w: 1920, h: 1080, fill: '#000000' }));
  rect({ x: 960, y: 540, w: 1920, h: 1080, fill: radial(['#00000000', '#00000000', '#000000a0'], { stops: [0, 0.55, 1], r: 1150 }) });
  grain(t, { amount: 0.11 });
  rect({ x: 960, y: 40, w: 1920, h: 80, fill: '#000000' }); rect({ x: 960, y: 1040, w: 1920, h: 80, fill: '#000000' });
});`;

export const Examples = {
  all: [
    { name: "gold", title: "Gold Title", about: "A word in solid gold, a light passing over it and dust in the air.", script: gold },
    { name: "dominoes", title: "Falling Dominoes", about: "Forty-six tiles that really fall, each heard as it lands.", script: dominoes },
    { name: "product", title: "Product in 3D", about: "A glazed cup with steam rising, turned slowly beside its name.", script: product },
    { name: "talk", title: "Two Who Talk", about: "Two characters in 3D introduce a product; their lips follow the voice.", script: talk },
    { name: "launch", title: "Product Launch", about: "An editor changes a film as it is asked to; dark, one hot accent.", script: launch },
    { name: "beat", title: "Type on the Beat", about: "Poster type in three flat colours, a word to every beat.", script: beatType },
    { name: "data", title: "Data Story", about: "Where an hour of editing goes, told on paper in serif.", script: data },
    { name: "code", title: "Code and Picture", about: "A film script is written, changed and seen at once.", script: code },
    { name: "logo", title: "Logo Reveal", about: "A mark drawn, cut in two and joined again.", script: logo },
    { name: "explainer", title: "Explainer With a Character", about: "Someone walks in and explains how asking for an edit works.", script: explainer },
    { name: "vertical", title: "Vertical App Promo", about: "A tall promo for making Shorts, phone and all.", script: vertical },
    { name: "countdown", title: "Event Countdown", about: "Five seconds to the premiere, in black and signal yellow.", script: countdown },
    { name: "titles", title: "Title Sequence", about: "A quiet opening for a film, thin serif on deep black.", script: titles },
  ],
};
