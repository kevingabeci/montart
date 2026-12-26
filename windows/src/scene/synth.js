// Makes the sound of a film from what its script asks for. No recordings are needed: instruments, drums,
// film sounds and a composer, all worked out from the same numbers every time.
import { DSP, Dice, Master, Take, rounded } from './master.js';
import { EditError, flag, number, words } from './parts.js';

const rate = 48000;

const guide = `SOUND. Write at the top of the script: sound.KIND({at: seconds, ...}). beat(n) and bar(n) give seconds from film({tempo}).
Every sound takes: gain (dB, 0), pan (-1..1), reverb (0..1), echo (0..1), lowpass, highpass (Hz), fadeIn, fadeOut (s), duck (true: music dips under it).
\`at\` is where the sound is HEARD: a hit starts there; whoosh, swish and riser PEAK there (anchor:'start' to start there instead).
MUSIC (compose a whole track; the best choice under a video)
  music({mood, from: 0, to: film length, key, energy: 0..1, seed, melody: true})
    mood: calm | upbeat | epic | dark | lofi | cinematic | playful. key: 'C', 'F#', 'Bb', 'A minor', 'Dm'.
    The last chord strikes on \`to\` if the film goes on 1 s or more after it, else earlier so it has rung out at \`to\`.
NOTES
  note({at, pitch: 'C4' or MIDI number, for: seconds, voice, velocity: 0..1})
  chord({at, name: 'Am7' or pitches: ['C4','E4'], octave: 4, strum: seconds, for, voice})
  arp({at, name or pitches, for, rate: beats per note (0.25), pattern: up|down|updown|random, voice})
  melody({at, notes: 'C4:1 E4:0.5 -:0.5 C4+G4:2', voice})   (lengths in beats, - is a rest)
  pattern({kick: 'x...x...', snare: '....x...', hat: 'x.x.x.x.', bass: '1...5...', from: 0, bars: 4, swing: 0..1, key, voice})
    one character a sixteenth: X accent, x hit, o soft, . rest, | ignored. bass digits are steps of the key, x its root.
  voice: piano epiano pluck bass sub pad strings brass choir organ bell marimba glass lead guitar flute
DRUMS  kick snare clap hat rim tom crash ride shaker cowbell 808
  {pitch: semitones up or down, or a note like 'A1'; decay: 1 is natural; drive: 0..1; character: punchy|tight|deep|lofi|acoustic; open: true (hat)}
FILM SOUNDS
  whoosh({at, size: 'small'|'medium'|'big' or 0..1, direction: 'up'|'down'|'left'|'right', from: -1, to: 1 (pan), for})
  swish impact({size: 0..1}) boom riser({for: 2}) downlifter({for}) hit click tick key pop ding success error notification
  camera page glitch({for}) static({for}) wind({for, force}) rain({for, force}) thunder fire({for}) drip bubble({count})
  engine({for, pitch, speed}) footsteps({steps: 4, every: 0.5, surface: 'wood'|'stone'|'grass'}) heartbeat({count, every})
  laser coin zap subdrop tapestop({for}: also stops the music like a tape) vinyl({for}) roomtone({for})
  strike({material: glass|metal|wood|stone|plastic|rubber|cloth, size: 0..1, force: 0..1}): use with sim hits.
FILES AND VOICE
  file({src, at, from: 0, for, speed: 1, gain, fadeIn, fadeOut, duck: true for a voice})
  speak({text, at, voice: 'en-GB' or a voice identifier, speed: 1})   (music ducks under it)
BUSES (no \`at\`)
  master({loudness: -14 (false: leave as mixed), ceiling: -1, reverb: 0..1 (0.5), width: 0..2 (1.15), warmth: 0..1 (0.25)})
  room({size: 0..1 (0.5), wet: 0..1 (0.5)})    echo({beats: 0.75 or time: seconds, feedback: 0.35, wet: 0..1 (0.5)})
Silence is exact silence: nothing hisses unless asked (vinyl, roomtone).
Example:
  sound.music({mood: 'upbeat', from: 0, to: 12, key: 'D'});
  sound.whoosh({at: 2, size: 'big', from: -1, to: 1}); sound.impact({at: 4, size: 0.8, duck: true});
Example:
  sound.music({mood: 'calm', energy: 0.3});
  for (const h of ball.hits) sound.strike({at: h.t, material: 'wood', force: h.force, gain: -6});`;

const voices = ['piano', 'epiano', 'pluck', 'bass', 'sub', 'pad', 'strings', 'brass', 'choir', 'organ', 'bell', 'marimba', 'glass', 'lead', 'guitar', 'flute'];
const drums = ['kick', 'snare', 'clap', 'hat', 'rim', 'tom', 'crash', 'ride', 'shaker', 'cowbell', '808'];
const films = ['whoosh', 'swish', 'impact', 'boom', 'riser', 'downlifter', 'hit', 'click', 'tick', 'key', 'pop', 'ding', 'success', 'error', 'notification', 'camera', 'page', 'glitch', 'static',
  'wind', 'rain', 'thunder', 'fire', 'drip', 'bubble', 'engine', 'footsteps', 'heartbeat', 'laser', 'coin', 'zap', 'subdrop', 'tapestop', 'vinyl', 'roomtone', 'strike'];
const others = ['note', 'chord', 'arp', 'melody', 'pattern', 'music', 'file', 'speak', 'master', 'room', 'echo'];

const { samples, silence } = DSP;
const add = DSP.add;
const has = (o, k) => o?.[k] !== undefined;
const real = (o, k) => typeof o?.[k] === 'number';
const own = (table, k) => (Object.hasOwn(table, k) ? table[k] : undefined);
/** The first letters of a text, as people count them. */
const prefix = (s, n) => [...String(s)].slice(0, n).join('');
const sorted = (a) => [...a].sort((x, y) => x - y);
const clip = (x, a, b) => Math.min(b, Math.max(a, x));

/** One sound to be placed: where it is heard, how it is mixed, and how to make it. `make` gives the sound, and which of its samples falls on `at`. */
const newCue = () => ({
  at: 0, gain: 1, pan: 0, music: false, room: 0, echo: 0, lowpass: null, highpass: null, fadeIn: 0, fadeOut: 0, ducks: false,
  // Film time by which it must have faded away, and how long that takes.
  end: null, endFade: 0.3,
  // A file or spoken words, which may be the whole of a film's sound.
  recorded: false,
  // Sounds with the same key are made once.
  key: null, make: () => [new Take(silence(0)), 0],
});

const newPlan = () => ({ cues: [], master: Master.Settings(), normalise: true, roomAmount: 0.5, roomSize: 0.5, roomWet: 0.5, echoTime: 0.375, echoFeedback: 0.35, echoWet: 0.5, stops: [], total: 0 });

/** `notes` are the script's sounds in any order, each {kind, at: seconds, ...}. Gives { left, right } for `seconds`. */
function render(notes, seconds, tempo, things) {
  if (!Number.isFinite(seconds) || seconds > 1200) throw new EditError('sound is made for films of up to 20 minutes');
  const n = samples(seconds), pace = Number.isFinite(tempo) ? clip(tempo, 20, 400) : 120;
  if (!notes.length || n === 0) return { left: silence(n), right: silence(n) };
  return mix(read(notes, seconds, pace, things), n);
}

function read(notes, seconds, tempo, things) {
  const plan = newPlan();
  plan.echoTime = 45 / tempo;
  // The bus settings first, since the sounds lean on them.
  for (const o of notes) {
    const kind = nameOf(words(o, 'kind'));
    if (kind === 'master') {
      if (o.loudness === false || words(o, 'loudness') === 'off') plan.normalise = false;
      plan.master.loudness = number(o, 'loudness', -14, -40, -6);
      plan.master.ceiling = number(o, 'ceiling', -1, -20, 0);
      plan.master.width = number(o, 'width', 1.15, 0, 2);
      plan.master.warmth = number(o, 'warmth', 0.25, 0, 1);
      plan.roomAmount = number(o, 'reverb', 0.5, 0, 1);
    } else if (kind === 'room') {
      plan.roomSize = number(o, 'size', 0.5, 0, 1); plan.roomWet = number(o, 'wet', 0.5, 0, 1);
    } else if (kind === 'echo') {
      plan.echoTime = has(o, 'time') ? number(o, 'time', 0.3, 0.02, 4) : (number(o, 'beats', 0.75, 0.05, 8) * 60) / tempo;
      plan.echoFeedback = number(o, 'feedback', 0.35, 0, 0.9); plan.echoWet = number(o, 'wet', 0.5, 0, 1);
    }
  }
  notes.forEach((o, i) => {
    addSound(o, i, seconds, tempo, things, plan);
    if (plan.cues.length > 60000 || plan.total > 40000) throw new EditError('too many or too long sounds');
  });
  return plan;
}

function nameOf(s) {
  const k = prefix(s, 40).toLowerCase().replace(/[ _-]/g, '');
  return own({ water: 'drip', waterdrip: 'drip', eightoheight: '808', hihat: 'hat', typing: 'key', notify: 'notification' }, k) ?? k;
}

function unknown(what, said, list) {
  const far = (a, b) => {
    if (!a.length || !b.length) return Math.max(a.length, b.length);
    const row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      let corner = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const next = Math.min(row[j] + 1, row[j - 1] + 1, corner + (a[i - 1] === b[j - 1] ? 0 : 1));
        corner = row[j]; row[j] = next;
      }
    }
    return row[b.length];
  };
  const word = [...prefix(said, 30).toLowerCase()];
  const near = list.map((name, i) => [far(word, [...name]), i, name]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 3).map((x) => x[2]);
  return new EditError(`there is no ${what} called ${prefix(said, 30)}; the nearest are ${near.join(', ')}`);
}

const decibels = (db) => 10 ** (db / 20);

/** What every sound may take, over what its kind would do by itself. */
function shared(o, plan, room, gain = 0) {
  const c = newCue();
  c.at = number(o, 'at', 0, -600, 3600);
  c.gain = decibels(number(o, 'gain', 0, -80, 24) + gain);
  c.pan = number(o, 'pan', 0, -1, 1);
  c.room = real(o, 'reverb') ? number(o, 'reverb', 0, 0, 1) : room * plan.roomAmount * 2;
  c.echo = number(o, 'echo', 0, 0, 1);
  if (real(o, 'lowpass')) c.lowpass = number(o, 'lowpass', 20000, 20, 20000);
  if (real(o, 'highpass')) c.highpass = number(o, 'highpass', 20, 20, 20000);
  c.fadeIn = number(o, 'fadeIn', 0, 0, 600); c.fadeOut = number(o, 'fadeOut', 0, 0, 600);
  c.ducks = flag(o, 'duck');
  return c;
}

const DRUM_ROOMS = { kick: 0.02, 808: 0.02, snare: 0.14, clap: 0.18, tom: 0.14, crash: 0.2, ride: 0.12, rim: 0.12 };

function addSound(o, index, seconds, tempo, things, plan) {
  const said = words(o, 'kind'), kind = nameOf(said), beat = 60 / tempo, seed = Math.trunc(number(o, 'seed', index));
  const put = (c, cost) => { plan.cues.push(c); plan.total += cost; };
  if (drums.includes(kind) || kind === 'openhat') {
    const c = shared(o, plan, own(DRUM_ROOMS, kind) ?? 0.08);
    c.music = true;
    drum(kind === 'openhat' ? 'hat' : kind, kind === 'openhat' ? { ...o, open: true } : o, seed % 4, c);
    put(c, 2);
  } else if (films.includes(kind)) {
    film(kind, o, seed, seconds, plan);
  } else if (kind === 'note') {
    const voice = voiceOf(o, 'piano'), hold = number(o, 'for', beat, 0.01, 600), c = shared(o, plan, roomFor(voice));
    c.music = true;
    tone(voice, pitch(has(o, 'pitch') ? o.pitch : 60), hold, number(o, 'velocity', 0.8, 0, 1), seed % 3, c);
    put(c, hold + 2);
  } else if (kind === 'chord' || kind === 'arp') {
    const voice = voiceOf(o, kind === 'arp' ? 'pluck' : 'piano');
    let midis = (Array.isArray(o.pitches) ? o.pitches : []).slice(0, 12).map(pitch);
    if (!midis.length) midis = chordNotes(words(o, 'name', 'C'), Math.trunc(number(o, 'octave', 4, 0, 8)));
    const c = shared(o, plan, roomFor(voice)), at = c.at, velocity = number(o, 'velocity', 0.75, 0, 1);
    c.music = true;
    if (kind === 'chord') {
      const hold = number(o, 'for', beat * 4, 0.01, 600), strum = number(o, 'strum', 0, 0, 1);
      c.gain *= decibels(-3 * Math.log2(Math.max(1, midis.length)));
      midis.forEach((m, j) => {
        const d = { ...c, at: at + strum * j };
        tone(voice, m, hold, velocity, j % 3, d);
        put(d, hold + 2);
      });
    } else {
      const step = number(o, 'rate', 0.25, 0.0625, 8) * beat, length = number(o, 'for', beat * 4, 0.01, 600), way = words(o, 'pattern', 'up'), order = sorted(midis);
      if (way === 'down') order.reverse(); else if (way === 'updown' && order.length > 2) order.push(...order.slice(1, -1).reverse());
      const dice = new Dice('arp', seed);
      for (let i = 0; i * step < length - 1e-6 && i < 4000; i++) {
        const d = { ...c, at: at + i * step };
        tone(voice, way === 'random' ? dice.pick(order) : order[i % order.length], step * 0.95, velocity * (i % 4 === 0 ? 1 : 0.82), i % 3, d);
        put(d, step + 1);
      }
    }
  } else if (kind === 'melody') {
    const voice = voiceOf(o, 'piano'), c = shared(o, plan, roomFor(voice));
    c.music = true;
    let t = c.at;
    prefix(words(o, 'notes'), 20000).split(/[ \n\t|,]+/).filter(Boolean).slice(0, 2000).forEach((p, i) => {
      const lead = p.replace(/^:+/, ''), cut = lead.indexOf(':'), two = cut < 0 ? [lead] : [lead.slice(0, cut), lead.slice(cut + 1)].filter(Boolean);
      if (!two[0]) return;
      const long = two.length > 1 ? Number(two[1]) : 1, beats = two.length > 1 ? clip(Number.isNaN(long) ? 1 : long, 0.0625, 64) : 1;
      if (two[0] !== '-' && two[0].toLowerCase() !== 'r') {
        for (const s of two[0].split('+').filter(Boolean).slice(0, 8)) {
          const d = { ...c, at: t };
          tone(voice, pitch(s), beats * beat * 0.97, number(o, 'velocity', 0.8, 0, 1) * (i % 2 === 0 ? 1 : 0.92), i % 3, d);
          put(d, beats * beat + 1);
        }
      }
      t += beats * beat;
    });
  } else if (kind === 'pattern') {
    pattern(o, tempo, plan);
  } else if (kind === 'music') {
    const song = compose(o, seconds, tempo), base = shared(o, plan, 0);
    song.notes.forEach((note, i) => {
      const c = { ...base, at: note.at, music: true, pan: clip(base.pan + note.pan, -1, 1), gain: base.gain * decibels(note.gain), end: song.silentBy, endFade: song.endFade };
      if (!real(o, 'reverb')) c.room = note.room * plan.roomAmount * 2;
      if (drums.includes(note.voice) || note.voice === 'openhat') {
        drum(note.voice === 'openhat' ? 'hat' : note.voice, note.options, i % 4, c, note.velocity);
      } else if (note.voice === 'riser') {
        c.key = `riser ${samples(note.hold)}`;
        c.make = () => riser(note.hold, 5);
      } else tone(note.voice, note.midi, note.hold, note.velocity, i % 3, c);
      put(c, note.hold);
    });
  } else if (kind === 'file' || kind === 'speak') {
    const c = shared(o, plan, 0);
    if (kind === 'speak') c.ducks = flag(o, 'duck', true);
    const take = kind === 'file' ? load(o, things) : speak(o, things);
    if (!has(o, 'fadeIn')) c.fadeIn = 0.003;
    if (!has(o, 'fadeOut')) c.fadeOut = 0.008;
    c.make = () => [take, 0];
    c.recorded = true;
    put(c, take.count / rate);
  } else if (!['master', 'room', 'echo'].includes(kind)) {
    throw unknown('sound', said, [...drums, ...films, ...others]);
  }
}

