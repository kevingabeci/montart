// An animation being made, in the same places as the editor: picture, side panel, controls.
import { Chip, IconButton, Picker, Progress, Slider, Toggle, clockText, drag, h, icon, onCleanup, reduceMotion, scope, svg, watch } from './dom.js';
import { letters, prefix } from '../core/text.js';
import { Wordmark } from './accountsView.js';
import { BrandView } from './brand.js';
import { Examples } from '../scene/examples.js';
import { HelperPanel } from './helperPanel.js';
import { ShapeEditor, ShapeKeys } from './shapeEditor.js';
import { StoryRender } from './storyRender.js';
import { rebuilt, SideTabs, Writing } from './storyView.js';

const nameOf = path => path.split(/[\\/]/).at(-1);
/** `main_colour` as "Main Colour". */
export const titled = name => name.replaceAll('_', ' ').toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());

/** `side` is 'helper', 'change' or 'script'. The script is only shown to those who ask for it. */
export function StudioView(model, _studio, _agent, side = 'helper') {
  const { studio, agent } = model;
  let wide = false, shown = null;
  const root = h('div', { class: 'studio' }), panel = h('div', { class: 'studio-panel panel' });
  const has = () => !!studio.draft?.script;
  const pick = v => { side = v; if (side !== 'change') studio.shaping !== null && studio.set({ shaping: null }); lay(true); told.dispatchEvent(new CustomEvent('change', { detail: ['side'] })); };
  const told = new EventTarget();
  if (side === 'helper' && has() && !agent.lines.length) side = 'change';

  root.append(rebuilt([[studio, ['draft', 'progress', 'facts', 'trouble', 'next']], [model, ['project']], [agent, ['busy']]], () => {
    const d = studio.draft;
    return [!!d, d?.id, has(), d?.home, d?.media, d?.past.length > 0, studio.next.length > 0, studio.progress !== null, studio.doing, cannot(model), !model.project];
  }, () => bar(model, pick), { class: 'studio-bar' }));

  const stage = rebuilt([[studio, ['draft']]], () => [studio.draft?.id, has()], () => !studio.draft ? [] : has() ? picture(model, () => side, pick, told) : StudioStart(model, pick), { class: 'studio-stage' });
  const controls = StudioControls(studio);
  root.append(h('div', { class: 'studio-body' }, h('div', { class: 'studio-left' }, stage, controls), panel));

  function lay(force = false) {
    const on = has() || agent.busy || agent.lines.length > 0, now = has() ? side : 'helper', key = `${studio.draft?.id} ${has()} ${now}`;
    controls.hidden = !has();
    if (on && panel.hidden && root.isConnected && !reduceMotion()) panel.animate([{ opacity: 0, transform: 'translateX(40px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,.9,.3,1)' });
    panel.hidden = !on;
    panel.classList.toggle('wide', side === 'script' && wide);
    if (!on) { shown?.dispose(); shown = null; panel.replaceChildren(); return; }
    if (shown?.key === key && !force) return;
    shown?.dispose();
    const s = scope(() => now === 'helper' ? HelperPanel(model, model.accounts, agent, model.style) : now === 'change' ? change(model, pick) : scriptPage(model, pick, () => { wide = !wide; panel.classList.toggle('wide', wide); return wide; }, wide));
    shown = { key, dispose: s.dispose };
    panel.classList.toggle('bare', !has());
    panel.replaceChildren(...[side !== 'script' && has() && SideTabs([['helper', 'Montazhier'], ['change', 'Change']], side, pick), s.el].filter(Boolean));
  }
  onCleanup(() => { shown?.dispose(); studio.stop(); if (studio.shaping !== null) studio.set({ shaping: null }); });
  watch(studio, ['draft'], () => lay());
  watch(agent, ['busy', 'lines'], () => lay());
  return root;
}
const cannot = model => !model.studio.facts || model.studio.trouble !== null || model.agent.busy;

function bar(model, pick) {
  const { studio, agent } = model, d = studio.draft;
  if (!d) return [];
  const has = !!d.script, row = h('div', { class: 'story-bar-row' }, Wordmark(model), Chip(!model.project ? 'Close' : 'Back to the Film', () => model.leaveStudio(), { disabled: studio.busy, class: 'story-close' }));
  if (has) row.append(IconButton('arrow.uturn.backward', 'Undo', () => studio.undo(-1), { disabled: !d.past.length }), IconButton('arrow.uturn.forward', 'Redo', () => studio.undo(1), { disabled: !studio.next.length }));
  row.append(h('div', { class: 'spring' }));
  if (studio.progress !== null) {
    const line = Progress(studio.progress), text = h('span', { class: 'dim numbers' });
    line.classList.add('story-progress');
    watch(studio, ['progress'], () => { if (studio.progress === null) return; line.show(studio.progress); text.textContent = `${studio.doing}, ${Math.trunc(studio.progress * 100)} percent`; });
    row.append(line, text, Chip('Stop', () => studio.cancel(), { on: true }));
  } else if (has) {
    const make = place => model.attemptStudio(async () => { if (await studio.make(place)) model.leaveStudio(); }), off = cannot(model);
    row.append(Chip('Add Files', () => choose(model, pick)));
    if (!d.home) row.append(Chip(!model.project ? 'Make the Film' : 'Make a New Version', () => model.attemptStudio(() => studio.make()), { solid: true, disabled: off }));
    else row.append(Chip('Lay Over the Film', () => make('over'), { on: true, disabled: off }), Chip(!d.media ? 'Put Into the Film' : 'Make It Again', () => make(!d.media ? 'insert' : 'bin'), { solid: true, disabled: off }));
  }
  if (!has) return row;
  const name = h('input', { type: 'text', class: 'studio-name', placeholder: 'Name', label: 'Name', value: d.name, 'data-keep': 'name', onInput: () => { if (letters(name.value) > 80) name.value = prefix(name.value, 80); studio.change(n => { n.name = name.value; }); },
    onKeydown: e => { if (e.key === 'Enter') name.blur(); } });
  watch(studio, ['draft'], () => { if (studio.draft && studio.draft.name !== name.value) name.value = studio.draft.name; });
  return [row, name];
}
async function choose(model, pick) {
  const paths = await window.montart.invoke('dialog.open', { title: 'Choose pictures, videos, sounds or 3D models to use in it.', extensions: ['*'], multiple: true });
  if (paths?.length) { model.studio.add(paths); pick('change'); }
}

function picture(model, side, pick, told) {
  const { studio, agent } = model;
  const canvas = h('canvas', { class: 'studio-picture', role: 'img', onClick: () => { if (studio.shaping === null) studio.toggle(); } });
  const frame = h('div', { class: 'studio-frame', hidden: true }, canvas), waiting = h('div', { class: 'studio-waiting' }, Progress());
  const draw = () => {
    const i = studio.picture;
    frame.hidden = !i; waiting.hidden = !!i || studio.trouble !== null;
    frame.classList.toggle('faint', studio.trouble !== null);
    frame.classList.toggle('clear', studio.draft?.clear === true);
    canvas.setAttribute('aria-label', `The film at ${clockText(studio.time)}`);
    if (!i) return;
    if (canvas.width !== i.width || canvas.height !== i.height) { canvas.width = i.width; canvas.height = i.height; frame.style.setProperty('--ratio', i.width / i.height); }
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, i.width, i.height); c.drawImage(i, 0, 0);
  };
  watch(studio, ['picture', 'trouble', 'draft'], draw);
  const outline = rebuilt([[studio, ['shaping', 'facts', 'draft', 'picture']]], () => [studio.shaping, !!studio.picture, !!studio.facts?.params?.[studio.shaping]], () => {
    const s = studio.shaping;
    if (!s || !studio.picture || !studio.facts?.params?.[s]) return [];
    return ShapeEditor(studio, s, () => new ShapeKeys(studio.draft?.given[s] ?? studio.facts?.params?.[s]?.value ?? null));
  }, { class: 'studio-outline' });
  frame.append(outline);
  const trouble = rebuilt([[studio, ['trouble', 'draft']], [agent, ['busy']], [model.accounts, '*'], [told, ['side']]], () => [studio.trouble, studio.draft?.past.length > 0, agent.busy, model.accounts.needed, side()], () => {
    const t = studio.trouble;
    if (t === null) return [];
    return h('div', { class: 'studio-trouble panel', role: 'alert' }, h('strong', {}, 'The Script Has a Mistake'), h('p', { class: 'dim studio-words' }, t), h('div', { class: 'studio-row' },
      !model.accounts.needed && Chip('Let Montazhier Fix It', () => { pick('helper'); agent.ask(`The scene does not run: ${t}. Please fix it.`); }, { solid: true, disabled: agent.busy }),
      studio.draft?.past.length > 0 && Chip('Undo', () => studio.undo(-1), { on: true }), side() !== 'script' && Chip('Open the Script', () => pick('script'), { on: true })));
  }, { class: 'studio-over' });
  return [frame, waiting, trouble];
}

