import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DSP, Dice, Master, Take } from '../src/scene/master.js';
import { EditError, Things, Wanted } from '../src/scene/parts.js';
import { Synth } from '../src/scene/synth.js';

const things = new Things();
const sound = (kind, more = {}) => ({ kind, ...more });
const flat = { kind: 'master', loudness: false };
const render = (notes, seconds, tempo = 120) => Synth.render(notes, seconds, tempo, things);
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not ${b} within ${by}`);
const less = (a, b, what = '') => assert.ok(a < b, `${what} ${a} is not under ${b}`);
const finite = (a) => a.every(Number.isFinite);
const wave = (n, f) => Float32Array.from({ length: n }, (_, i) => f(i));
const peak = (a, from, to) => DSP.peak(a.subarray(from, to));

/** The strongest pitch near `at`, from a long windowed transform looked at point by point. */
function heard(a, at) {
  const n = Math.min(a.length, 48000);
  const power = (f) => {
    const w = (2 * Math.PI * f) / 48000, hop = (2 * Math.PI) / n, dc = Math.cos(w), ds = Math.sin(w), hc = Math.cos(hop), hs = Math.sin(hop);
    let re = 0, im = 0, c = 1, s = 0, h = 1, k = 0;
    for (let i = 0; i < n; i++) { const v = a[i] * (0.5 - 0.5 * h); re += v * c; im += v * s; [c, s] = [c * dc - s * ds, s * dc + c * ds]; [h, k] = [h * hc - k * hs, k * hc + h * hs]; }
    return re * re + im * im;
  };
  let best = at, step = at * 0.004;
  for (let r = 0; r < 4; r++) {
    const from = best;
    let top = -1;
    for (let i = -4; i <= 4; i++) { const f = from + i * step, v = power(f); if (v > top) { top = v; best = f; } }
    step /= 4;
  }
  return best;
}

test('chance is the 64 bit chance of the Mac', () => {
  const G = 0x9E3779B97F4A7C15n, wrap = (x) => BigInt.asUintN(64, x);
  let state = wrap(7n * G + 0x2545F4914F6CDD1Dn);
  const d = new Dice(7);
  assert.equal(d.state, state);
  for (let i = 0; i < 500; i++) {
    state = wrap(state + G);
    let z = state;
    z = wrap((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n); z = wrap((z ^ (z >> 27n)) * 0x94D049BB133111EBn); z ^= z >> 31n;
    assert.equal(d.bits(), z);
  }
});

test('the meter agrees with a known tone', () => {
  const a = wave(48000 * 5, (i) => 10 ** (-23 / 20) * Math.sin((2 * Math.PI * 997 * i) / 48000));
  near(Master.loudness(a, a), -23, 0.1); near(Master.truePeak(a, a), -23, 0.1);
  // A quarter wave off the samples: the peak between them is still found.
  const b = wave(4800, (i) => Math.sin((i * Math.PI) / 2 + Math.PI / 4));
  near(Master.truePeak(b, b), 0, 0.3);
  near(Master.momentary(a, a).at(-1), -23, 0.1); near(Master.shortTerm(a, a).at(-1), -23, 0.1);
});

test('the other measures find what is wrong', () => {
  const a = wave(48000, (i) => 0.3 * Math.sin((2 * Math.PI * 200 * i) / 48000));
  assert.deepEqual(Master.clicks(a, a), []); assert.equal(Master.clipping(a, a), 0);
  less(Master.seam(a, a), 1.5); near(Master.correlation(a, a), 1, 1e-6);
  near(Master.correlation(a, a.map((v) => -v)), -1, 1e-6);
  a.fill(0, 24060, 30000);
  near(Master.clicks(a, a)[0] ?? 0, 24060 / 48000, 0.001);
  near(Master.silences(a, a, -80, 0.1)[0]?.from ?? 0, 24060 / 48000, 0.001);
  a[10] = 1;
  assert.equal(Master.clipping(a, a), 2);
  assert.ok(Master.offset(a.map((v) => v + 0.1), a).left > 0.09);
  const cut = wave(12050, (i) => 0.5 * Math.sin((2 * Math.PI * 100 * i) / 48000));
  assert.ok(Master.seam(cut, cut) > 3);
  const bands = Master.bands(cut, cut);
  assert.ok(bands.low > bands.high + 40);
  const env = Master.envelope({ left: a, right: a }, [20, 400], 10);
  assert.equal(env.length, 10); assert.equal(Math.max(...env), 1); less(env[5], 0.2); assert.ok(env[4] > 0.8);
});

test('every voice is in tune within three cents', () => {
  let worst = 0, at = '';
  for (const voice of Synth.voices) for (const midi of [45, 69]) {
    const m = voice === 'sub' || voice === 'bass' ? midi - 12 : midi, f = Synth.frequency(m), take = Synth.note(voice, f, 1.1, 0.7, 1);
    const cents = Math.abs(1200 * Math.log2(heard(take.left.subarray(voice === 'pad' || voice === 'choir' ? 12000 : 1000), f) / f));
    if (cents > worst) { worst = cents; at = `${voice} ${m}`; }
  }
  less(worst, 3, at);
  assert.equal(Synth.pitch('C4'), 60); assert.equal(Synth.pitch('Bb2'), 46); assert.equal(Synth.pitch(69), 69);
  assert.throws(() => Synth.pitch('H2'), EditError);
});

test('hits land within a millisecond', () => {
  const kinds = ['kick', 'snare', 'clap', 'hat', 'rim', 'tom', 'crash', 'ride', 'shaker', 'cowbell', '808', 'impact', 'boom', 'hit', 'click', 'tick', 'key', 'pop', 'ding', 'camera', 'drip', 'laser', 'coin', 'zap', 'subdrop', 'strike', 'footsteps', 'heartbeat', 'thunder', 'glitch'];
  for (const k of kinds) {
    const s = render([flat, sound(k, { at: 0.25, reverb: 0, steps: 1 })], 0.8), top = Math.max(DSP.peak(s.left), DSP.peak(s.right));
    less(Math.abs(s.left.findIndex((v, i) => Math.max(Math.abs(v), Math.abs(s.right[i])) > top * 0.1) / 48000 - 0.25), 0.001, k);
  }
  for (const voice of ['piano', 'epiano', 'pluck', 'bell', 'marimba', 'guitar', 'bass']) {
    const s = render([flat, sound('note', { at: 0.25, voice, reverb: 0 })], 0.8), top = DSP.peak(s.left);
    less(Math.abs(s.left.findIndex((v) => Math.abs(v) > top * 0.1) / 48000 - 0.25), voice === 'bass' ? 0.004 : 0.001, voice);
  }
  const beats = render([...Array(8).keys()].map((i) => sound('kick', { at: 0.3 + i * 0.5 })), 4.6), found = Master.onsets(beats.left, beats.right);
  assert.equal(found.length, 8, `${found}`);
  found.forEach((t, i) => near(t, 0.3 + i * 0.5, 0.001));
  const pulse = Master.beats(beats.left, beats.right);
  near(pulse.tempo, 120, 2);
  assert.ok(pulse.times.some((t) => Math.abs(t - 1.8) < 0.03), `${pulse.times}`);
});

test('sweeps peak where they are asked', () => {
  for (const k of ['whoosh', 'swish', 'riser']) {
    const env = Master.envelope(render([flat, sound(k, { at: 2.5, reverb: 0 })], 3.5), [20, 20000], 100);
    near(env.indexOf(Math.max(...env)) / 100, 2.5, 0.08, k);
    const late = render([flat, sound(k, { at: 0.5, anchor: 'start', reverb: 0 })], 3);
    assert.equal(peak(late.left, 0, 23900), 0, k);
  }
});

test('every kind is heard, finite, clean and its own', () => {
  const seen = {};
  for (const k of [...Synth.drums, ...Synth.films]) {
    const s = render([flat, sound(k, { at: 0.4, for: 1.2 })], 2.4), top = Math.max(DSP.peak(s.left), DSP.peak(s.right));
    assert.ok(top > (k === 'roomtone' ? 0.001 : 0.03), k);
    assert.ok(finite(s.left) && finite(s.right), k);
    assert.equal(Master.clipping(s.left, s.right), 0, k);
    less(Math.abs(Master.offset(s.left, s.right).left), 0.002, k);
    if (!['glitch', 'vinyl', 'static', 'fire', 'rain', 'key', 'click'].includes(k)) assert.deepEqual(Master.clicks(s.left, s.right), [], k);
    if (!['whoosh', 'swish', 'riser'].includes(k)) assert.equal(peak(s.left, 0, 9000), 0, `${k} is silent before it`);
    const b = Master.bands(s.left, s.right), mark = [...Master.envelope(s, [20, 20000], 10), ...['low', 'mid', 'high', 'air', 'sub'].map((n) => Math.max(-90, b[n]) / 30)];
    for (const [other, m] of Object.entries(seen)) assert.ok(m.reduce((sum, v, i) => sum + Math.abs(v - mark[i]), 0) > 0.12, `${k} and ${other}`);
    seen[k] = mark;
  }
  for (const voice of Synth.voices) {
    const t = Synth.note(voice, 220, 0.5, 0.8, 0);
    assert.ok(DSP.peak(t.left) > 0.05, voice); assert.ok(finite(t.left), voice);
    less(Math.abs(t.left.at(-1)), 0.001, voice); less(Math.abs(t.left[0]), 0.02, voice);
    assert.deepEqual(Master.clicks(t.left, t.left), [], voice);
  }
});

test('mistakes are named and nothing crashes', () => {
  const fails = (n, word) => assert.throws(() => render([n], 2), (e) => e instanceof EditError && e.message.includes(word), word);
  fails(sound('wosh'), 'whoosh'); fails(sound('note', { voice: 'paino' }), 'piano'); fails(sound('music', { mood: 'epik' }), 'epic');
  fails(sound('strike', { material: 'glas' }), 'glass'); fails(sound('note', { pitch: 'xx' }), 'not a note');
  fails(sound('file', { src: '../../etc/passwd' }), 'no file'); fails(sound('chord', { name: 'Qz' }), 'chord'); fails(sound('speak'), 'text');
  fails(sound('pattern', { kik: 'x...' }), 'kick');
  const wild = { at: NaN, gain: 1e300, for: -5, pan: 'left', pitch: 1e9, decay: 0, size: -3, count: 1e9, speed: 0, steps: -1, rate: 0, lowpass: -1, reverb: 99 };
  for (const k of ['kick', 'note', 'whoosh', 'bubble', 'engine', 'arp', 'strike', 'footsteps']) {
    const s = render([sound(k, k === 'bubble' ? { ...wild, count: 3 } : wild)], 1);
    assert.ok(finite(s.left), k);
    assert.ok(Master.truePeak(s.left, s.right) <= -0.9, k);
  }
  for (const [from, to, long] of [[0, 0.2, 1], [50, 60, 2], [0, 2, 2], [1.9, 0, 2]]) assert.ok(finite(render([sound('music', { mood: 'upbeat', from, to })], long, 400).left));
  assert.equal(render([sound('boom', { at: -0.5 }), sound('kick', { at: 9 })], 1).left.length, 48000);
  assert.equal(DSP.peak(render([], 1).left), 0);
});

test('notes, chords, arps, melodies and patterns play what is written', () => {
  const m = render([flat, sound('melody', { at: 0.5, notes: 'A4:1 -:1 E5:1', voice: 'flute', reverb: 0 })], 2.5);
  near(heard(m.left.subarray(26000, 46000), 440), 440, 1);
  assert.equal(peak(m.left, 66000, 71900), 0);
  near(heard(m.left.subarray(75000, 94000), 659.25), 659.25, 1.5);
  const chord = render([flat, sound('chord', { name: 'Am', voice: 'organ', reverb: 0 })], 1.5);
  for (const f of [440, 523.25, 659.25]) near(heard(chord.left, f), f, f * 0.003);
  const arp = render([flat, sound('arp', { pitches: ['C5', 'G5'], rate: 1, for: 1, reverb: 0 })], 1.5);
  near(heard(arp.left.subarray(25000, 46000), 784), 783.99, 1.5);
  const p = render([flat, sound('pattern', { kick: 'x.......|x.......', hat: '..x.', from: 0.5, reverb: 0 })], 3);
  const kicks = Master.onsets(Master.part(p.left, [20, 120]), Master.part(p.right, [20, 120]));
  near(kicks[0] ?? 0, 0.5, 0.003); assert.equal(kicks.length, 2, `${kicks}`);
  assert.ok(Master.onsets(p.left, p.right).length > 4);
});

test('buses fade, duck, filter and stop the tape', () => {
  // Half a second of tone, as it comes from outside once it is asked for.
  const tone = wave(24000, (i) => (12000 / 32768) * Math.sin((2 * Math.PI * 500 * i) / 48000)), here = new Things({ 'say.wav': { file: 'say.wav', stamp: 1 } });
  const rms = (a, from, to) => { const part = a.subarray(from * 48000, to * 48000); return Math.sqrt(part.reduce((s, v) => s + v * v, 0) / part.length); };
  const bed = sound('note', { voice: 'organ', pitch: 'C4', for: 3, reverb: 0 }), voice = sound('file', { src: 'say.wav', at: 1.2, duck: true, gain: -20 });
  assert.throws(() => Synth.render([flat, voice], 2, 120, here), Wanted, 'waits for what is not there yet');
  for (const w of here.wants.values()) here.had.set(w.key, { value: { left: tone, right: tone } });
  const plain = Synth.render([flat, sound('file', { src: 'say.wav', at: 1.2 })], 2, 120, here);
  near(heard(plain.left.subarray(58000, 80000), 500), 500, 0.5);
  assert.equal(peak(plain.left, 0, 57590), 0); assert.equal(peak(plain.left, 82000), 0);
  const quick = Synth.render([flat, sound('file', { src: 'say.wav', at: 0, speed: 2, from: 0.1 })], 1, 120, here);
  near(heard(quick.left.subarray(500, 9000), 1000), 1000, 3); assert.equal(peak(quick.left, 10000), 0);
  // The voice is made very quiet, so that only what it does to the music is measured. It still ducks.
  const low = Master.part(Synth.render([flat, bed, voice], 3, 120, here).left, [200, 320]);
  less(rms(low, 1.35, 1.65), rms(low, 0.4, 0.8) * 0.5); assert.ok(rms(low, 2.6, 2.9) > rms(low, 0.4, 0.8) * 0.8);
  less(DSP.peak(render([flat, sound('hat', { lowpass: 500 })], 0.3).left), DSP.peak(render([flat, sound('hat')], 0.3).left) * 0.2);
  const faded = render([flat, sound('note', { voice: 'organ', for: 2, fadeIn: 1, fadeOut: 0.5, reverb: 0 })], 2.5).left;
  less(rms(faded, 0.05, 0.15), rms(faded, 1.1, 1.3) * 0.3);
  const stopped = render([flat, bed, sound('tapestop', { at: 1, for: 0.5, gain: -60 })], 3).left;
  near(peak(stopped, 75000, 94000), 0, 0.001); assert.ok(peak(stopped, 100000, 120000) > 0.05);
  const echoed = render([flat, sound('echo', { time: 0.4 }), sound('click', { echo: 1, reverb: 0 })], 1.2);
  assert.ok(peak(echoed.left, 19000, 20000) > 0.01);
  const roomy = render([flat, sound('room', { size: 0.9, wet: 1 }), sound('click', { reverb: 1 })], 2);
  assert.ok(peak(roomy.left, 48000, 60000) > 0.0001);
  less(Master.correlation(roomy.left.subarray(4800), roomy.right.subarray(4800)), 0.6);
  near(DSP.peak(render([flat, sound('kick', { pan: -1, reverb: 0 })], 0.3).right), 0, 0.001);
});

test('every mood is in key and ends where asked', () => {
  for (const mood of Synth.moods) {
    const song = Synth.compose(sound('music', { mood, to: 20 }), 20, 100);
    let tune = 0, onChord = 0, strong = 0;
    for (const note of song.notes) {
      if (note.part === 'drum') continue;
      const c = song.chords.findLast((x) => x.at <= note.at + 0.03);
      if (!c) continue;
      const pc = Math.trunc(note.midi) % 12;
      assert.ok(c.scale.includes(pc), `${mood}: ${note.voice} ${Synth.pitchNames[pc]} at ${note.at} is outside ${c.name}`);
      if (note.part === 'melody') {
        tune++;
        // No held note a half step from a note of the chord.
        if (!c.tones.includes(pc)) assert.ok(!c.tones.some((t) => Math.abs(((pc - t + 18) % 12) - 6) === 1), `${mood}: ${Synth.pitchNames[pc]} over ${c.name}`);
        const inBar = (note.at - c.at) / song.beat;
        if (Math.abs(inBar) < 0.05 || Math.abs(inBar - 2) < 0.05) { strong++; if (c.tones.includes(pc)) onChord++; }
      } else assert.ok(c.tones.includes(pc), `${mood}: ${note.part} ${Synth.pitchNames[pc]} over ${c.name}`);
    }
    assert.equal(onChord, strong, mood); assert.ok(tune > 3, mood);
    assert.equal(song.chords.at(-1).root, song.key.tonic, mood);
    assert.equal(song.silentBy, 20, mood); less(song.hit, 19, mood); assert.ok(song.hit > 16.5, mood);
    near(Math.max(...song.notes.map((n) => n.at)), song.hit, 0.1, mood);
  }
  const through = Synth.compose(sound('music', { mood: 'calm', to: 8, key: 'F# minor' }), 12, 90);
  assert.equal(through.hit, 8); assert.equal(through.silentBy, null); assert.deepEqual(through.key, { tonic: 6, minor: true });
  assert.deepEqual(render([sound('music', { mood: 'lofi' })], 6), render([sound('music', { mood: 'lofi' })], 6), 'same question, same answer');
  less(peak(render([sound('music', { mood: 'upbeat', to: 5.5 })], 6).left, 5.9 * 48000), 0.05);
});

test('a film is mastered to loudness under the ceiling', () => {
  for (const [mood, target] of [['upbeat', -14], ['calm', -14], ['epic', -18]]) {
    const s = render([sound('master', { loudness: target }), sound('music', { mood }), sound('impact', { at: 4 })], 10), stereo = Master.correlation(s.left, s.right);
    near(Master.loudness(s.left, s.right), target, 0.5, mood);
    assert.ok(Master.truePeak(s.left, s.right) <= -1, mood);
    assert.equal(Master.clipping(s.left, s.right), 0, mood);
    assert.ok(stereo > 0.3 && stereo < 0.99, `${mood} ${stereo}`);
    less(Math.abs(Master.offset(s.left, s.right).left), 0.001, mood);
  }
  // A lone small effect keeps its shape instead of being pressed up to the target.
  const lone = render([sound('click', { at: 0.5 })], 1.5);
  less(Master.loudness(lone.left, lone.right), -20);
  const low = render([sound('master', { ceiling: -6 }), sound('kick', { at: 0.5 })], 1.5);
  assert.ok(Master.truePeak(low.left, low.right) <= -6);
});

test('half a minute of full music is made quickly', (t) => {
  const start = performance.now(), s = render([sound('music', { mood: 'epic', energy: 1 }), ...[...Array(10).keys()].map((i) => sound('whoosh', { at: i * 3 }))], 30, 110), took = (performance.now() - start) / 1000;
  t.diagnostic(`30 s of epic with 10 whooshes took ${took.toFixed(2)} s`);
  less(took, 10);
  assert.equal(s.left.length, 1440000);
});

test('spoken words keep the times of the voice', () => {
  const text = 'Hello there. Goodbye, my dear friend.', at = [[0.1, 0.4], [0.45, 0.8], [1.3, 1.8], [1.82, 1.95], [2, 2.3], [2.33, 2.8]];
  const samples = wave(48000 * 3, (i) => (at.some(([a, b]) => i / 48000 >= a && i / 48000 < b) ? 0.3 * Math.sin(i / 20) : 0));
  const list = text.split(' ').map((w, i) => ({ w, at: at[i][0], end: at[i][1] })), voiced = { speech: () => ({ samples, words: list }) };
  const { take, words } = Synth.said({ text }, voiced);
  assert.deepEqual(words.map((w) => w.w), ['Hello', 'there.', 'Goodbye,', 'my', 'dear', 'friend.']);
  words.forEach((w, i) => { assert.ok(w.at < w.end); if (i) assert.ok(words[i - 1].end <= w.at + 1e-6); });
  assert.ok(words[2].at - words[1].end > 0.1, 'a rest between the sentences');
  const loud = Synth.levels(take);
  for (const w of words) assert.ok(Math.max(...loud.slice(Math.trunc(w.at * 60), Math.trunc(w.end * 60) + 1)) > 0.1, `${w.w} is heard in its own time`);
  // Without marks from the voice the rest still falls between the sentences.
  const guessed = Synth.timed(text, new Take(samples), []);
  assert.equal(guessed.length, 6); near(guessed[5].end, words[5].end, 0.05);
  assert.ok(DSP.peak(Synth.render([flat, { kind: 'speak', text, at: 0.5 }], 4, 120, voiced).left) > 0.02);
});