// Notes -----------------------------------------------------------------------------------------------

function voiceOf(o, usual) {
  const v = words(o, 'voice', usual);
  if (!voices.includes(v)) throw unknown('voice', v, voices);
  return v;
}
const ROOMS = { piano: 0.16, epiano: 0.16, pluck: 0.2, bass: 0.02, sub: 0, pad: 0.3, strings: 0.3, brass: 0.22, choir: 0.4, organ: 0.2, bell: 0.35, marimba: 0.18, glass: 0.4, lead: 0.18, guitar: 0.16, flute: 0.28 };
const roomFor = (voice) => own(ROOMS, voice) ?? 0.15;

const letters = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const pitchNames = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** The steps from C at the start of a name and what comes after it. */
function letter(s) {
  const m = /^([a-gA-G])([#b]*)/.exec(s);
  if (!m) return null;
  let p = letters[m[1].toLowerCase()];
  for (const c of m[2]) p += c === '#' ? 1 : -1;
  return [p, s.slice(m[0].length)];
}
const root = (s) => { const l = letter(s); return l && [((l[0] % 12) + 12) % 12, l[1]]; };
/** 'C4' is 60. A number is a MIDI note. */
function pitch(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return clip(v, 0, 127);
  const s = prefix(typeof v === 'string' ? v : '', 8), l = letter(s);
  if (l) {
    const octave = l[1] === '' ? 4 : /^[+-]?\d+$/.test(l[1]) ? Number(l[1]) : NaN;
    if (octave >= -1 && octave <= 9) return clip((octave + 1) * 12 + l[0], 0, 127);
  }
  throw new EditError(`${s} is not a note; write one like C4, F#3 or Bb2`);
}
const frequency = (midi) => 440 * 2 ** ((midi - 69) / 12);

const chordShapes = { '': [0, 4, 7], maj: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], dim: [0, 3, 6], aug: [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], 6: [0, 4, 7, 9], add9: [0, 4, 7, 14], 9: [0, 4, 7, 10, 14], m9: [0, 3, 7, 10, 14], maj9: [0, 4, 7, 11, 14], 5: [0, 7, 12] };
function chordNotes(name, octave) {
  const r = root(prefix(name, 12)), shape = r && own(chordShapes, r[1]);
  if (!shape) throw unknown('chord', name, ['C', 'Am', 'G7', 'Fmaj7', 'Dm7', 'Bdim', 'Csus4', 'Cadd9', 'Am9']);
  return shape.map((s) => Math.min(127, (octave + 1) * 12 + r[0] + s));
}

const WIDE = 4096;
let tables = null;
const theTables = () => (tables ??= [2, 4, 8, 16, 32, 64, 128].map((h) => {
  const saw = silence(WIDE + 1), square = silence(WIDE + 1);
  for (let k = 1; k <= h; k++) {
    // The top harmonics are eased in, which keeps the edge from ringing.
    const ease = 0.5 + 0.5 * Math.cos((Math.PI * (k - 1)) / (h + 1)), w = DSP.sineOf(Float64Array.from({ length: WIDE + 1 }, (_, i) => i / WIDE), k);
    add(w, saw, 0, ease / k);
    if (k % 2 === 1) add(w, square, 0, ease / k);
  }
  return { harmonics: h, saw, square };
}));
/** A sawtooth or square without aliasing, at the phases given in turns. */
function table(turns, f, { square = false, bright = 14000 } = {}) {
  const most = Math.max(2, Math.trunc(Math.min(16000, bright) / Math.max(1, f))), all = theTables(), t = all.findLast((x) => x.harmonics <= most) ?? all[0];
  const from = square ? t.square : t.saw, n = turns.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.max(0, (turns[i] - Math.trunc(turns[i])) * WIDE), k = x | 0, a = from[k];
    out[i] = a + (from[k + 1] - a) * (x - k);
  }
  return out;
}
/** Lets the pitch of a tone waver, `cents` each way, coming in after `after` seconds. */
function vibrato(turns, f, { cents, speed, after, phase = 0 }) {
  const n = turns.length, depth = (f * (2 ** (cents / 1200) - 1)) / (2 * Math.PI * speed), wave = DSP.sine(n, speed, phase), grow = DSP.line([[after, 0], [after + 0.5, 1]], n);
  for (let i = 0; i < n; i++) turns[i] += depth * wave[i] * grow[i];
}

/** A sum of sines: pitch over the note's, loudness, how fast it dies (per second), and how long it takes to speak. */
function partials(n, f, list, out, seed = 0) {
  list.forEach(([ratio, amp, die, attack], k) => {
    if (f * ratio > 19000 || amp < 0.002) return;
    const dies = die > 0.01, length = Math.min(n, dies ? samples(9 / die) : n), by = dies ? Math.exp(-die / rate) : 1;
    const w = (2 * Math.PI * f * ratio) / rate, dc = Math.cos(w) * by, ds = Math.sin(w) * by, start = k === 0 ? 0 : (((k * 37 + seed * 11) % 17) / 17) * 2 * Math.PI;
    const soft = attack > 0 ? Math.min(length, Math.max(1, samples(attack))) : 0;
    let c = Math.cos(start) * amp, s = Math.sin(start) * amp, i = 0;
    for (; i < soft; i++) { const x = (i + 1) / (soft + 1); out[i] += s * x * x * (3 - 2 * x); const t = s * dc + c * ds; c = c * dc - s * ds; s = t; }
    for (; i < length; i++) { out[i] += s; const t = s * dc + c * ds; c = c * dc - s * ds; s = t; }
  });
}

/** One note of an instrument, held for `hold` seconds and then left to ring as it would. */
function tone(voice, midi, held, velocity, seed, c) {
  const vel = clip(velocity, 0, 1), hold = clip(held, 0.01, 600);
  c.gain *= vel ** 1.4;
  c.key = `${voice} ${midi} ${samples(hold)} ${Math.trunc(vel * 10)} ${seed}`;
  c.make = () => [note(voice, frequency(midi), hold, vel, seed), 0];
}

// How long it rings on after being let go, and its loudest point.
const SHAPES = { piano: [0.25, 0.34], epiano: [0.3, 0.3], pluck: [0.2, 0.3], guitar: [0.25, 0.32], bass: [0.08, 0.42], sub: [0.1, 0.4], pad: [1.0, 0.16],
  strings: [0.45, 0.2], brass: [0.18, 0.24], choir: [0.6, 0.2], organ: [0.06, 0.2], bell: [1.8, 0.24], marimba: [0.4, 0.34], glass: [1.6, 0.22], lead: [0.14, 0.2], flute: [0.14, 0.24] };
const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);
/** Louder and softer by turns, `by` each way. */
const sway = (w, wave, by) => { for (let i = 0; i < w.length; i++) w[i] *= 1 + by * wave[i]; };