/** Everything that can be changed without asking or writing. */
function change(model, pick) {
  const { studio, agent } = model, page = h('div', { class: 'story-page' });
  const params = () => Object.entries(studio.facts?.params ?? {});
  page.append(
    rebuilt([[studio, ['facts', 'shaping']]], () => [params().map(([k, p]) => [k, p.kind, p.low, p.high, p.list, p.value]), studio.shaping], () => {
      const all = params();
      if (!all.length) return h('p', { class: 'dim' }, 'Nothing to slide here yet. Ask Montazhier to make the colours, words or speeds changeable.');
      return all.map(([k, p]) => p.kind === 'shape' ? outlineRow(model, k) : SettingRow(k, p, () => studio.draft?.given[k], v => studio.set(k, v), studio));
    }, { class: 'studio-settings' }),
    rebuilt([[studio, ['draft', 'facts']]], () => [params().length > 0, Object.keys(studio.draft?.given ?? {}).length > 0], () => params().length && Object.keys(studio.draft?.given ?? {}).length
      ? Chip('Back to How It Was', () => { for (const [k] of params()) studio.set(k, null); }, { on: true }) : []),
    rebuilt([[studio, ['draft']]], () => [studio.draft?.home, studio.draft?.clear], () => {
      const d = studio.draft;
      return d && (d.home || d.clear) ? [h('hr'), Toggle('See-Through Background', d.clear, v => studio.change(n => { n.clear = v; }), { help: "For titles and objects that lie over a film. The script's background must be see-through too, such as #00000000." })] : [];
    }),
    rebuilt([[studio, ['draft']]], () => studio.draft?.files, () => {
      const f = studio.draft?.files ?? {}, keys = Object.keys(f).sort();
      return keys.length ? [h('hr'), h('strong', {}, 'Files'), keys.map(k => h('div', { class: 'studio-file' }, h('code', {}, k), h('span', { class: 'dim', help: nameOf(f[k]) }, nameOf(f[k])),
        IconButton('xmark', 'Remove', () => studio.change(n => { delete n.files[k]; }))))] : [];
    }), h('hr'),
    rebuilt([[studio, ['findings', 'progress', 'facts', 'trouble']], [agent, ['busy']], [model.accounts, '*']], () => [studio.findings, studio.busy, cannot(model), model.accounts.needed], () => problems(model, pick), { class: 'studio-problems' }), h('hr'),
    rebuilt([[studio, ['facts']]], () => !studio.facts, () => h('div', { class: 'studio-row' }, Chip('Save This Picture', () => savePicture(model), { on: true, disabled: !studio.facts }),
      Chip('Open the Script', () => pick('script'), { on: true, help: 'The words this video is made from' }))));
  return page;
}
function outlineRow(model, name) {
  const { studio } = model, on = studio.shaping === name;
  const keys = () => new ShapeKeys(studio.draft?.given[name] ?? studio.facts?.params?.[name]?.value ?? null).keys;
  return h('div', { class: 'studio-setting' }, h('div', { class: 'studio-line' }, h('span', {}, titled(name)), Chip(on ? 'Done' : 'Draw on the Picture', () => { studio.stop(); studio.set({ shaping: on ? null : name }); }, { on: !on, solid: on })),
    on && h('p', { class: 'dim' }, 'Drag a point, or the whole outline from its inside. Click elsewhere for a new point, right-click one to remove it. Move to another time and drag again, and it follows.'),
    on && rebuilt([[studio, ['draft', 'time', 'facts']]], () => keys().map(k => [k.t, Math.abs(k.t - studio.time) < 0.5 / studio.fps]), () => {
      const all = keys();
      return all.length > 1 ? all.map(k => Chip(clockText(k.t), () => studio.seek(k.t), { on: Math.abs(k.t - studio.time) < 0.5 / studio.fps, height: 24 })) : [];
    }, { class: 'studio-row' }));
}
function problems(model, pick) {
  const { studio, agent } = model, f = studio.findings;
  const out = [Chip('Look for Problems', () => model.attemptStudio(() => studio.check()), { on: true, disabled: studio.busy || cannot(model), help: 'Cut-off, crossing and unreadable words, harmful flashing, jumps, and sound that misses its picture' })];
  if (f === null) return out;
  if (!f.length) out.push(h('p', { class: 'studio-good' }, icon('checkmark', 13), 'No problems found.'));
  for (const x of f) out.push(h('button', { type: 'button', class: ['studio-finding', x.serious && 'serious'], onClick: () => studio.seek(x.frame / studio.fps) }, h('strong', {}, clockText(x.frame / studio.fps)), h('span', {}, x.text)));
  if (f.length && !model.accounts.needed) out.push(Chip('Let Montazhier Fix These', () => { pick('helper'); agent.ask('Check the scene and fix what the checks find, then look at it again.'); }, { on: true, disabled: agent.busy }));
  return out;
}
async function savePicture(model) {
  const { studio } = model, name = `${studio.draft?.name || 'Picture'}`.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-');
  model.attemptStudio(async () => {
    const to = await window.montart.invoke('dialog.save', { name: `${name}.png`, extensions: ['png'] });
    if (to) await studio.savePicture(to.path ?? to);
  });
}
function scriptPage(model, pick, widen, wide) {
  const { studio } = model;
  const wider = Chip(wide ? 'Narrower' : 'Wider', () => { wider.textContent = widen() ? 'Narrower' : 'Wider'; }, { focusable: false });
  return h('div', { class: 'studio-script' }, h('div', { class: 'studio-script-bar' }, h('strong', {}, 'Script'), h('div', { class: 'spring' }), wider, Chip('Done', () => pick('change'), { on: true, focusable: false })),
    ScriptEditor(studio, s => studio.write(s, true)));
}