function note(voice, f, hold, v, seed) {
  const [release, loud] = own(SHAPES, voice) ?? [0.2, 0.25], h = samples(hold), high = Math.max(0.6, Math.sqrt(f / 261.6));
  let n = h + samples(release * 2.6);
  // Struck things die by themselves.
  if (voice === 'marimba') n = Math.min(n, samples(1.6));
  let out = silence(n), other = silence(0);
  switch (voice) {
    case 'piano': {
      const stiff = 0.00025;
      const list = upTo(16).map((d) => [d * Math.sqrt((1 + stiff * d * d) / (1 + stiff)), (d === 1 ? 1 : d ** -1.35 * (0.45 + 0.75 * v)) * (0.25 + 0.75 * Math.abs(Math.sin(d * 0.39 * Math.PI))), (0.55 + 0.28 * d) * high, 0.0012]);
      // Two strings a hair apart, which gives the slow shimmer.
      partials(n, f * 1.00025, list.map((p) => [p[0], p[1] * 0.55, p[2], p[3]]), out, seed);
      partials(n, f * 0.99975, list.map((p) => [p[0], p[1] * 0.45, p[2] * 0.75, p[3]]), out, seed);
      const knock = DSP.filter(DSP.noise(Math.min(n, samples(0.04)), seed + 11), 'low', 900 + 2200 * v);
      DSP.times(knock, DSP.decay(knock.length, 0.007)); DSP.rise(knock, 0.0008);
      add(knock, out, 0, 0.14 * v);
      break;
    }
    case 'epiano': {
      const turns = DSP.turns(n, f), bend = DSP.sine(n, f), dies = DSP.decay(n, 0.45);
      for (let i = 0; i < n; i++) turns[i] += bend[i] * (0.05 + 0.02 * v + 0.22 * v * dies[i]);
      out = DSP.sineOf(turns);
      DSP.times(out, DSP.decay(n, 1.6 / high));
      partials(n, f, [[2, 0.12, 3.5, 0.002], [7.02, 0.07 * v, 22, 0.001]], out);
      DSP.rise(out, 0.0015);
      const wave = DSP.sine(n, 4.3, seed / 3);
      other = out.slice();
      sway(out, wave, 0.14); sway(other, wave, -0.14);
      break;
    }
    case 'pluck': case 'guitar': {
      const soft = voice === 'guitar', where = soft ? 0.13 : 0.22;
      const list = upTo(soft ? 20 : 14).map((d) => [d * (1 + 0.00006 * d * d), ((0.2 + Math.abs(Math.sin(d * where * Math.PI))) / d ** (soft ? 1.15 : 1.25)) * (d === 1 ? 1 : 0.5 + 0.6 * v), ((soft ? 0.9 : 2.2) + (soft ? 0.45 : 0.9) * d) * high, 0.0008]);
      partials(n, f, list, out, seed);
      const pick = DSP.filter(DSP.noise(Math.min(n, samples(0.02)), seed + 3), 'band', soft ? 2800 : 3600, 0.8);
      DSP.times(pick, DSP.decay(pick.length, 0.003)); DSP.rise(pick, 0.0005);
      add(pick, out, 0, 0.25 * v);
      if (soft) out = DSP.filter(DSP.filter(out, { peaking: 4 }, 110, 2), { peaking: 3 }, 230, 2);
      break;
    }
    case 'bass':
      partials(n, f, upTo(10).map((d) => (d === 1 ? [1, 1, 0.5, 0.004] : [d, d ** -1.2 * (0.5 + 0.7 * v), 1.5 + d * 1.1, 0.002])), out);
      DSP.drive(out, 0.18);
      break;
    case 'sub':
      partials(n, f, [[1, 1, 0.25, 0.01], [2, 0.07, 0.8, 0.01], [3, 0.03, 1.2, 0.01]], out);
      break;
    case 'pad': case 'strings': {
      const strings = voice === 'strings';
      other = silence(n);
      (strings ? [-9, -4, 0, 4, 9] : [-7, 0, 7]).forEach((cents, k) => {
        const mine = f * 2 ** (cents / 1200), turns = DSP.turns(n, mine, ((k * 5 + seed * 3) % 11) / 11);
        if (strings) vibrato(turns, mine, { cents: 9, speed: 4.8 + k * 0.23, after: 0.15, phase: k / 4 });
        const w = table(turns, mine, { bright: strings ? 9000 : 6000 });
        // The one in tune is the loudest and the others lean evenly to the two sides, so the pitch stays clear.
        const outer = Math.abs(cents) > (strings ? 5 : 1), sharp = cents > 0;
        add(w, out, 0, cents === 0 ? 2.4 : strings ? (outer ? 0.7 : 0.2) : sharp ? 0.45 : 0.9);
        add(w, other, 0, cents === 0 ? 2.4 : strings ? (outer ? 0.2 : 0.7) : sharp ? 0.9 : 0.45);
      });
      const top = strings ? Math.min(7000, Math.max(1600, f * 6) * (0.6 + 0.6 * v)) : Math.min(4200, Math.max(700, f * 4) * (0.6 + 0.7 * v));
      out = DSP.filter(out, 'low', top, 0.6); other = DSP.filter(other, 'low', top, 0.6);
      const attack = Math.min(strings ? 0.18 : 0.6, Math.max(0.02, hold * 0.4));
      DSP.rise(out, attack); DSP.rise(other, attack);
      break;
    }
    case 'brass': {
      // The top comes in after the bottom, which is what makes brass blare.
      const list = upTo(18).map((d) => [d, d ** -0.75 * Math.exp((-d * d * f * f) / (3200 * 3200 * (0.4 + v))), 0.05, 0.02 + 0.009 * d * (1.2 - v)]);
      partials(n, f * 1.0007, list, out, seed);
      other = silence(n);
      partials(n, f * 0.9993, list, other, seed + 1);
      const both = out.slice();
      add(other, out, 0, 0.6); add(both, other, 0, 0.6);
      break;
    }
    case 'choir': {
      other = silence(n);
      [-9, 0, 9].forEach((cents, k) => {
        const mine = f * 2 ** (cents / 1200), turns = DSP.turns(n, mine, k / 3), one = silence(n);
        vibrato(turns, mine, { cents: 14, speed: 5.1 + k * 0.3, after: 0.1, phase: k / 3 });
        for (let h = 1; h <= 24; h++) {
          const at = h * mine;
          if (at > 9000) break;
          const form = (centre, width) => Math.exp(-(((at - centre) / width) ** 2));
          add(DSP.sineOf(turns, h), one, 0, (form(750, 180) + 0.6 * form(1150, 200) + 0.25 * form(2900, 300) + (h === 1 ? 0.7 : 0.06)) / Math.sqrt(h));
        }
        add(one, out, 0, [0.7, 1.0, 0.25][k]);
        add(one, other, 0, [0.25, 1.0, 0.7][k]);
      });
      const attack = Math.min(0.35, hold * 0.4);
      DSP.rise(out, attack); DSP.rise(other, attack);
      break;
    }
    case 'organ': {
      partials(n, f, [[0.5, 0.35], [1, 1], [1.5, 0.3], [2, 0.5], [3, 0.22], [4, 0.18], [6, 0.09], [8, 0.05]].map((p) => [...p, 0, 0.006]), out);
      other = out.slice();
      const turn = DSP.sine(n, 6.2);
      sway(out, turn, 0.09); sway(other, turn, -0.09);
      break;
    }
    case 'bell':
      partials(n, f, [[1, 1, 1.1, 0.001], [1.0015, 0.5, 1.3, 0.001], [0.5, 0.18, 0.8, 0.004], [2.0, 0.35, 1.8, 0.001], [2.76, 0.4, 2.6, 0.001], [5.4, 0.22, 5, 0.001], [8.93, 0.12, 9, 0.001]], out, seed);
      break;
    case 'marimba':
      partials(n, f, [[1, 1, 5 * high, 0.0015], [3.93, 0.3, 18, 0.001], [9.2, 0.1, 45, 0.0008]], out);
      break;
    case 'glass':
      partials(n, f, [[1, 1, 1.0, 0.004], [1.002, 0.5, 1.1, 0.004], [2.32, 0.4, 1.8, 0.003], [4.25, 0.22, 3, 0.002], [6.63, 0.1, 5, 0.002]], out, seed);
      break;
    case 'lead': {
      const turns = DSP.turns(n, f);
      vibrato(turns, f, { cents: 14, speed: 5.4, after: 0.25 });
      out = table(turns, f, { bright: 9000 });
      add(table(turns, f, { square: true, bright: 9000 }), out, 0, 0.7);
      out = DSP.filter(out, 'low', Math.min(8000, 1400 + 4000 * v + f * 2), 1.0);
      DSP.rise(out, 0.008);
      break;
    }
    default: { // flute
      const turns = DSP.turns(n, f);
      vibrato(turns, f, { cents: 12, speed: 5.2, after: 0.2 });
      out = DSP.sineOf(turns);
      add(DSP.sineOf(turns, 2), out, 0, 0.18 + 0.12 * v);
      add(DSP.sineOf(turns, 3), out, 0, 0.06);
      const breath = DSP.filter(DSP.noise(n, seed + 7), 'band', Math.min(12000, f * 2), 2.5);
      DSP.times(breath, DSP.line([[0, 1.6], [0.12, 0.7]], n));
      add(breath, out, 0, 0.12);
      DSP.rise(out, Math.min(0.06, hold * 0.4));
    }
  }
  const take = new Take(out, other);
  // Let go: the ringing dies away from the end of the hold.
  if (n > h) { const tail = DSP.decay(n - h, release / 3.2); take.each((w) => { for (let i = h; i < n; i++) w[i] *= tail[i - h]; }); }
  take.each((w) => DSP.fall(w, 0.008));
  DSP.level(take, loud);
  return take;
}

// Drums -----------------------------------------------------------------------------------------------

function drum(kind, o, variant, c, velocity = null) {
  const vel = velocity ?? number(o, 'velocity', 1, 0, 1);
  c.gain *= vel ** 1.4;
  let semis = number(o, 'pitch', 0, -48, 48), absolute = null;
  if (typeof o.pitch === 'string') { try { absolute = frequency(pitch(o.pitch)); semis = 0; } catch { /* not a note: the drum's own pitch */ } }
  const long = number(o, 'decay', 1, 0.05, 8), drive = number(o, 'drive', -1, 0, 1), character = words(o, 'character', 'punchy'), open = flag(o, 'open');
  c.key = `${kind} ${semis} ${absolute ?? 0} ${long} ${drive} ${character} ${open} ${variant}`;
  c.make = () => [hit(kind, { semis, absolute, long, drive, character, open, seed: variant }), 0];
}

/** Noise through a filter, dying over `tau`. */
function burst(length, curve, f, { q = 0.7071, tau, seed, attack = 0.0004 }) {
  const w = DSP.filter(DSP.noise(samples(length), seed), curve, f, q);
  DSP.times(w, DSP.decay(w.length, tau)); DSP.rise(w, attack);
  return w;
}
/** A tone that slides from `f0` to `f1` and dies over `tau`. */
function thump(length, f0, f1, { slide, tau, attack = 0.0004 }) {
  const n = samples(length), w = DSP.sineOf(DSP.slide(n, f0, f1, slide));
  DSP.times(w, DSP.decay(n, tau)); DSP.rise(w, attack);
  return w;
}
/** The clang of struck metal: square waves at pitches that do not fit together. */
function metal(n, ratio) {
  const w = silence(n);
  [205.3, 304.4, 369.6, 522.7, 540.0, 800.0].forEach((f, k) => add(table(DSP.turns(n, f * ratio, k / 7), f * ratio, { square: true, bright: 16000 }), w, 0, 0.2));
  return w;
}

function hit(kind, { semis, absolute, long, drive, character, open, seed }) {
  const up = 2 ** (semis / 12), tight = character === 'tight', deep = character === 'deep', lofi = character === 'lofi', live = character === 'acoustic';
  const short = long * (tight ? 0.55 : deep ? 1.5 : 1);
  let w, right = silence(0), loud = 0.6, push = 0;
  switch (kind) {
    case 'kick': {
      const f = (absolute ?? (deep ? 43 : live ? 60 : tight ? 55 : 49)) * up, tau = 0.13 * short;
      w = thump(Math.min(3, tau * 6), f * (tight ? 5 : 3.6), f, { slide: live ? 0.018 : 0.028, tau });
      add(burst(0.02, 'high', 1400, { tau: 0.0025, seed, attack: 0.0002 }), w, 0, live ? 0.35 : 0.18);
      if (live) add(thump(0.2, f * 2.6, f * 1.7, { slide: 0.02, tau: 0.04 }), w, 0, 0.3);
      loud = 0.8; push = 0.22;
      break;
    }
    case '808': {
      const f = (absolute ?? 55) * up, tau = 0.45 * long;
      w = thump(Math.min(8, tau * 5), f * 2.4, f, { slide: 0.016, tau });
      add(burst(0.01, 'high', 2000, { tau: 0.0015, seed, attack: 0.0002 }), w, 0, 0.1);
      loud = 0.75; push = 0.3;
      break;
    }
    case 'snare': {
      const f = (absolute ?? (deep ? 150 : tight ? 210 : 185)) * up;
      w = thump(0.5 * Math.max(1, short), f * 1.35, f, { slide: 0.012, tau: 0.055 * short });
      add(thump(0.2, f * 2.1, f * 1.78, { slide: 0.01, tau: 0.03 * short }), w, 0, 0.55);
      let rattle = burst(0.5 * Math.max(1, short), 'high', live ? 1100 : 1700, { tau: (live ? 0.14 : 0.095) * short, seed: seed + 21 });
      rattle = DSP.filter(DSP.filter(rattle, { peaking: 5 }, 4800, 1), 'low', live ? 9000 : 12000);
      add(rattle, w, 0, 0.85);
      loud = 0.55; push = 0.15;
      break;
    }
    case 'clap': {
      const n = samples(0.45 * Math.max(1, short)), env = silence(n);
      [0, 0.010, 0.021].forEach((t, k) => add(DSP.decay(samples(0.0095), 0.0035), env, samples(t), k === 0 ? 0.9 : 0.75));
      add(DSP.decay(n, 0.075 * short), env, samples(0.030), 0.8);
      // Many hands: each side has its own noise.
      [w, right] = [0, 1].map((k) => {
        const noise = DSP.filter(DSP.filter(DSP.noise(n, seed + 31 + k * 101), 'band', 1250 * up, 1.1), 'high', 700);
        DSP.times(noise, env); DSP.rise(noise, 0.0003);
        return noise;
      });
      loud = 0.5;
      break;
    }
    case 'hat': {
      const tau = (open ? 0.13 : 0.028) * long, n = samples(Math.min(3, tau * 8));
      w = metal(n, 5.4 * up);
      add(DSP.noise(n, seed + 41), w, 0, 0.55);
      w = DSP.filter(DSP.filter(w, 'high', lofi ? 4500 : 7200), 'high', lofi ? 4500 : 6500);
      DSP.times(w, DSP.decay(n, tau)); DSP.rise(w, 0.0004);
      loud = open ? 0.3 : 0.26;
      break;
    }
    case 'rim':
      w = thump(0.12, 1800 * up, 1720 * up, { slide: 0.01, tau: 0.011 * long, attack: 0.0002 });
      add(thump(0.1, 520 * up, 480 * up, { slide: 0.01, tau: 0.016 * long }), w, 0, 0.7);
      add(burst(0.02, 'band', 3500, { tau: 0.002, seed, attack: 0.0002 }), w, 0, 0.9);
      loud = 0.4;
      break;
    case 'tom': {
      const f = (absolute ?? 110) * up;
      w = thump(1.4 * long, f * 1.6, f, { slide: 0.035, tau: 0.2 * short });
      add(thump(0.5, f * 2.3, f * 1.59, { slide: 0.03, tau: 0.07 * short }), w, 0, 0.3);
      add(burst(0.09, 'band', f * 6, { q: 0.8, tau: 0.02, seed: seed + 5 }), w, 0, 0.45);
      loud = 0.65; push = 0.12;
      break;
    }
    case 'crash': case 'ride': {
      const ride = kind === 'ride', tau = (ride ? 0.55 : 0.6) * long, n = samples(Math.min(6, tau * 4.5));
      [w, right] = [0, 1].map((k) => {
        let s = metal(n, (ride ? 6.1 : 4.3) * up * (1 + k * 0.013));
        DSP.scale(s, ride ? 0.35 : 0.8);
        add(DSP.noise(n, seed + 51 + k * 7), s, 0, ride ? 0.22 : 0.8);
        s = DSP.filter(DSP.filter(s, 'high', ride ? 5000 : 3200), 'low', 13000);
        DSP.times(s, DSP.decay(n, tau));
        if (ride) {
          DSP.scale(s, 0.7);
          partials(n, 440 * up, [[1, 0.12, 2.6 / long, 0.0006], [1.51, 0.2, 2.2 / long, 0.0006], [2.63, 0.16, 3 / long, 0.0006], [3.9, 0.1, 4 / long, 0.0006]], s, k);
        }
        DSP.rise(s, ride ? 0.0006 : 0.0015); DSP.fall(s, 0.25);
        return s;
      });
      loud = ride ? 0.22 : 0.34;
      break;
    }
    case 'shaker':
      w = DSP.filter(DSP.noise(samples(0.16 * long), seed + 61), 'band', 6800 * up, 1.4);
      DSP.times(w, DSP.line([[0, 0], [0.0015, 0.5], [0.018 * long, 1], [0.05 * long, 0.35], [0.14 * long, 0]], w.length));
      loud = 0.2;
      break;
    default: { // cowbell
      const n = samples(0.6 * long);
      w = table(DSP.turns(n, 540 * up), 540 * up, { square: true, bright: 9000 });
      add(table(DSP.turns(n, 800 * up), 800 * up, { square: true, bright: 9000 }), w, 0, 0.9);
      w = DSP.filter(w, 'band', 850 * up, 1.5);
      DSP.times(w, DSP.line([[0, 1], [0.02, 0.45], [0.1, 0.25], [0.6 * long, 0]], n)); DSP.rise(w, 0.0004);
      loud = 0.3;
    }
  }
  const take = new Take(w, right), grit = drive >= 0 ? drive : push + (lofi ? 0.3 : 0);
  DSP.level(take, 1);
  take.each((a) => DSP.drive(a, grit));
  if (lofi) take.each((a) => DSP.filter(DSP.filter(a, 'low', 4200), 'high', 60));
  take.each((a) => DSP.fall(a, 0.01));
  DSP.level(take, loud);
  return take;
}

// Patterns --------------------------------------------------------------------------------------------

const PATTERN_OTHERS = ['kind', 'at', 'from', 'bars', 'swing', 'key', 'voice', 'gain', 'pan', 'reverb', 'echo', 'lowpass', 'highpass', 'fadein', 'fadeout', 'duck', 'seed', 'velocity', 'octave'];
const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];

function pattern(o, tempo, plan) {
  const beat = 60 / tempo, step = beat / 4, start = number(o, 'from', number(o, 'at', 0, 0, 3600), 0, 3600), swing = number(o, 'swing', 0, 0, 1);
  const key = keyOf(words(o, 'key', 'C'), false), rows = [];
  for (const [k, v] of Object.entries(o)) {
    const row = nameOf(k);
    if (typeof v !== 'string' || !(row === 'bass' || row === 'openhat' || drums.includes(row))) {
      if (PATTERN_OTHERS.includes(row)) continue;
      throw unknown('pattern row', k, [...drums, 'openhat', 'bass']);
    }
    rows.push([row, [...v].slice(0, 1024).filter((c) => c !== ' ' && c !== '|')]);
  }
  const longest = Math.max(0, ...rows.map((r) => r[1].length));
  if (longest === 0) return;
  const steps = has(o, 'bars') ? Math.trunc(number(o, 'bars', 1, 0.25, 512) * 16) : longest, scale = key.minor ? MINOR : MAJOR;
  const low = (Math.trunc(number(o, 'octave', 2, 0, 6)) + 1) * 12 + key.tonic, voice = voiceOf(o, 'bass'), base = shared(o, plan, 0.08);
  base.music = true;
  for (const [row, marks] of rows) {
    if (!marks.length) continue;
    for (let i = 0; i < steps; i++) {
      const m = marks[i % marks.length];
      if (m === '.' || m === '-') continue;
      const c = { ...base, at: start + i * step + (i % 2 === 1 ? (swing * step) / 3 : 0) };
      c.room = row === 'snare' || row === 'clap' ? base.room * 1.8 : row === 'kick' || row === 'bass' || row === '808' ? 0 : base.room;
      const vel = m === 'X' ? 1 : m === 'o' ? 0.45 : 0.82;
      if (row === 'bass') {
        const degree = Math.max(0, (/^\d$/.test(m) ? Number(m) : 1) - 1);
        let held = 1;
        while (held < 8 && i + held < steps && marks[(i + held) % marks.length] === '.') held++;
        tone(voice, low + scale[degree % 7] + 12 * Math.trunc(degree / 7), held * step * 0.92, vel, 0, c);
      } else drum(row === 'openhat' ? 'hat' : row, row === 'openhat' ? { open: true } : {}, i % 3, c, vel);
      plan.cues.push(c); plan.total += 1;
      if (plan.cues.length > 40000) return;
    }
  }
}

// The composer ----------------------------------------------------------------------------------------

const moods = ['calm', 'upbeat', 'epic', 'dark', 'lofi', 'cinematic', 'playful'];

function keyOf(s, usual) {
  const r = root(prefix(s, 16)), rest = r?.[1].trim().toLowerCase();
  if (r) {
    if (rest === '') return { tonic: r[0], minor: usual };
    if (['m', 'min', 'minor'].includes(rest)) return { tonic: r[0], minor: true };
    if (['maj', 'major'].includes(rest)) return { tonic: r[0], minor: false };
  }
  throw new EditError(`${prefix(s, 20)} is not a key; write one like C, F#, Bb, A minor or Dm`);
}

// `progressions` are steps of the scale, 0 is the home chord; 4 in a minor key is played major, to lead home.
// `rhythms` say where in a bar the tune may start a note, one of these to a bar, and `lead` is its voice.
const MOODS = {
  calm: { minor: false, tonic: 0, progressions: [[0, 3, 0, 4], [0, 5, 3, 4], [0, 2, 3, 4]], sevenths: true, energy: 0.4, swing: 0, rhythms: [[0, 2], [0, 1.5, 2], [0, 3], [0, 2, 3]], lead: 'bell' },
  upbeat: { minor: false, tonic: 2, progressions: [[0, 4, 5, 3], [0, 3, 4, 3], [5, 3, 0, 4]], sevenths: false, energy: 0.75, swing: 0, rhythms: [[0, 0.5, 1, 2.5, 3], [0, 1.5, 2, 2.5, 3], [0, 1, 1.5, 2.5], [0, 0.5, 1.5, 2, 3, 3.5]], lead: 'marimba' },
  epic: { minor: true, tonic: 2, progressions: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 5, 6, 4]], sevenths: false, energy: 0.9, swing: 0, rhythms: [[0, 2], [0, 1.5, 2], [0, 1, 2, 3], [0, 2, 3]], lead: 'brass' },
  dark: { minor: true, tonic: 4, progressions: [[0, 0, 5, 4], [0, 3, 0, 4], [0, 5, 3, 4]], sevenths: false, energy: 0.45, swing: 0, rhythms: [[0], [0, 2.5], [1, 2], [0, 3]], lead: 'glass' },
  lofi: { minor: false, tonic: 5, progressions: [[1, 4, 0, 5], [3, 2, 1, 0], [0, 5, 1, 4]], sevenths: true, energy: 0.55, swing: 0.6, rhythms: [[0.5, 1, 2.5], [0, 1.5, 2, 3.5], [1, 1.5, 3], [0, 2.5, 3]], lead: 'piano' },
  playful: { minor: false, tonic: 7, progressions: [[0, 3, 4, 0], [0, 5, 1, 4], [0, 3, 0, 4]], sevenths: false, energy: 0.65, swing: 0.25, rhythms: [[0, 0.5, 1, 2, 3], [0, 1, 1.5, 2, 3], [0, 0.5, 2, 2.5, 3], [0, 1, 2, 2.5, 3.5]], lead: 'marimba' },
  cinematic: { minor: true, tonic: 9, progressions: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 5, 3, 4]], sevenths: false, energy: 0.65, swing: 0, rhythms: [[0, 2], [0, 1.5, 2, 3], [0, 3], [0, 1, 2]], lead: 'strings' },
};
const NEAR_MOODS = { driving: 'upbeat', punchy: 'upbeat', happy: 'upbeat', focused: 'lofi', chill: 'lofi', warm: 'calm', gentle: 'calm', triumphant: 'epic', heroic: 'epic', tense: 'dark', mysterious: 'dark', fun: 'playful' };
// The desk: each part brought up to where it sits well against the drums, mood by mood.
const DESK = {
  calm: { bass: 2, chord: 2, arp: 0, melody: 10 }, upbeat: { bass: 1, chord: 7, melody: 11 }, epic: { bass: 5, chord: 7, arp: 8, melody: 9 }, dark: { chord: 3, melody: 11 },
  lofi: { bass: 4, chord: 1, melody: 9 }, playful: { bass: 4, chord: 6, melody: 4 }, cinematic: { bass: 2, chord: 6, melody: 7 },
};
/** A half step apart, either way round. */
const rubs = (a, b) => Math.abs(((a - b + 18) % 12) - 6) === 1;
const isSoft = (mood) => ['calm', 'lofi', 'playful'].includes(mood);