/** One thing the script lets be changed. `now` gives its value, `set` takes a new one. */
export function SettingRow(name, about, now, set, watched = null) {
  const title = titled(name), value = () => now() ?? about.value ?? null, text = () => typeof value() === 'string' ? value() : '', follow = fn => { if (watched) watch(watched, ['draft'], fn); };
  switch (about.kind) {
    case 'number': {
      const number = v => typeof v === 'number' && Number.isFinite(v) ? v : null, v = number(value()) ?? 0;
      const low = number(about.low) ?? Math.min(0, v * 2), high = number(about.high) ?? Math.max(1, v * 2), shown = h('span', { class: 'dim numbers' });
      const show = () => { const n = number(value()) ?? 0; shown.textContent = n.toLocaleString('en-US', { maximumFractionDigits: 2 }); slide?.show(Math.min(high, Math.max(low, n))); };
      const slide = high > low ? Slider({ min: low, max: high, value: Math.min(high, Math.max(low, v)), label: title, onInput: x => { set(Math.round(x * 1000) / 1000); if (!watched) show(); } }) : null;
      show(); follow(show);
      return h('div', { class: 'studio-setting' }, h('div', { class: 'studio-line' }, h('span', {}, title), shown), slide);
    }
    case 'color': {
      const hex = () => /^#[0-9a-f]{6}/i.test(text()) ? text().slice(0, 7) : '#ffffff';
      const well = h('input', { type: 'color', value: hex(), label: title, onInput: () => set(well.value) });
      follow(() => { if (well.value !== hex().toLowerCase()) well.value = hex(); });
      return h('label', { class: 'studio-line' }, h('span', {}, title), well);
    }
    case 'choice': {
      const p = Picker(title, (Array.isArray(about.list) ? about.list : []).filter(x => typeof x === 'string').map(x => [x, x]), text(), set);
      follow(() => { (p.querySelector?.('select') ?? p).show?.(text()); });
      return p;
    }
    default: {
      const field = Writing({ class: 'field small', placeholder: title, label: title, rows: 1, most: 4, value: text(), keep: `set ${name}`, onInput: set });
      follow(() => { if (field.value !== text()) field.value = text(); });
      return h('div', { class: 'studio-setting' }, h('span', {}, title), field);
    }
  }
}