/** Writes a whole track: form, chords, parts, tune and ending. A note is { at, voice, midi, hold, velocity, gain, pan, room, part, options }; drums use `voice` for their kind. */
function compose(o, seconds, tempo) {
  const asked = words(o, 'mood', 'cinematic');
  // Near words mean the nearest mood.
  const moodName = own(NEAR_MOODS, asked) ?? asked;
  if (!moods.includes(moodName)) throw unknown('mood', moodName, moods);
  const mood = MOODS[moodName], beat = 60 / tempo, barLength = beat * 4;
  const from = number(o, 'from', number(o, 'at', 0, 0, 3600), 0, 3600), to = Math.max(from + beat, Math.min(seconds, number(o, 'to', seconds, 0, 3600)));
  const key = has(o, 'key') ? keyOf(words(o, 'key'), mood.minor) : { tonic: mood.tonic, minor: mood.minor };
  const energy = number(o, 'energy', mood.energy, 0, 1), dice = new Dice(moodName, Math.trunc(number(o, 'seed', 0)) * 31 + key.tonic), tuned = flag(o, 'melody', true);
  // Where the last chord strikes: on `to` if the film goes on, else early enough to ring out.
  const after = seconds - to >= 1, ring = after ? Math.min(3, seconds - to) : Math.min(Math.max(beat * 2, 1.4), (to - from) * 0.4);
  const hitAt = after ? to : to - ring, silentBy = after ? null : to, body = Math.max(0, hitAt - from);
  // Whole bars on the script's beat; what is left over lengthens the last bar or makes a short one.
  const starts = [];
  for (let t = from; hitAt - t > 0.05 && starts.length < 700;) {
    starts.push(t);
    t += barLength;
    if (hitAt - t < barLength * 0.5) break;
  }
  const bars = starts.length, intro = bars >= 8 ? 2 : bars >= 4 ? 1 : 0, peak = bars >= 6 ? Math.max(intro + 2, Math.round(bars * 0.55)) : bars;
  const progression = dice.pick(mood.progressions), second = dice.pick(mood.progressions), perChord = tempo > 150 ? 2 : 1;

  const steps = key.minor ? MINOR : MAJOR;
  const chord = (degree, at, length, seventh) => {
    const scale = steps.map((s) => (key.tonic + s) % 12);
    // The chord before home is made major in a minor key.
    if (key.minor && degree === 4) scale[6] = (key.tonic + 11) % 12;
    const tones = [0, 2, 4].map((s) => scale[(degree + s) % 7]);
    if (seventh) tones.push(scale[(degree + 6) % 7]);
    const third = (tones[1] - tones[0] + 12) % 12, fifth = (tones[2] - tones[0] + 12) % 12;
    let name = pitchNames[tones[0]] + (third === 3 ? (fifth === 6 ? 'dim' : 'm') : '');
    if (tones.length > 3) name += (tones[3] - tones[0] + 12) % 12 === 11 ? 'maj7' : '7';
    return { at, length, name, root: tones[0], tones, scale };
  };
  const chords = starts.map((start, i) => {
    const last = i === bars - 1, line = Math.trunc(i / perChord);
    let degree = (Math.trunc(line / 4) % 2 === 1 ? second : progression)[line % 4];
    if (i === 0) degree = progression[0];
    // Lead into the end from the chord that wants to go home.
    if (last && bars > 1) degree = (key.minor && moodName !== 'epic') || !key.minor ? 4 : 6;
    return chord(degree, start, last ? hitAt - start : barLength, mood.sevenths);
  });

  let notes = [];
  const put = (voice, midi, at, hold, vel, { gain = 0, pan = 0, part = 'chord', loose = 0.004 } = {}) => {
    if (at >= hitAt - 0.01 || at < from - 0.01) return;
    let t = at + dice.between(-loose, loose);
    if (Math.abs(at - from) < 0.001) t = from;
    notes.push({ at: t, voice, midi, hold: Math.max(0.03, Math.min(hold, hitAt - at)), velocity: clip(vel * dice.between(0.94, 1.04), 0.05, 1), gain, pan, room: roomFor(voice), part, options: {} });
  };
  const drumRooms = { snare: 0.14, clap: 0.18, tom: 0.22, crash: 0.2, rim: 0.14, kick: 0, 808: 0 };
  const drumAt = (kind, at, vel, { gain = 0, pan = 0, character = 'punchy', pitch: tuneBy = 0, decay = 1, loose = 0 } = {}) => {
    if (at >= hitAt - 0.01 || at < from - 0.01) return;
    const options = { character, pitch: tuneBy, decay };
    if (kind === 'openhat') options.open = true;
    notes.push({ at: at + (loose > 0 ? dice.between(-loose, loose) : 0), voice: kind, midi: 0, hold: 0.4, velocity: clip(vel, 0.05, 1), gain, pan, room: own(drumRooms, kind) ?? 0.08, part: 'drum', options });
  };
  /** Where each note of a chord sits, side to side. */
  const wide = (j) => [-0.65, 0.55, -0.2, 0.7][j % 4];
  /** The chord close to where the last one lay, without two notes a half step apart. */
  let lay = [];
  const voiced = (c, centre) => {
    let best = [], least = Infinity;
    for (let turn = 0; turn < c.tones.length; turn++) {
      const out = [];
      let last = centre - 8;
      for (let k = 0; k < c.tones.length; k++) {
        let m = c.tones[(turn + k) % c.tones.length];
        while (m <= last) m += 12;
        out.push(m); last = m;
      }
      let cost = Math.abs(out.reduce((a, b) => a + b, 0) / out.length - centre);
      if (lay.length === out.length) cost += out.reduce((s, m, i) => s + Math.abs(m - lay[i]), 0) * 0.5;
      for (let k = 1; k < out.length; k++) if (out[k] - out[k - 1] === 1) cost += 40;
      if (cost < least) { least = cost; best = out; }
    }
    lay = best;
    return best;
  };
  const above = (pc, low) => low + (((pc - low) % 12) + 12) % 12;

  // The tune: a shape for the first bar, an answer, the shape again, and a long note to close the line.
  const shapeA = dice.pick(mood.rhythms), shapeB = dice.pick(mood.rhythms), walks = [];
  for (let k = 0; k < 2; k++) { const walk = []; for (let i = 0; i < 8; i++) walk.push(dice.pick([-2, -1, -1, 1, 1, 2, 2, -3, 3])); walks.push(walk); }
  let sung = above(key.tonic, 72);
  const tune = (bar, c, vel, voice, gain) => {
    const inLine = ((bar % 4) + 4) % 4;
    // Scale notes that do not rub against the chord.
    const fine = c.scale.filter((p) => c.tones.includes(p) || !c.tones.some((t) => rubs(p, t))), LOW = 67, HIGH = 84;
    const rhythm = inLine === 3 ? [0, 2] : inLine % 2 === 1 ? shapeB : shapeA, walk = walks[inLine % 2];
    if (inLine === 0) sung = above(c.tones[bar % 8 === 0 ? 0 : 1], 72);
    for (let k = 0; k < rhythm.length; k++) {
      const b = rhythm[k], at = c.at + b * beat;
      if (at >= c.at + c.length - 0.05) break;
      const next = k + 1 < rhythm.length ? rhythm[k + 1] : 4, strong = b === 0 || b === 2 || next - b >= 1.5;
      let want = sung + walk[k % walk.length] + (inLine === 2 && k === rhythm.length - 1 ? 3 : 0);
      if (want > HIGH - 2) want = sung - 3;
      if (want < LOW + 2) want = sung + 3;
      const allowed = strong ? c.tones.slice(0, 3) : fine;
      let choice = sung, gap = 100;
      for (let m = LOW; m <= HIGH; m++) {
        if (!allowed.includes(m % 12)) continue;
        // Not the same note twice running, unless there is no other near.
        const far = Math.abs(m - want) * 2 + (m === sung ? 3 : 0);
        if (far < gap) { gap = far; choice = m; }
      }
      sung = choice;
      if (inLine === 3 && k === 1) continue;
      const hold = (inLine === 3 ? 3 : next - b) * beat * (moodName === 'playful' ? 0.7 : 0.95);
      put(voice, choice, at, Math.min(hold, c.at + c.length - at), vel * (strong ? 1 : 0.85), { gain, pan: 0.08, part: 'melody', loose: 0.006 });
    }
  };

  chords.forEach((c, i) => {
    const level = i < intro ? 0 : i < peak ? 1 : 2, fill = bars > 2 && (i === bars - 1 || i === peak - 1);
    // A steady rise in strength towards the end.
    const e = (0.72 + (0.28 * (i + 1)) / bars) * (0.75 + 0.35 * energy), count = Math.ceil(c.length / beat - 0.02);
    const b = (x) => c.at + x * beat + (Math.round(x * 2) % 2 === 1 ? (mood.swing * beat) / 6 : 0);
    const inside = (x) => x * beat < c.length - 0.02;
    const chordLay = voiced(c, 60);
    // An opening with few parts is brought up, so that the film does not start in a whisper.
    const lift = level === 0 ? 3 : 0, bassNote = above(c.root, moodName === 'dark' || moodName === 'epic' ? 33 : 36), fifth = above(c.tones[2], bassNote);
    switch (moodName) {
      case 'calm': {
        for (const m of chordLay) put('pad', m, c.at, c.length, 0.55 * e, { gain: -6 });
        const order = [0, 1, 2, chordLay.length > 3 ? 3 : 1, 2, 1, 2, 1];
        for (let k = 0; k < 8; k++) if (inside(k / 2) && (level > 0 || k % 2 === 0)) put('piano', chordLay[order[k] % chordLay.length] + (k === 3 || k === 6 ? 12 : 0), b(k / 2), beat, (k === 0 ? 0.62 : 0.45) * e, { gain: -2, pan: -0.12, part: 'arp', loose: 0.008 });
        if (level > 0) put('sub', bassNote, c.at, c.length * 0.95, 0.6 * e, { gain: -13, part: 'bass', loose: 0 });
        else put('piano', bassNote + 12, c.at, c.length, 0.5 * e, { gain: -4, part: 'bass' });
        if (level === 2 && energy > 0.3) for (let k = 0; k < count * 2; k++) drumAt('shaker', b(k / 2), k % 2 === 0 ? 0.3 : 0.5, { gain: -10, pan: 0.3, loose: 0.004 });
        if (tuned && level > 0 && bars > 1) tune(i - intro, c, 0.55 * e, mood.lead, -8);
        break;
      }
      case 'upbeat':
        if (level === 0) {
          for (let k = 1; k < count * 2; k += 2) chordLay.forEach((m, j) => put('pluck', m + 12, b(k / 2), beat * 0.4, 0.6 * e, { gain: -6 + lift, pan: wide(j) }));
          for (let k = 0; k < count * 2; k++) drumAt('hat', b(k / 2), k % 2 === 0 ? 0.6 : 0.4, { gain: -3, pan: 0.3 });
          for (const m of chordLay) put('pad', m, c.at, c.length, 0.55, { gain: -9 + lift });
        } else {
          for (let k = 0; k < count; k++) {
            if (level === 2 || k % 2 === 0) drumAt('kick', b(k), 0.95 * e, { gain: -1 });
            if (k % 2 === 1) { drumAt('clap', b(k), 0.8 * e, { gain: -4 }); drumAt('snare', b(k), 0.6 * e, { gain: -7, character: 'tight' }); }
            drumAt('hat', b(k), 0.45 * e, { gain: -8, pan: -0.35, loose: 0.003 });
            drumAt(level === 2 ? 'openhat' : 'hat', b(k + 0.5), 0.7 * e, { gain: level === 2 ? -11 : -7, pan: 0.45, decay: level === 2 ? 0.7 : 1 });
            chordLay.forEach((m, j) => put('pluck', m + 12, b(k + 0.5), beat * 0.4, 0.7 * e, { gain: -6, pan: wide(j) }));
          }
          for (const [x, m] of [[0, bassNote], [0.75, bassNote], [1.5, bassNote + 12], [2, bassNote], [2.75, fifth], [3.5, bassNote + 12]]) if (inside(x)) put('bass', m, b(x), beat * 0.42, 0.85 * e, { gain: -3, part: 'bass', loose: 0 });
          for (const m of chordLay) put('pad', m, c.at, c.length, 0.45, { gain: -9 });
          if (tuned && (level === 2 || bars < 6)) tune(i - peak, c, 0.8 * e, mood.lead, -5);
          else if (tuned) tuneLow(() => tune(i - intro, c, 0.6 * e, 'epiano', -8));
        }
        break;
      case 'epic': {
        const spin = [0, 0, 1, 0, 2, 0, 1, 2];
        for (let k = 0; k < 8; k++) if (inside(k / 2)) put('strings', chordLay[spin[k] % chordLay.length], b(k / 2), beat * 0.32, (k % 4 === 0 ? 0.85 : 0.6) * e, { gain: -5 + lift, pan: k % 2 === 0 ? -0.55 : 0.45, part: 'arp' });
        for (const m of chordLay) put('choir', m + (level === 2 ? 12 : 0), c.at, c.length, 0.55 * e, { gain: -9 + lift });
        put('strings', bassNote + 12, c.at, c.length, 0.7 * e, { gain: -6 + lift, pan: 0.2, part: 'bass' });
        if (level > 0) {
          put('sub', bassNote, c.at, c.length, 0.8 * e, { gain: -7, part: 'bass', loose: 0 });
          chordLay.forEach((m, j) => { put('brass', m - 12, c.at, beat * 1.8, 0.7 * e, { gain: -7, pan: wide(j) }); put('brass', m - 12, b(2), inside(2.5) ? beat * 1.8 : beat, 0.6 * e, { gain: -8, pan: wide(j) }); });
          for (const [x, vel] of level === 2 ? [[0, 1], [0.75, 0.55], [1.5, 0.8], [2, 0.95], [2.5, 0.5], [3, 0.85], [3.5, 0.7]] : [[0, 0.9], [2, 0.7], [3.5, 0.45]]) {
            if (!inside(x)) continue;
            drumAt('tom', b(x), vel * e, { gain: -2, pan: -0.15, character: 'deep', pitch: -7, decay: 1.4 });
            if (x === 0 || x === 2) drumAt('kick', b(x), vel * e, { gain: -3, character: 'deep' });
          }
        }
        if (level === 2) for (let k = 1; k < count; k += 2) drumAt('snare', b(k), 0.7 * e, { gain: -9, character: 'acoustic' });
        if (tuned && (level === 2 || bars < 6)) { tune(i - peak, c, 0.85 * e, 'brass', -5); tune(i - peak, c, 0.7, 'strings', -9); }
        break;
      }
      case 'dark':
        for (const m of chordLay.slice(0, 3)) put('pad', m - 12, c.at, c.length, 0.65 * e, { gain: -4 });
        put('sub', bassNote, c.at, c.length, 0.75 * e, { gain: -5, part: 'bass', loose: 0 });
        for (const x of [0, 2]) if (inside(x) && level > 0) { drumAt('kick', b(x), 0.7 * e, { gain: -4, character: 'deep', decay: 1.2 }); drumAt('kick', b(x + 0.33), 0.45 * e, { gain: -7, character: 'deep' }); }
        if (level === 2) {
          for (const m of chordLay.slice(0, 3)) put('strings', m, c.at, c.length, 0.5 * e, { gain: -9 });
          for (let k = 0; k < count * 4; k++) drumAt('hat', c.at + (k * beat) / 4, k % 4 === 2 ? 0.5 : 0.22, { gain: -11, pan: k % 2 === 0 ? -0.3 : 0.3, character: 'tight' });
          if (inside(3)) drumAt('rim', b(3), 0.6, { gain: -8, pan: 0.2 });
        }
        if (tuned) tune(i, c, (level === 0 ? 0.4 : 0.55) * e, 'glass', -7);
        if (level === 0) put('bass', bassNote + 12, c.at, beat * 2, 0.4, { gain: -8, part: 'bass' });
        break;
      case 'lofi':
        for (const [x, hold, vel] of [[0, 1.4, 0.65], [1.5, 0.45, 0.42], [2.5, 1.3, 0.55]]) if (inside(x)) chordLay.forEach((m, k) => put('epiano', m, b(x) + k * 0.012, beat * hold, vel * e, { gain: -4, pan: -0.15, loose: 0.006 }));
        put('sub', bassNote, c.at, beat * 1.4, 0.75 * e, { gain: -6, part: 'bass', loose: 0 });
        if (inside(2.5)) put('sub', fifth, b(2.5), beat * 0.9, 0.6 * e, { gain: -8, part: 'bass' });
        if (level > 0) {
          for (const x of [0, 1.75, 2.5]) if (inside(x)) drumAt('kick', b(x), (x === 0 ? 0.9 : 0.65) * e, { gain: -2, character: 'lofi' });
          for (const x of [1, 3]) if (inside(x)) drumAt('snare', b(x) + 0.008, 0.75 * e, { gain: -5, character: 'lofi' });
          for (let k = 0; k < count * 2; k++) drumAt('hat', b(k / 2), k % 2 === 0 ? 0.55 : 0.32, { gain: -9, pan: 0.25, character: 'lofi', loose: 0.006 });
        } else for (const x of [1, 3]) if (inside(x)) drumAt('rim', b(x), 0.45, { gain: -8, pan: 0.2 });
        if (tuned && (level === 2 || bars < 6)) tune(i - peak, c, 0.55 * e, 'piano', -6);
        break;
      case 'playful':
        for (let k = 0; k < count; k++) {
          put('pluck', k % 2 === 0 ? bassNote : fifth, b(k), beat * 0.35, 0.8 * e, { gain: -4, pan: -0.1, part: 'bass', loose: 0 });
          if (level > 0) for (const m of chordLay) put('marimba', m, b(k + 0.5), beat * 0.3, 0.55 * e, { gain: -8, pan: -0.3 });
          else if (k % 2 === 1) for (const m of chordLay) put('pluck', m, b(k), beat * 0.4, 0.55 * e, { gain: -9, pan: -0.3 });
        }
        if (level > 0) {
          for (const x of [0, 2]) if (inside(x)) drumAt('kick', b(x), 0.75 * e, { gain: -4, character: 'tight' });
          for (const x of [1, 3]) if (inside(x)) drumAt('clap', b(x), 0.65 * e, { gain: -6 });
          for (let k = 1; k < count * 2; k += 2) drumAt('rim', b(k / 2), 0.4, { gain: -10, pan: 0.35, pitch: 5 });
          if (level === 2) for (let k = 0; k < count * 4; k++) drumAt('shaker', b(k / 4), k % 4 === 2 ? 0.55 : 0.3, { gain: -11, pan: 0.3 });
        }
        if (tuned) tune(i, c, (level === 0 ? 0.6 : 0.75) * e, level === 2 ? 'flute' : 'marimba', level === 2 ? -6 : -4);
        break;
      default: { // cinematic
        const order = [0, 1, 2, 1, chordLay.length > 3 ? 3 : 0, 1, 2, 1];
        for (let k = 0; k < 8; k++) if (inside(k / 2)) put('piano', chordLay[order[k]] + (k >= 4 && level === 2 ? 12 : 0), b(k / 2), beat * 0.9, (k % 4 === 0 ? 0.65 : 0.48) * e, { gain: -3, pan: -0.15, part: 'arp', loose: 0.007 });
        for (const m of chordLay) put('strings', m, c.at, c.length, (level === 0 ? 0.4 : 0.6) * e, { gain: -10, pan: 0.1 });
        put('sub', bassNote, c.at, c.length, 0.65 * e, { gain: -8, part: 'bass', loose: 0 });
        if (level > 0) put('strings', bassNote + 12, c.at, c.length, 0.65 * e, { gain: -8, pan: 0.25, part: 'bass' });
        if (level === 2) {
          for (const m of chordLay) put('choir', m + 12, c.at, c.length, 0.45 * e, { gain: -13 });
          for (const [x, vel] of [[0, 0.85], [2, 0.55], [3.5, 0.4]]) {
            if (!inside(x)) continue;
            drumAt('tom', b(x), vel * e, { gain: -5, character: 'deep', pitch: -9, decay: 1.6 });
            if (x === 0) drumAt('kick', b(x), 0.8 * e, { gain: -5, character: 'deep' });
          }
        }
        if (tuned && level > 0) tune(i - intro, c, (level === 2 ? 0.75 : 0.55) * e, level === 2 ? 'strings' : 'piano', -5);
      }
    }
    // Into the busy part and into the end: a run on the drums and a rise.
    if (fill && energy > 0.25 && !['calm', 'dark'].includes(moodName)) {
      const end = c.at + c.length, beats = Math.min(2, c.length / beat), soft = moodName === 'lofi' || moodName === 'playful', up = moodName === 'upbeat';
      for (let k = 0; k < Math.trunc(beats * 4); k++) {
        const at = end - ((k + 1) * beat) / 4, x = 1 - k / (beats * 4);
        if (soft) { if (k < 3) drumAt('snare', at, 0.3 + 0.35 * x, { gain: -8, character: 'lofi' }); }
        else drumAt(up ? 'snare' : 'tom', at, (0.25 + 0.6 * x) * e, { gain: -6, pan: (k % 4) * 0.12 - 0.2, character: 'tight', pitch: up ? 0 : Math.trunc(k / 2) - 2 });
      }
    }
    if (fill && !isSoft(moodName) && c.length >= beat * 2) {
      notes.push({ at: c.at + c.length, voice: 'riser', midi: 0, hold: Math.min(c.length, barLength), velocity: 0.8, gain: -14 + energy * 4, pan: 0, room: 0.2, part: 'drum', options: {} });
    }
    if (i === peak && i > 0) drumAt('crash', c.at, 0.85 * e, { gain: moodName === 'calm' || moodName === 'dark' ? -14 : -5 });
  });
  /** The same tune an octave down. */
  function tuneLow(play) { const first = notes.length; play(); for (let i = first; i < notes.length; i++) notes[i].midi -= 12; }
  for (const n of notes) n.gain += own(DESK[moodName], n.part) ?? 0;
  // The last chord, home.
  const home = chord(0, hitAt, ring, false);
  const finalLay = bars === 0 ? [above(home.tones[0], 57), above(home.tones[1], 60), above(home.tones[2], 63)] : voiced(home, 60), held = after ? ring : ring * 0.85;
  // A quiet piece ends quietly.
  const hush = ['calm', 'lofi', 'dark'].includes(moodName) ? -2 : 3;
  const end = (voice, midi, vel, gain, pan = 0, part = 'chord', delay = 0) => notes.push({ at: hitAt + delay, voice, midi, hold: held, velocity: vel, gain: gain + hush, pan, room: Math.max(0.3, roomFor(voice)), part, options: {} });
  const main = { calm: 'piano', upbeat: 'pluck', epic: 'brass', dark: 'pad', lofi: 'epiano', cinematic: 'strings', playful: 'marimba' }[moodName];
  finalLay.forEach((m, k) => {
    end(main, m, 0.8, -5, -0.15, 'chord', moodName === 'calm' || moodName === 'lofi' ? k * 0.025 : 0);
    if (moodName === 'epic' || moodName === 'cinematic') end('choir', m + 12, 0.6, -10, 0.15);
    if (moodName === 'upbeat' || moodName === 'playful') end('piano', m, 0.7, -7, 0.1);
  });
  end('sub', above(key.tonic, 33), 0.85, -5, 0, 'bass');
  end('piano', above(key.tonic, 45), 0.8, -5, 0.1, 'bass');
  if (tuned) end(moodName === 'epic' ? 'brass' : moodName === 'cinematic' ? 'piano' : 'bell', above(key.tonic, 72), 0.55, -9, 0.1, 'melody');
  if (!['calm', 'lofi'].includes(moodName)) {
    const strike = { at: hitAt, midi: 0, hold: 0.4, pan: 0, part: 'drum' };
    notes.push({ ...strike, voice: 'kick', velocity: 0.95, gain: -1, room: 0.1, options: { character: moodName === 'playful' ? 'tight' : 'deep' } });
    if (moodName !== 'playful') notes.push({ ...strike, voice: 'crash', velocity: 0.8, gain: moodName === 'dark' ? -13 : -6, room: 0.25, options: {} });
  }
  chords.push(home);
  if (body <= 0.01) notes = notes.filter((n) => n.at >= hitAt - 0.01);
  return { notes, chords, hit: hitAt, silentBy, endFade: Math.min(1.2, ring * 0.6), key, beat };
}