export function StudioControls(studio) {
  const play = h('button', { type: 'button', class: 'story-play small', tabIndex: -1, onClick: () => studio.toggle() }), time = h('span', { class: 'studio-time dim numbers' }), doing = h('span', { class: 'dim' });
  const done = h('i', { class: 'studio-done' }), knob = h('i', { class: 'studio-knob' }), marks = h('div', { class: 'studio-marks' });
  const line = h('div', { class: 'studio-seek', role: 'slider', label: 'Place in the film', 'aria-valuemin': 0 }, h('i', { class: 'studio-rail' }), done, marks, knob);
  drag(line, { move: p => { if (studio.playing) studio.stop(); if (studio.seconds > 0) studio.seek(p.x / p.width * studio.seconds); } });
  const step = by => { studio.stop(); studio.seek(studio.time + by / studio.fps); };
  const root = h('div', { class: 'studio-controls' }, play, time, line, doing, IconButton('chevron.left', 'One frame back (Left)', () => step(-1)), IconButton('chevron.right', 'One frame on (Right)', () => step(1)));
  watch(studio, ['playing'], () => { play.replaceChildren(icon(studio.playing ? 'pause.fill' : 'play.fill', 19)); play.title = studio.playing ? 'Pause (Space)' : 'Play (Space)'; play.setAttribute('aria-label', studio.playing ? 'Pause' : 'Play'); });
  watch(studio, ['time', 'facts'], () => {
    const k = studio.seconds > 0 ? Math.min(1, studio.time / studio.seconds) * 100 : 0;
    time.textContent = `${clockText(studio.time)} of ${clockText(studio.seconds)}`;
    done.style.width = `${k}%`; knob.style.left = `${k}%`;
    line.setAttribute('aria-valuemax', studio.seconds); line.setAttribute('aria-valuenow', studio.time); line.setAttribute('aria-valuetext', clockText(studio.time));
  });
  watch(studio, ['facts'], () => {
    const f = studio.facts, at = t => ({ left: `${studio.seconds > 0 ? t / studio.seconds * 100 : 0}%` });
    root.inert = !f; root.classList.toggle('off', !f);
    marks.replaceChildren(...(f?.cuts ?? []).map(c => h('i', { class: 'studio-cut', style: at(c) })), ...(f?.markers ?? []).map(m => h('i', { class: 'studio-mark', style: at(m.at ?? 0), help: m.label ?? '' })));
  });
  watch(studio, ['doing', 'progress'], () => { doing.textContent = studio.progress === null ? studio.doing : ''; });
  return root;
}

export const BLANK = `film({ size: [1920, 1080], fps: 30, length: 5, tempo: 120, background: '#0b0b0d' });

const accent = color('accent', '#ff6a5c');

draw(t => {
  text('Your Film', { size: 220, reveal: { how: 'rise', k: ramp(t, 0.2, 1.2, 0, 1, 'linear') } });
  rect({ y: 700, w: ramp(t, 0.7, 1.5, 0, 520), h: 10, round: 5, fill: accent });
});
`;

/** The first page: say what it should be, or start from one of the films that come with Montart. */
export function StudioStart(model, opened) {
  const { studio, agent, accounts } = model;
  let tall = false;
  const field = rebuilt([[model, ['project']], [agent, ['busy']], [accounts, '*']], () => [agent.busy, accounts.needed, !model.project], () => {
    const alone = !studio.draft?.home, out = [BrandView({ size: 84, mascot: true, busy: agent.busy }), h('h1', { class: 'story-question' }, agent.busy ? 'Montazhier Is Making It' : alone ? 'What Should the Video Be?' : 'What Should Go in the Film?')];
    if (agent.busy) return out;
    const send = () => {
      if (StoryRender.blank(model.idea) || accounts.needed) return;
      opened('helper');
      agent.ask(alone ? `Make a new ${tall ? 'tall' : 'wide'} animated video: ${model.idea}` : model.idea);
      if (agent.busy) model.set({ idea: '' });
    };
    if (alone) out.push(KindPicker(model, true));
    const idea = Writing({ class: 'idea', keep: 'idea', placeholder: alone ? 'A 10 second launch film for my app, with a gold 3D logo that drops and shatters the title' : 'A lower third with my name that slides in on the beat',
      rows: 2, most: 5, value: model.idea, onInput: v => model.set({ idea: v }), enter: send });
    const go = accounts.needed ? Chip('Connect Montazhier', () => model.set({ showAccounts: true }), { solid: true }) : Chip('Make It', send, { solid: true });
    watch(model, ['idea'], () => { if (idea.value !== model.idea) idea.value = model.idea; if (!accounts.needed) go.disabled = StoryRender.blank(model.idea); });
    const shapes = [['Wide', false], ['Tall', true]].map(([n, v]) => { const c = Chip(n, () => { tall = v; for (const [i, x] of shapes.entries()) x.classList.toggle('on', (i === 1) === tall); }, { on: tall === v }); return c; });
    out.push(idea, h('div', { class: 'story-choices' }, alone && shapes, go));
    if (Examples.all.length) out.push(h('strong', { class: 'studio-or' }, 'Or Start From One of These'), h('p', { class: 'dim studio-pick' }, 'Pick one, then change its words and colours. No sign-in needed.'),
      h('div', { class: 'studio-examples' }, Examples.all.map(e => ExampleTile(studio, e, () => opened('change')))), Chip('Write a Script Yourself', () => { studio.write(BLANK); opened('script'); }, { class: 'studio-yourself' }));
    requestAnimationFrame(() => { if (idea.isConnected && (document.activeElement === document.body || !document.activeElement)) idea.focus(); });
    return out;
  }, { class: 'story-start' });
  return h('div', { class: 'studio-start' }, field);
}
function ExampleTile(studio, { name, title, about, script }, picked) {
  const box = h('div', { class: 'studio-poster' });
  let live = true;
  onCleanup(() => { live = false; });
  studio.poster(name, script, () => live).then(i => {
    if (!live || !i) return;
    const c = h('canvas', {});
    c.width = i.width; c.height = i.height; c.getContext('2d').drawImage(i, 0, 0);
    box.append(c);
  });
  return h('button', { type: 'button', class: 'studio-example', onClick: () => { studio.change(d => { d.name = title; }); studio.write(script); picked(); } }, box, h('strong', {}, title), h('span', { class: 'dim' }, about));
}