// Film sounds -----------------------------------------------------------------------------------------

const SIZES = { tiny: 0.1, small: 0.2, medium: 0.5, big: 0.85, large: 0.85, huge: 1.0 };
const sizeOf = (o, usual) => (typeof o.size === 'string' ? own(SIZES, o.size) ?? usual : number(o, 'size', usual, 0, 1));

/** A rise in noise and tone that ends on its peak. */
function riser(length, seed) {
  const n = samples(length), tail = samples(0.04), env = silence(n + tail);
  for (let i = 0; i < n; i++) { const x = i / n; env[i] = 0.015 + 0.985 * x * x * x; }
  for (let i = 0; i < tail; i++) { const x = 1 - i / tail; env[n + i] = x * x; }
  DSP.rise(env, 0.05);
  const sides = [0, 1].map((k) => {
    const w = DSP.sweep(DSP.noise(n + tail, seed + 71 + k * 13), 2.2, true, (t) => 350 * 24 ** Math.min(1, t / length)), turns = new Float64Array(n + tail);
    let phase = k * 0.4;
    for (let i = 0; i < turns.length; i++) { phase += (110 * (1 + k) * 0.5 * 4 ** Math.min(1, i / n) * (k === 0 ? 2 : 2.01)) / rate; turns[i] = phase; }
    add(table(turns, 900, { bright: 9000 }), w, 0, 0.16);
    DSP.times(w, env);
    return w;
  });
  const take = new Take(sides[0], sides[1]);
  DSP.level(take, 0.5);
  return [take, n];
}

const FILM_ROOMS = { impact: 0.25, boom: 0.25, whoosh: 0.12, swish: 0.1, riser: 0.15, downlifter: 0.2, hit: 0.2, ding: 0.25, success: 0.2, notification: 0.18, thunder: 0.3, drip: 0.3, bubble: 0.15,
  coin: 0.1, laser: 0.12, zap: 0.1, strike: 0.18, footsteps: 0.14, camera: 0.06, key: 0.05, click: 0.04, pop: 0.08, page: 0.08 };
/** Brings a sound to its level and lets it end softly. */
function one(take, loud) { DSP.level(take, loud); take.each((a) => DSP.fall(a, 0.006)); return take; }
const two = (f) => { const l = f(0); return new Take(l, f(1)); };

function film(kind, o, seed, seconds, plan) {
  const c = shared(o, plan, own(FILM_ROOMS, kind) ?? 0), size = sizeOf(o, 0.5), force = number(o, 'force', 0.7, 0, 1), atStart = words(o, 'anchor') === 'start';
  const long = number(o, 'for', -1, 0.02, 600), length = (usual) => (long > 0 ? long : usual);
  let make, cost = 2;
  switch (kind) {
    case 'whoosh': case 'swish': {
      const swish = kind === 'swish', dur = length(swish ? 0.14 + size * 0.14 : 0.35 + size * 1.1), way = words(o, 'direction');
      let a = number(o, 'from', 0, -1, 1), b = number(o, 'to', 0, -1, 1);
      if (!has(o, 'from') && !has(o, 'to')) { if (way === 'right') { a = -0.8; b = 0.8; } else if (way === 'left') { a = 0.8; b = -0.8; } }
      const peak = way === 'up' ? 0.75 : way === 'down' ? 0.3 : 0.55, low = (swish ? 1600 : 650) * 2 ** (-(size - 0.5) * 2.2), high = low * (swish ? 4 : 5.5);
      c.pan = 0;
      make = () => {
        const n = samples(dur), top = Math.max(1, Math.trunc(n * peak)), env = silence(n);
        for (let i = 0; i < n; i++) env[i] = i <= top ? (i / top) ** 2.6 : Math.max(0, 1 - (i - top) / Math.max(1, n - top)) ** 2.2;
        const at = (t) => {
          const x = Math.min(1, t / dur);
          if (way === 'up') return low * (high / low) ** x;
          if (way === 'down') return high * (low / high) ** x;
          return low * (high / low) ** (x < peak ? x / peak : 1 - (0.7 * (x - peak)) / (1 - peak));
        };
        const t = two((k) => {
          const noise = DSP.noise(n, seed + 81 + k * 17), w = DSP.sweep(noise, swish ? 2.4 : 1.5, true, at);
          add(DSP.sweep(noise, 0.7, false, (x) => at(x) * 0.45), w, 0, 0.25 + 0.5 * size);
          DSP.times(w, env);
          // Where it is, from one side to the other.
          for (let i = 0; i < n; i++) { const p = ((a + ((b - a) * i) / n + 1) * Math.PI) / 4; w[i] *= k === 0 ? Math.cos(p) : Math.sin(p); }
          return w;
        });
        DSP.level(t, swish ? 0.4 : 0.4 + 0.25 * size);
        t.each((w) => { DSP.rise(w, 0.004); DSP.fall(w, 0.01); });
        return [t, atStart ? 0 : top];
      };
      cost = dur;
      break;
    }
    case 'riser': {
      const dur = length(2);
      make = () => { const r = riser(dur, seed % 8); return [r[0], atStart ? 0 : r[1]]; };
      cost = dur;
      break;
    }
    case 'downlifter': {
      const dur = length(1.8);
      make = () => {
        const n = samples(dur);
        return [one(two((k) => {
          const w = DSP.sweep(DSP.noise(n, seed + 91 + k), 1.6, true, (t) => 7000 * 0.03 ** Math.min(1, t / dur));
          add(thump(dur, k === 0 ? 440 : 443, 55, { slide: dur / 3, tau: dur, attack: 0.003 }), w, 0, 0.3);
          DSP.times(w, DSP.decay(n, dur / 3.5)); DSP.rise(w, 0.002); DSP.fall(w, dur * 0.3);
          return w;
        }), 0.45), 0];
      };
      cost = dur;
      break;
    }
    case 'impact':
      make = () => {
        const deep = 0.6 + size, w = thump(1.6 * deep, 150, 38 + 16 * (1 - size), { slide: 0.035, tau: 0.3 * deep });
        DSP.drive(w, 0.35);
        add(burst(0.9, 'low', 1400 + 3000 * force, { tau: 0.09 * deep, seed }), w, 0, 0.55);
        add(burst(0.05, 'high', 2500, { tau: 0.006, seed: seed + 1, attack: 0.0002 }), w, 0, 0.5 * force);
        return [one(new Take(w), 0.5 + 0.35 * force), 0];
      };
      break;
    case 'boom':
      make = () => {
        const w = thump(3, 85, 34, { slide: 0.12, tau: 0.75 * (0.6 + size), attack: 0.002 });
        DSP.drive(w, 0.25);
        add(burst(1.6, 'low', 190, { tau: 0.35, seed, attack: 0.001 }), w, 0, 1.4);
        DSP.fall(w, 0.4);
        return [one(new Take(w), 0.75), 0];
      };
      cost = 3;
      break;
    case 'hit':
      make = () => {
        const w = thump(0.6, 230, 75, { slide: 0.02, tau: 0.11 });
        DSP.drive(w, 0.3);
        add(burst(0.3, 'band', 1800, { q: 0.9, tau: 0.045, seed, attack: 0.0002 }), w, 0, 1.1);
        return [one(new Take(w), 0.65), 0];
      };
      break;
    case 'click':
      make = () => {
        const w = thump(0.012, 2400, 2100, { slide: 0.002, tau: 0.0016, attack: 0.0002 });
        add(burst(0.006, 'high', 3000, { tau: 0.0008, seed, attack: 0.0001 }), w, 0, 0.4);
        return [one(new Take(w), 0.35), 0];
      };
      break;
    case 'tick':
      make = () => {
        const w = thump(0.03, 4200, 4200, { slide: 0.01, tau: 0.004, attack: 0.0002 });
        add(thump(0.02, 6900, 6900, { slide: 0.01, tau: 0.002, attack: 0.0001 }), w, 0, 0.5);
        return [one(new Take(w), 0.28), 0];
      };
      break;
    case 'key': {
      const tune = new Dice('key', seed).between(0.85, 1.15);
      make = () => {
        const press = burst(0.03, 'band', 3200 * tune, { q: 1.2, tau: 0.0035, seed, attack: 0.0002 }), w = thump(0.08, 260 * tune, 170 * tune, { slide: 0.008, tau: 0.012, attack: 0.0003 });
        DSP.scale(w, 0.6);
        add(press, w, 0, 1.6);
        // The key comes back up.
        add(burst(0.012, 'band', 4200 * tune, { q: 1.5, tau: 0.002, seed: seed + 9 }), w, samples(0.062), 0.5);
        return [one(new Take(w), 0.32), 0];
      };
      break;
    }
    case 'pop':
      make = () => [one(new Take(thump(0.14, 320, 940, { slide: 0.022, tau: 0.028, attack: 0.001 })), 0.45), 0];
      break;
    case 'ding': {
      const f = frequency(pitch(has(o, 'pitch') ? o.pitch : 'A5'));
      make = () => [one(note('bell', f, 0.5, 0.8, 0), 0.35), 0];
      break;
    }
    case 'success': case 'error': case 'notification': case 'coin':
      make = () => {
        let w = silence(samples(2));
        const play = (voice, midi, at, hold, g) => add(note(voice, frequency(midi), hold, 0.8, 0).left, w, samples(at), g);
        if (kind === 'success') { play('marimba', 72, 0, 0.2, 1); play('marimba', 76, 0.09, 0.2, 1); play('marimba', 79, 0.18, 0.3, 1); play('bell', 84, 0.27, 0.4, 0.8); }
        else if (kind === 'notification') { play('glass', 76, 0, 0.18, 1); play('glass', 81, 0.13, 0.5, 1.1); }
        else {
          const coin = kind === 'coin';
          for (const [midi, at, hold] of coin ? [[83, 0, 0.07], [88, 0.075, 0.4]] : [[51, 0, 0.13], [46, 0.17, 0.3]]) {
            const n = samples(hold), f = frequency(midi), s = table(DSP.turns(n, f), f, { square: true, bright: coin ? 9000 : 2600 });
            if (coin) DSP.times(s, DSP.decay(n, hold * 0.5));
            DSP.rise(s, 0.001); DSP.fall(s, 0.012);
            add(s, w, samples(at));
          }
          w = w.slice(0, samples(0.55));
        }
        return [one(new Take(w), 0.35), 0];
      };
      break;
    case 'camera':
      make = () => {
        const w = silence(samples(0.22));
        for (const [at, f, g] of [[0, 2600, 1], [0.018, 1400, 0.5], [0.085, 3400, 0.85], [0.1, 900, 0.45]]) add(burst(0.045, 'band', f, { q: 1.3, tau: 0.006, seed: seed + f, attack: 0.0002 }), w, samples(at), g);
        return [one(new Take(w), 0.5), 0];
      };
      break;
    case 'page':
      make = () => {
        const n = samples(length(0.42)), w = DSP.sweep(DSP.noise(n, seed + 101), 0.9, true, (t) => 1800 + (3200 * t) / 0.42);
        const env = DSP.line([[0, 0], [0.002, 0.7], [0.04, 0.25], [0.17, 1], [0.25, 0.3], [0.33, 0.65], [0.42, 0]], n), dice = new Dice('page', seed);
        for (let k = 0; k < n; k += 240) { const g = dice.between(0.55, 1); for (let i = k; i < Math.min(n, k + 240); i++) env[i] *= g; }
        DSP.times(w, DSP.filter(env, 'low', 400));
        return [one(new Take(w), 0.3), 0];
      };
      break;
    case 'glitch': {
      const dur = length(0.45);
      make = () => {
        const n = samples(dur), w = silence(n), dice = new Dice('glitch', seed);
        for (let k = 0; k < n;) {
          const m = Math.min(n - k, samples(dice.between(0.012, 0.06))), what = k === 0 ? 1 : Math.trunc(dice.between(0, 4));
          let piece;
          if (what === 0) piece = silence(m);
          else if (what === 1) { const f = dice.between(200, 2400); piece = table(DSP.turns(m, f), f, { square: true }); }
          else if (what === 2) piece = DSP.noise(m, k);
          else {
            const bit = DSP.sine(samples(0.004), dice.between(900, 6000));
            piece = silence(m);
            for (let j = 0; j < m; j += bit.length) add(bit, piece, j);
          }
          DSP.rise(piece, 0.0006); DSP.fall(piece, 0.0012);
          add(piece, w, k, dice.between(0.4, 1));
          k += m;
        }
        return [one(new Take(w), 0.35), 0];
      };
      cost = dur;
      break;
    }
    case 'static': {
      const dur = length(0.6);
      make = () => {
        const n = samples(dur), w = DSP.filter(DSP.filter(DSP.noise(n, seed + 111), 'high', 900), 'low', 7000), dice = new Dice('static', seed);
        for (let k = 0; k < n; k += 480) { const g = dice.next() < 0.1 ? 1 : dice.between(0.15, 0.5); for (let i = k; i < Math.min(n, k + 480); i++) w[i] *= g; }
        DSP.rise(w, 0.004); DSP.fall(w, 0.02);
        return [one(new Take(w), 0.25), 0];
      };
      cost = dur;
      break;
    }
    case 'wind': case 'rain': case 'fire': case 'engine': case 'vinyl': case 'roomtone': {
      // An ambient sound: until told otherwise it lasts to the end of the film.
      const dur = Math.min(600, long > 0 ? long : Math.max(0.2, seconds - c.at)), speed = number(o, 'speed', 1, 0.2, 4), rumble = has(o, 'pitch') ? frequency(pitch(o.pitch)) : 48;
      cost = dur;
      make = () => {
        const n = samples(dur);
        const sides = two((k) => {
          const dice = new Dice(kind, seed * 7 + k);
          let w;
          /** Many of a few small sounds, strewn over the whole. */
          const strew = (many, list, loud) => { for (let i = 0; i < many; i++) { const what = list[Math.trunc(dice.between(0, list.length))], at = Math.trunc(dice.between(0, n)); add(what, w, at, loud(dice.next())); } };
          if (kind === 'wind') {
            const a = dice.between(0, 6), b = dice.between(0, 6), gust = (t) => 0.5 + 0.3 * Math.sin(t * 0.9 + a) + 0.2 * Math.sin(t * 2.3 + b), env = silence(n);
            w = DSP.sweep(DSP.noise(n, seed + 121 + k), 1.8, true, (t) => 220 + 750 * Math.max(0, gust(t)) * (0.4 + force));
            for (let i = 0; i * 480 < n; i++) env.fill(0.25 + Math.max(0, gust(i / 100)), i * 480, (i + 1) * 480);
            DSP.times(w, DSP.filter(env, 'low', 30));
          } else if (kind === 'rain') {
            w = DSP.filter(DSP.filter(DSP.noise(n, seed + 131 + k), 'high', 1200), 'low', 6500);
            DSP.scale(w, 0.35);
            strew(Math.trunc(dur * (60 + 260 * force)), Array.from({ length: 12 }, (_, i) => thump(0.012, 1500 + i * 420, 2200 + i * 500, { slide: 0.004, tau: 0.0025, attack: 0.0004 })), (x) => x ** 3 * 2.6);
          } else if (kind === 'fire') {
            w = DSP.filter(DSP.filter(DSP.noise(n, seed + 141 + k), 'low', 320), 'high', 50);
            DSP.scale(w, 1.3);
            strew(Math.trunc(dur * 22), Array.from({ length: 8 }, (_, i) => burst(0.012, 'high', 900 + i * 500, { tau: 0.0012 + (i % 3) * 0.001, seed: seed + i, attack: 0.0003 })), (x) => x ** 4 * 1.6);
          } else if (kind === 'engine') {
            const f = rumble * speed, turns = DSP.turns(n, f, k * 0.1);
            vibrato(turns, f, { cents: 30, speed: 2.3, after: 0, phase: k * 0.2 });
            w = table(turns, f, { bright: 1500 * speed });
            add(table(DSP.turns(n, f * 0.5), f * 0.5, { square: true, bright: 900 }), w, 0, 0.5);
            const growl = DSP.filter(DSP.noise(n, seed + 151 + k), 'low', 700);
            sway(growl, DSP.sine(n, f * 0.5), 1);
            add(growl, w, 0, 0.5);
            w = DSP.filter(w, 'low', 1400 * speed);
          } else if (kind === 'vinyl') {
            w = DSP.filter(DSP.filter(DSP.noise(n, seed + 161 + k), 'high', 500), 'low', 5000);
            DSP.scale(w, 0.035);
            strew(Math.trunc(dur * 9), Array.from({ length: 6 }, (_, i) => burst(0.004, 'band', 1500 + i * 900, { tau: 0.0005, seed: seed + i, attack: 0.0001 })), (x) => x ** 3);
          } else w = DSP.filter(DSP.filter(DSP.noise(n, seed + 171 + k), 'low', 260), 'low', 900);
          const edge = Math.min(kind === 'roomtone' || kind === 'vinyl' ? 0.2 : 0.6, dur * 0.3);
          DSP.rise(w, edge); DSP.fall(w, edge);
          return w;
        });
        return [one(sides, own({ roomtone: 0.006, vinyl: 0.12, engine: 0.3, fire: 0.4 }, kind) ?? 0.15 + 0.25 * force), 0];
      };
      break;
    }
    case 'thunder': {
      const dur = length(4);
      make = () => {
        const n = samples(dur);
        return [one(two((k) => {
          const w = DSP.filter(DSP.filter(DSP.noise(n, seed + 181 + k), 'low', 260), 'high', 28), dice = new Dice('thunder', seed + k), points = [[0, 1], [0.25, 0.5]];
          for (let t = 0.25; t < dur;) { t += dice.between(0.12, 0.4); points.push([t, dice.between(0.3, 1) * Math.exp((-t / dur) * 2.2)]); }
          DSP.times(w, DSP.line(points, n));
          DSP.scale(w, 2.2);
          add(burst(0.5, 'low', 3500, { tau: 0.07, seed: seed + 191 + k }), w, 0, 0.5 + 0.5 * force);
          DSP.rise(w, 0.001); DSP.fall(w, dur * 0.35);
          return w;
        }), 0.6), 0];
      };
      cost = dur;
      break;
    }
    case 'drip': {
      const f = new Dice('drip', seed).between(750, 1100);
      make = () => {
        const w = thump(0.16, f, f * 2.3, { slide: 0.045, tau: 0.03, attack: 0.0008 });
        add(thump(0.08, f * 2.6, f * 3.4, { slide: 0.02, tau: 0.012, attack: 0.001 }), w, samples(0.045), 0.3);
        return [one(new Take(w), 0.4), 0];
      };
      break;
    }
    case 'bubble': {
      const count = Math.trunc(number(o, 'count', 1, 1, 200));
      make = () => {
        const dice = new Dice('bubble', seed), w = silence(samples(0.2 + count * 0.09));
        let at = 0;
        for (let i = 0; i < count; i++) {
          const f = dice.between(260, 620);
          add(thump(0.15, f, f * 2.6, { slide: 0.06, tau: 0.035, attack: 0.002 }), w, samples(at), dice.between(0.6, 1));
          at += dice.between(0.04, 0.09);
        }
        return [one(new Take(w), 0.35), 0];
      };
      cost = 0.2 + count * 0.09;
      break;
    }
    case 'footsteps': {
      const steps = Math.trunc(number(o, 'steps', 4, 1, 400)), every = number(o, 'every', 0.5, 0.15, 5), surface = words(o, 'surface', 'wood');
      if (!['wood', 'stone', 'grass'].includes(surface)) throw unknown('surface', surface, ['wood', 'stone', 'grass']);
      // Each step is its own cue, so that each lands on time.
      for (let i = 0; i < steps; i++) {
        const v = seed + (i % 4);
        plan.cues.push({ ...c, at: c.at + i * every, pan: clip(c.pan + (i % 2 === 0 ? -0.06 : 0.06), -1, 1), key: `step ${surface} ${seed} ${i % 4}`, make: () => {
          const tune = new Dice('step', v).between(0.9, 1.1), w = silence(samples(0.25));
          if (surface === 'grass') {
            add(burst(0.2, 'band', 2600 * tune, { q: 0.6, tau: 0.045, seed: v, attack: 0.001 }), w);
            add(burst(0.12, 'low', 500, { tau: 0.02, seed: v + 1 }), w, 0, 0.8);
          } else {
            const stone = surface === 'stone';
            add(thump(0.15, (stone ? 190 : 140) * tune, (stone ? 110 : 80) * tune, { slide: 0.012, tau: stone ? 0.018 : 0.035 }), w);
            add(burst(0.08, 'band', (stone ? 2800 : 900) * tune, { q: stone ? 0.8 : 1.6, tau: stone ? 0.008 : 0.016, seed: v, attack: 0.0002 }), w, 0, stone ? 1.3 : 0.9);
            add(burst(0.05, 'high', 3000, { tau: 0.008, seed: v + 2 }), w, samples(0.055), 0.25);
          }
          return [one(new Take(w), 0.4), 0];
        } });
        plan.total += 0.3;
      }
      return;
    }
    case 'heartbeat': {
      const count = Math.trunc(number(o, 'count', 1, 1, 600)), every = number(o, 'every', 0.9, 0.4, 5);
      for (let i = 0; i < count; i++) {
        plan.cues.push({ ...c, at: c.at + i * every, key: 'heart', make: () => {
          const w = silence(samples(0.6));
          add(thump(0.25, 95, 46, { slide: 0.03, tau: 0.06, attack: 0.002 }), w);
          add(thump(0.25, 85, 42, { slide: 0.03, tau: 0.05, attack: 0.002 }), w, samples(0.27), 0.65);
          DSP.drive(w, 0.2);
          return [one(new Take(w), 0.6), 0];
        } });
        plan.total += 0.6;
      }
      return;
    }
    case 'laser':
      make = () => {
        const n = samples(0.35), w = table(DSP.slide(n, 2600, 180, 0.075), 700, { square: true });
        add(DSP.sineOf(DSP.slide(n, 2600, 180, 0.075)), w, 0, 0.6);
        DSP.times(w, DSP.decay(n, 0.11)); DSP.rise(w, 0.0006); DSP.fall(w, 0.02);
        return [one(new Take(w), 0.35), 0];
      };
      break;
    case 'zap':
      make = () => {
        const n = samples(length(0.28)), w = table(DSP.slide(n, 900, 90, 0.09), 300);
        add(DSP.filter(DSP.noise(n, seed + 201), 'high', 1500), w, 0, 0.7);
        DSP.times(w, DSP.sine(n, 95));
        DSP.times(w, DSP.decay(n, 0.1)); DSP.rise(w, 0.0004); DSP.fall(w, 0.02);
        return [one(new Take(w), 0.45), 0];
      };
      break;
    case 'subdrop': {
      const dur = length(1.8);
      make = () => {
        const w = thump(dur, 160, 31, { slide: dur * 0.22, tau: dur * 0.5, attack: 0.002 });
        DSP.drive(w, 0.2); DSP.fall(w, dur * 0.3);
        return [one(new Take(w), 0.7), 0];
      };
      cost = dur;
      break;
    }
    case 'tapestop': {
      const dur = length(0.8);
      plan.stops.push({ at: c.at, length: dur, hold: dur });
      make = () => {
        const n = samples(dur), turns = new Float64Array(n);
        let phase = 0;
        for (let i = 0; i < n; i++) { phase += (220 * (1 - i / n) ** 1.5) / rate; turns[i] = phase; }
        const w = table(turns, 220, { bright: 2200 });
        add(burst(dur, 'low', 600, { tau: dur, seed }), w, 0, 0.3);
        DSP.times(w, DSP.line([[0, 1], [dur * 0.7, 0.7], [dur, 0]], n)); DSP.rise(w, 0.002);
        return [one(new Take(w), 0.12), 0];
      };
      cost = dur;
      break;
    }
    case 'strike': {
      const material = words(o, 'material', 'wood');
      if (!Object.hasOwn(MATERIALS, material)) throw unknown('material', material, Object.keys(MATERIALS));
      make = () => [strike(material, size, force, seed % 16), 0];
      c.gain *= 0.25 + 0.75 * force;
      break;
    }
    default: return;
  }
  c.make = make;
  plan.cues.push(c);
  plan.total += cost;
}