/** The two ways to a new video, on one page. What was typed stays when the way changes. */
export function KindPicker(model, drawn) {
  const sparkles = svg('svg', { viewBox: '0 0 20 20', width: 21, height: 21, class: 'icon', 'aria-hidden': 'true', fill: 'currentColor' },
    svg('path', { d: 'M8 4.500l1.500 4 4 1.500-4 1.500L8 15.500l-1.500-4-4-1.500 4-1.500zM15 2l.8 2.200L18 5l-2.200.8L15 8l-.8-2.200L12 5l2.200-.8zM15.500 12.500l.7 1.800 1.800.7-1.800.7-.7 1.800-.7-1.800-1.800-.7 1.800-.7z' }));
  const kind = (title, about, picture, on, go) => h('button', { type: 'button', class: ['kind', on && 'on'], 'aria-pressed': on, tabIndex: -1, onClick: () => { if (!on) go(); } }, h('span', { class: 'kind-icon' }, picture),
    h('span', { class: 'kind-words' }, h('strong', {}, title), h('span', { class: 'dim' }, about)));
  return h('div', { class: 'kinds' }, kind('Animation', 'Moving words, 3D and music', sparkles, drawn, () => model.newScript()),
    kind('Cards With a Voice', 'A voice explains it, card by card', icon('waveform', 17), !drawn, () => model.newStory()));
}