// Ratios, base pitch, seconds to die, knock: how loud, how bright, how long.
const MATERIALS = {
  glass: [[1, 2.32, 4.25, 6.63, 9.38], 1150, 0.32, 0.2, 7000, 0.002],
  metal: [[1, 1.59, 2.14, 2.65, 3.61, 4.23, 5.43], 430, 0.6, 0.25, 6000, 0.002],
  wood: [[1, 2.57, 4.9, 8.1], 290, 0.055, 0.6, 2600, 0.004],
  stone: [[1, 1.71, 2.93, 4.12, 5.8], 640, 0.028, 0.9, 4200, 0.005],
  plastic: [[1, 2.21, 3.73, 5.12], 560, 0.035, 0.5, 3400, 0.003],
  rubber: [[1, 1.93], 130, 0.05, 0.3, 500, 0.006],
  cloth: [[1], 140, 0.02, 1.4, 650, 0.028],
};
/** Something of a material is struck: its own ringing pitches, each dying in its own time, and the knock. */
function strike(material, size, force, seed) {
  const [ratios, f, die, knock, bright, short] = MATERIALS[material], dice = new Dice('strike', seed);
  const tune = 2 ** ((0.5 - size) * 2.6) * dice.between(0.96, 1.04), long = 0.45 + size * 1.1, n = samples(Math.min(5, die * long * 7 + 0.05)), w = silence(n);
  const list = ratios.map((r, k) => [r, (k === 0 ? 1 : (0.35 + 0.55 * force) ** k * dice.between(0.6, 1.3)) * (material === 'cloth' ? 0.25 : 1), (1 + k * 0.45) / (die * long), 0.0003]);
  partials(n, f * tune, list, w, seed);
  add(burst(Math.min(0.2, short * 8), 'low', bright * (0.5 + force) * Math.min(2, tune), { tau: short * long, seed: seed + 211, attack: 0.0002 }), w, 0, knock * (0.5 + 0.7 * force));
  DSP.fall(w, 0.01);
  const t = new Take(w);
  DSP.level(t, 0.55);
  return t;
}

// Files and speech ------------------------------------------------------------------------------------

/** A file's sound comes from `things.sound`, at 48 kHz. When it is not there yet that throws Wanted, which is let through. */
function load(o, things) {
  const speed = number(o, 'speed', 1, 0.25, 4), from = number(o, 'from', 0, 0, 36000), length = number(o, 'for', 1200, 0.001, 1200);
  const all = things.sound(words(o, 'src')), start = Math.min(all.left.length, samples(from)), stop = start + samples(Math.min(length * speed + 0.1, 1200));
  const t = new Take(all.left.slice(start, stop), (all.right?.length ? all.right : all.left).slice(start, stop));
  if (speed !== 1 && t.count > 1) {
    const n = Math.trunc((t.count - 1) / speed);
    t.each((w) => {
      const out = silence(n);
      for (let i = 0; i < n; i++) { const x = i * speed, k = Math.min(w.length - 2, Math.trunc(x)); out[i] = w[k] + (w[k + 1] - w[k]) * (x - k); }
      return out;
    });
  }
  const keep = Math.min(t.count, samples(length));
  t.each((w) => (w.length > keep ? w.slice(0, keep) : w));
  return t;
}

const speak = (o, things) => said(o, things).take;
/** Spoken lines are kept, so that one asked for by the mouth is the one that is heard. */
const spoken = new WeakMap();
/** A spoken line and when each of its words is heard: { take, words: [{ w, at, end }] }. */
function said(o, things) {
  const text = prefix(words(o, 'text'), 5000);
  if (!text.trim()) throw new EditError('speak needs some text');
  const got = things.speech({ text, voice: words(o, 'voice', 'en-US'), speed: number(o, 'speed', 1, 0.5, 2) });
  if (!got?.samples?.length) throw new EditError('this PC could not speak the words here; record them and use sound.file instead');
  let line = spoken.get(got);
  if (!line) {
    const take = new Take(got.samples, got.samples), marks = [];
    let from = 0;
    for (const w of got.words ?? []) { const i = text.indexOf(w.w, from); if (i >= 0) { marks.push({ from: i, at: w.at }); from = i + w.w.length; } }
    line = { take, words: timed(text, take, marks) };
    spoken.set(got, line);
  }
  return line;
}
/** The voice says where its words begin; where it does not, they are laid over the stretches in which something is heard, by their length. */
function timed(text, take, marks) {
  const level = levels(take), loud = level.map((v) => v > 0.08), first = loud.indexOf(true), last = loud.lastIndexOf(true);
  if (first < 0) return [];
  const begin = first / 60, finish = (last + 1) / 60, list = [...text.matchAll(/\S+/g)].map((m) => ({ w: m[0], from: m.index }));
  if (!list.length) return [];
  let starts = list.map((w, k) => marks.find((m) => m.from >= w.from && m.from < (list[k + 1]?.from ?? Infinity))?.at ?? null);
  const known = starts.filter((s) => s !== null);
  if (known.length < Math.max(1, Math.trunc((list.length * 2) / 3)) || known.some((s, i) => i > 0 && known[i - 1] > s)) {
    // Time counts only where something is heard.
    const heard = [...loud.keys()].filter((i) => loud[i]), size = list.map((w) => [...w.w].length + 1.5), all = size.reduce((a, b) => a + b, 0);
    let gone = 0;
    starts = size.map((s) => { const at = heard[Math.min(heard.length - 1, Math.trunc((gone / all) * heard.length))] / 60; gone += s; return at; });
  }
  starts.forEach((s, k) => { if (s === null) starts[k] = k === 0 ? begin : (starts[k - 1] + (starts.slice(k + 1).find((x) => x !== null) ?? finish)) / 2; });
  return list.map(({ w }, k) => {
    const at = Math.max(begin, starts[k]), next = k + 1 < list.length ? Math.max(at + 0.03, starts[k + 1]) : Math.max(at + 0.05, finish);
    // A word ends where the voice falls silent, not where the next one begins. The last rest of at least 0.08 seconds before the next word counts.
    let e = Math.min(loud.length, Math.ceil(next * 60)), quiet = 0;
    for (let i = e - 1; i > Math.trunc(at * 60) + 2; i--) {
      if (loud[i]) { if (quiet >= 5) { e = i + 1; break; } quiet = 0; } else quiet++;
    }
    return { w, at, end: Math.min(next, Math.max(at + 0.05, e / 60)) };
  });
}
/** Sixty values a second, 0 to 1. */
function levels(take) {
  const step = rate / 60, w = take.left, out = [];
  for (let i = 0; i < w.length; i += step) { const end = Math.min(w.length, i + step); let s = 0; for (let j = i; j < end; j++) s += w[j] * w[j]; out.push(Math.sqrt(s / Math.max(1, end - i))); }
  const top = sorted(out)[out.length - Math.trunc(out.length / 50) - 1] ?? 0;
  return top > 1e-6 ? out.map((v) => Math.min(1, v / top)) : out;
}

// The mix ---------------------------------------------------------------------------------------------

const newBus = (n) => ({ left: silence(n), right: silence(n), roomLeft: silence(n), roomRight: silence(n), echoLeft: silence(n), echoRight: silence(n) });
const both = (a, b) => { add(b, a); return a; };

function mix(plan, n) {
  // Sounds used more than once are made once, and let go after their last use.
  const made = new Map(), last = new Map();
  plan.cues.forEach((c, i) => { if (c.key) last.set(c.key, i); });
  const music = newBus(n), other = newBus(n), heard = [];
  plan.cues.forEach((c, i) => {
    let got = c.key ? made.get(c.key) : null;
    if (!got) { got = c.make(); if (c.key) made.set(c.key, got); }
    place(c, got[0], got[1], c.music ? music : other, heard);
    if (c.key && last.get(c.key) === i) made.delete(c.key);
  });
  for (const s of plan.stops) tapeStop(music, s.at, s.length, s.hold);
  duck(music, heard, n);
  const left = both(music.left, other.left), right = both(music.right, other.right);
  const send = (l, r, wet, through) => {
    if (!(wet > 0 && Math.max(DSP.peak(l), DSP.peak(r)) > 0)) return;
    const [a, b] = through(l, r);
    add(a, left, 0, wet * 2); add(b, right, 0, wet * 2);
  };
  send(both(music.roomLeft, other.roomLeft), both(music.roomRight, other.roomRight), plan.roomWet, (l, r) => DSP.room(l, r, plan.roomSize));
  send(both(music.echoLeft, other.echoLeft), both(music.echoRight, other.echoRight), plan.echoWet, (l, r) => DSP.echo(l, r, plan.echoTime, plan.echoFeedback));
  // Beds asked for on their own stay as quiet as they are.
  const onlyBeds = plan.cues.length < 3 && plan.cues.every((c) => c.key === null && c.gain <= 1) && DSP.peak(left) < 0.02;
  if (plan.normalise && !onlyBeds) {
    // Music and speech may be pressed to the target; a few lone effects keep their shape.
    return Master.finish(left, right, { ...plan.master, push: plan.cues.some((c) => c.music || c.recorded) ? 10 : 3 });
  }
  DSP.fall(left, 0.03); DSP.fall(right, 0.03);
  Master.limit(left, right, plan.master.ceiling - 0.1);
  Master.hush(left, right);
  return { left, right };
}

function place(c, take, anchor, bus, heard) {
  const n = bus.left.length, from = rounded(c.at * rate) - anchor, count = take.count;
  if (count === 0 || from >= n || from + count <= 0 || c.gain <= 0) return;
  const stop = c.end === null ? Infinity : Math.trunc(c.end * rate) - from;
  let t = take;
  if (c.lowpass !== null || c.highpass !== null || c.fadeIn > 0 || c.fadeOut > 0 || from < 0 || stop < count) t = take.copy();
  if (c.lowpass !== null) t.each((w) => DSP.filter(w, 'low', c.lowpass));
  if (c.highpass !== null) t.each((w) => DSP.filter(w, 'high', c.highpass));
  if (c.fadeIn > 0) t.each((w) => DSP.rise(w, c.fadeIn));
  if (c.fadeOut > 0) t.each((w) => DSP.fall(w, c.fadeOut));
  // A sound that begins before the film is eased in where it is cut.
  if (from < 0) t.each((w) => { for (let i = 0; i < Math.min(96, count + from); i++) w[i - from] *= i / 96; });
  if (stop < count) {
    const soft = Math.max(1, samples(c.endFade));
    t.each((w) => { for (let i = Math.max(0, stop - soft); i < count; i++) { const x = Math.max(0, (stop - i) / soft); w[i] *= x * x; } });
  }
  let lg = c.gain, rg = c.gain;
  const mono = !t.right.length;
  if (mono) { const a = ((c.pan + 1) * Math.PI) / 4; lg *= Math.cos(a) * Math.SQRT2; rg *= Math.sin(a) * Math.SQRT2; }
  else { lg *= Math.min(1, 1 - c.pan); rg *= Math.min(1, 1 + c.pan); }
  const r = mono ? t.left : t.right;
  add(t.left, bus.left, from, lg); add(r, bus.right, from, rg);
  if (c.room > 0) { add(t.left, bus.roomLeft, from, lg * c.room); add(r, bus.roomRight, from, rg * c.room); }
  if (c.echo > 0) { add(t.left, bus.echoLeft, from, lg * c.echo); add(r, bus.echoRight, from, rg * c.echo); }
  if (c.ducks) heard.push({ from, level: Master.steps(t.left, 480).map((v) => v * c.gain) });
}

/** Turns the music down while something that ducks it is heard, a little before and after. */
function duck(bus, heard, n) {
  if (!heard.length) return;
  const count = Math.trunc(n / 480) + 2, on = new Uint8Array(count), curve = silence(n);
  for (const v of heard) v.level.forEach((level, i) => {
    const at = Math.trunc(v.from / 480) + i;
    if (level > 0.01) on.fill(1, Math.max(0, at - 12), Math.max(0, Math.min(count, at + 30)));
  });
  let g = 1, was = null;
  for (let i = 0; i < count; i++) {
    g += ((on[i] ? 0.3 : 1) - g) * (on[i] ? 0.22 : 0.05);
    const a = was ?? g, step = (g - a) / 480;
    for (let k = 0; k < 480 && i * 480 + k < n; k++) curve[i * 480 + k] = a + k * step;
    was = g;
  }
  for (const w of Object.values(bus)) DSP.times(w, curve);
}

/** The music slows to a stop, as a tape does, and comes back afterwards. */
function tapeStop(bus, at, length, hold) {
  const n = bus.left.length, from = Math.max(0, Math.trunc(at * rate)), slow = samples(length), back = Math.min(n, from + slow + samples(hold));
  if (from >= n || slow < 2) return;
  for (const w of Object.values(bus)) {
    const old = w.slice();
    for (let i = from; i < back; i++) {
      const k = i - from;
      if (k >= slow) { w[i] = 0; continue; }
      const p = from + k - (k * k) / (2 * slow), j = Math.trunc(p), x = p - j;
      w[i] = j + 1 < n ? (old[j] * (1 - x) + old[j + 1] * x) * Math.min(1, ((slow - k) / slow) * 4) : 0;
    }
    for (let i = back; i < Math.min(n, back + 480); i++) w[i] *= (i - back) / 480;
  }
}

export const Synth = { rate, guide, voices, drums, films, others, moods, pitchNames, render, compose, note, pitch, frequency, said, speak, timed, levels };