const KINDS = [['comment', String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`], ['string', String.raw`'[^'\n]*'|"[^"\n]*"|` + '`[^`]*`'], ['word', String.raw`\b(?:const|let|var|function|return|if|else|for|of|in|while|new|true|false|null)\b`],
  ['call', String.raw`\b[a-zA-Z_][a-zA-Z0-9_]*(?=\()`], ['number', String.raw`\b[0-9]+\.?[0-9]*\b`]];
const PARTS = new RegExp(KINDS.map(([n, r]) => `(?<${n}>${r})`).join('|'), 'g');
/** The script cut into pieces, each with its kind or null. Together they are the script again. */
export function coloured(s) {
  const out = [];
  let at = 0;
  for (const m of s.matchAll(PARTS)) {
    if (m.index > at) out.push([null, s.slice(at, m.index)]);
    out.push([KINDS.find(([n]) => m.groups[n] !== undefined)[0], m[0]]);
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push([null, s.slice(at)]);
  return out;
}
/** Plain text with fixed letters, coloured behind the field that is typed in. */
export function ScriptEditor(studio, changed) {
  const back = h('pre', { class: 'script-colours', 'aria-hidden': 'true' }), field = h('textarea', { class: 'script-field', label: 'Script', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', wrap: 'soft', value: studio.draft?.script ?? '' });
  const colour = () => {
    const s = field.value;
    back.replaceChildren(...(s.length > 200_000 ? [s] : coloured(s).map(([k, t]) => k ? h('span', { class: `script-${k}` }, t) : t)), '\n');
    back.scrollTop = field.scrollTop;
  };
  let typing = false;
  field.addEventListener('input', () => { typing = true; colour(); changed(field.value); typing = false; });
  field.addEventListener('scroll', () => { back.scrollTop = field.scrollTop; back.scrollLeft = field.scrollLeft; });
  watch(studio, ['draft'], () => {
    const s = studio.draft?.script ?? '';
    if (typing || field.value === s) return;
    const at = Math.min(field.selectionStart, s.length);
    field.value = s; field.setSelectionRange(at, at); colour();
  });
  colour();
  return h('div', { class: 'script' }, back, field);
}
