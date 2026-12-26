// New Video: an idea becomes cards, the person changes and approves them, Montart makes the film.
import { EditError } from '../core/edl.js';
import { Story } from '../core/story.js';
import { letters, prefix, trimAll } from '../core/text.js';
import { Chip, IconButton, Picker, Progress, Toggle, clockText, drag, h, icon, onCleanup, reduceMotion, scope, watch } from './dom.js';
import { Wordmark } from './accountsView.js';
import { BrandView } from './brand.js';
import { HelperPanel } from './helperPanel.js';
import { extendModel } from './model.js';
import { StoryClock } from './storyClock.js';
import { StoryRender } from './storyRender.js';
import { KindPicker } from './studioView.js';
import { stopped, words } from './studio.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const answer = s => ({ parts: [{ type: 'text', text: s }], failed: false });
const string = v => typeof v === 'string' ? v : null;
const bool = v => typeof v === 'boolean' ? v : null;
const nameOf = path => path.split(/[\\/]/).at(-1);
export const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'avif'];

/** A story and its pictures, kept in Montart's own folder under the same id as the film made from it. */
export class StoryDraft {
  /** An id, a story and its pictures, or all three in one object, as main keeps them. */
  constructor(id = crypto.randomUUID().toUpperCase(), story = new Story(), pictures = []) {
    if (typeof id === 'object') ({ id, story, pictures = [] } = id);
    this.id = id; this.story = story instanceof Story ? story : new Story(story);
    this.pictures = (Array.isArray(pictures) ? pictures : []).slice(0, 100).filter(p => typeof p?.name === 'string' && typeof p.path === 'string').map(p => ({ name: p.name, path: p.path }));
  }
  /** What was kept on disk, or null when it is not a story. */
  static read(j) { if (typeof j?.id !== 'string' || !j.story) return null; try { return new StoryDraft(j); } catch { return null; } }
  get json() { return { id: this.id, schema: 1, story: this.story.json, pictures: this.pictures.map(p => ({ name: p.name, path: p.path })) }; }
}

/** A story's picture, upright and no larger than a film needs, from the bytes main gives. */
export async function pictureOf(bytes) {
  if (!bytes) return null;
  if (typeof bytes.width === 'number') return bytes;
  const whole = await createImageBitmap(new Blob([bytes])), k = 2160 / Math.max(whole.width, whole.height);
  if (k >= 1) return whole;
  const small = await createImageBitmap(whole, { resizeWidth: Math.max(1, Math.round(whole.width * k)), resizeHeight: Math.max(1, Math.round(whole.height * k)), resizeQuality: 'high' });
  whole.close();
  return small;
}

/** An element built again only when what `key` gives has changed. `sources` are [thing, its fields] to listen to. */
export function rebuilt(sources, key, build, props = { class: 'region' }) {
  const box = h('div', props);
  let now = null, last;
  const again = () => {
    const k = JSON.stringify(key());
    if (now && k === last) return;
    last = k;
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset?.keep : null;
    now?.dispose();
    now = scope(build);
    box.replaceChildren(...[now.el].flat(Infinity).filter(x => x !== null && x !== undefined && x !== false));
    if (focused) box.querySelector(`[data-keep="${focused}"]`)?.focus();
  };
  let ready = false;
  for (const [thing, fields] of sources) if (thing) watch(thing, fields, () => { if (ready) again(); });
  ready = true;
  again();
  onCleanup(() => now?.dispose());
  return box;
}
/** Text of several lines that grows with what is in it. Enter does `enter`, with Shift it makes a new line. */
export function Writing(o) {
  const el = h('textarea', { class: ['writing', o.class], rows: o.rows ?? 2, placeholder: o.placeholder, label: o.label ?? o.placeholder, value: o.value ?? '', spellcheck: o.spellcheck ?? true, 'data-keep': o.keep,
    style: { '--least': o.rows ?? 2, '--most': o.most ?? 6 },
    onInput: () => o.onInput(el.value, el),
    onKeydown: e => { if (e.key === 'Enter' && !e.isComposing && (o.plain || !e.shiftKey)) { e.preventDefault(); if (o.enter) o.enter(); else el.blur(); } } });
  return el;
}

// MARK: the model's side

/** What the Model has for story cards. */
export const modelExtension = {
  newStory(tall = false) {
    const d = new StoryDraft();
    d.story.tall = tall;
    this.openStory(d);
  },
  openStory(d) {
    this.pause();
    this.resetStory();
    if (this.project?.ref.id !== d.id) this.closeProject();
    this.set({ draftStory: d });
    this.loadPictures(d);
    this.agent.open(d.id);
    this.set({ showStudio: false, showStory: true });
  },
  resetStory() { this.storyClock.stop(); this.storyClock.time = 0; this.storyEdit = ''; this.set({ storyCard: null, storyPast: [], storyNext: [] }); },
  leaveStory() { this.set({ showStory: false }); if (!this.project) { this.set({ draftStory: null }); this.agent.open(null); } },

  /** `typing` names a text field: its letters are one step for undo, not one each. `body` changes the copy it is given. */
  changeStory(body, typing = '') {
    const d = this.draftStory;
    if (!d) throw new EditError('there is no story open');
    if (this.storyProgress !== null) throw new EditError('the film is being made; wait for it');
    const story = d.story.copy();
    body(story);
    if (same(story.json, d.story.json)) return;
    if (!typing || typing !== this.storyEdit) this.set({ storyPast: [...this.storyPast, d.story].slice(-100) });
    this.storyEdit = typing;
    this.set({ storyNext: [], draftStory: new StoryDraft(d.id, story, d.pictures) });
    this.keepStory();
  },
  keepStory() {
    const d = this.draftStory;
    this.storySaved = this.library.saveStory(d).catch(e => this.say(words(e)));
    return this.storySaved;
  },
  undoStory(by) {
    const d = this.draftStory, from = by < 0 ? this.storyPast : this.storyNext;
    if (!d || this.storyProgress !== null || this.agent.busy || !from.length) return;
    const s = from.at(-1);
    if (by < 0) this.set({ storyPast: from.slice(0, -1), storyNext: [...this.storyNext, d.story] });
    else this.set({ storyNext: from.slice(0, -1), storyPast: [...this.storyPast, d.story] });
    this.storyEdit = '';
    this.set({ draftStory: new StoryDraft(d.id, s, d.pictures) });
    this.keepStory();
  },
  removeCard(id) {
    const i = this.draftStory?.story.cards.findIndex(c => c.id === id) ?? -1;
    if (i < 0 || this.draftStory.story.cards.length < 2) return;
    this.attemptStory(s => { s.cards.splice(i, 1); });
    const c = this.draftStory.story.cards;
    this.showCard(c[Math.min(i, c.length - 1)].id);
  },
  /** Resolves when all of them are there; one that cannot be read is left out. */
  async loadPictures(d) {
    this.set({ storyPictures: {} });
    const found = await Promise.all(d.pictures.map(async p => [p.name, await pictureOf(await this.library.picture(d.id, p)).catch(() => null)]));
    if (this.draftStory?.id === d.id && same(this.draftStory.pictures, d.pictures)) this.set({ storyPictures: Object.fromEntries(found.filter(f => f[1])) });
  },
  async addPictures(paths) {
    const d = this.draftStory;
    if (!d) return;
    const pictures = [...d.pictures];
    for (const path of paths) if (pictures.length < 100 && !pictures.some(p => p.path === path)) {
      pictures.push({ name: `p${Math.max(0, ...pictures.map(p => Number.parseInt(p.name.slice(1), 10) || 0)) + 1}`, path });
    }
    const now = new StoryDraft(d.id, d.story, pictures);
    this.set({ draftStory: now });
    await this.keepStory();
    await this.loadPictures(now);
  },

  /** Draws and speaks the cards, then opens the film. Made again, it becomes the next version of the same film.
   *  Stop reaches it here, whoever started it: `filmTask.abort()`. */
  async makeFilm(forAgent = false, signal = null) {
    if (this.filmTask) throw new EditError('the film is already being made');
    const task = this.filmTask = new AbortController(), stop = () => task.abort();
    if (signal?.aborted) task.abort(); else signal?.addEventListener('abort', stop, { once: true });
    try { await this.makeFilmNow(task.signal, forAgent); } finally { signal?.removeEventListener('abort', stop); if (this.filmTask === task) this.filmTask = null; }
  },
  async makeFilmNow(signal, forAgent) {
    const d = this.draftStory, story = d?.story;
    if (!d) throw new EditError('there is no story open');
    if (this.storyProgress !== null) throw new EditError('the film is already being made');
    this.set({ storyProgress: 0 });
    try {
      if (story.speaker !== 'mac' && story.voice || story.music || story.effects && story.cards.some(c => c.sounds.length)) {
        if (!await this.shelf.ready()) throw new EditError("ElevenLabs is not set up on this PC. Open Accounts to connect it, or choose the PC's voice and turn music and effects off");
        if (forAgent && !await this.shelf.allows(await this.shelf.sounds(story), await this.shelf.letters(story))) throw new EditError('this film needs more new sound than you may buy for one request. Ask the person to press Make the Film themselves');
      }
      signal.throwIfAborted();
      const path = await this.library.filmPath(d.id);
      const found = await StoryRender.film(story, this.shelf, this.storyPictures, path, x => { if (this.storyProgress !== null) this.set({ storyProgress: x }); }, signal, forAgent);
      signal.throwIfAborted();
      // Someone who went on to another film is not pulled away from it.
      await this.openFilm(d.id, story.title, path, found, () => this.draftStory?.id === d.id);
    } finally { this.set({ storyProgress: null }); }
  },

  // MARK: the agent's side

  async storyTool(name, a = {}, forAgent = true, signal = null) {
    if (!['story', 'write_cards', 'see_cards', 'make_film'].includes(name)) return null;
    const d = this.draftStory;
    if (!d) throw new EditError(!this.project ? 'no story is open' : 'this film was not made from story cards; edit it with the edit tool');
    switch (name) {
      case 'story': {
        const files = d.pictures.map(p => { const i = this.storyPictures[p.name]; return `${p.name}: ${nameOf(p.path)}, ${i ? `${i.width} by ${i.height}` : 'cannot be read'}`; });
        const voices = this.accounts.voices.length ? this.accounts.voices.slice(0, 60).map(v => v.name).join('; ') : 'George';
        return answer(`${JSON.stringify(d.story.json)}\nVoices: ${voices}; PC\nPictures the person gave: ${files.length ? files.join('; ') : 'none'}`);
      }
      case 'write_cards': {
        const cards = Story.cards(a.cards ?? []), raw = Array.isArray(a.cards) ? a.cards : [], only = a.only_these === true;
        if (!cards.length) throw new EditError('give at least one card');
        this.changeStory(s => {
          if (string(a.title)) s.title = prefix(a.title, 80);
          if (bool(a.tall) !== null) s.tall = a.tall;
          if (bool(a.voice) !== null) s.voice = a.voice;
          if (bool(a.effects) !== null) s.effects = a.effects;
          if (string(a.speaker)) s.speaker = this.speaker(a.speaker);
          if (string(a.music) !== null) s.music = Story.line(a.music, 600);
          if (!only) { s.cards = cards; return; }
          cards.forEach((c, i) => {
            const at = s.cards.findIndex(x => x.id === c.id);
            if (raw[i]?.id !== c.id || at < 0) throw new EditError('only_these needs the id of a card that exists');
            s.cards[at] = c;
          });
        });
        await this.storySaved;
        this.set({ showStory: true });
        const many = `${cards.length} ${cards.length === 1 ? 'card' : 'cards'}`, story = this.draftStory.story;
        this.agent.did(`${only ? 'Changed' : 'Wrote'} ${many}`);
        const missing = [...new Set(cards.flatMap(c => c.items).filter(i => i.kind === 'picture' && !this.storyPictures[i.file]).map(i => i.file))].sort();
        const faults = [...StoryRender.faults(story), ...(missing.length ? [`there is no picture called ${missing.join(', ')}`] : [])];
        return answer(`Saved. Cards: ${story.cards.map(c => `${c.id} about ${Math.round(StoryRender.guess(c, story.voice))}s`).join(', ')}${faults.length ? `\nTo mend:\n${faults.join('\n')}` : ''}`);
      }
      case 'see_cards': {
        const parts = [];
        for (const id of (Array.isArray(a.cards) ? a.cards : []).filter(x => typeof x === 'string').slice(0, 8)) {
          const c = d.story.cards.find(x => x.id === id);
          if (!c) throw new EditError(`there is no card ${prefix(id, 10)}`);
          const l = StoryRender.guess(c, d.story.voice), t = Number.isFinite(a.seconds) ? Math.max(0, Math.min(60, a.seconds)) : l * 0.9;
          const canvas = StoryRender.still(d.story, c, t, l, d.story.tall ? 480 : 800, this.storyPictures);
          parts.push({ type: 'text', text: `${id} at ${t.toFixed(1)}s` }, { type: 'image', data: await base64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })), mimeType: 'image/jpeg' });
        }
        if (!parts.length) throw new EditError('give the ids of the cards to look at');
        return { parts, failed: false };
      }
      default:
        this.agent.did('Making the film');
        await this.makeFilm(forAgent, signal);
        return answer(`The film is made and open in Montart as version ${this.viewing}. It is ${clockText(this.total / this.fps)} long. Film tools work on it now.`);
    }
  },

  /** The card at a moment, with where it starts and how long it is thought to last. */
  storySpot(t) { const p = this.storyPlan; return p.findLast(s => s.at <= t + 0.0001) ?? p[0] ?? null; },
  /** Shows a card near its end, when everything on it has arrived. */
  showCard(id) {
    const p = this.storyPlan.find(s => s.card.id === id);
    if (!p) return;
    this.storyClock.stop();
    this.set({ storyCard: id });
    this.storyClock.time = p.at + p.length * 0.9;
  },
  stepCard(by) {
    const p = this.storyPlan;
    if (!p.length) return;
    const now = Math.max(0, p.findIndex(s => s.card.id === this.storyCard));
    this.showCard(p[Math.max(0, Math.min(p.length - 1, now + by))].card.id);
  },
  playStory() { if (this.storyClock.playing) this.storyClock.stop(); else if (this.storyLength > 0) this.storyClock.play(this.storyLength); },
  attemptStory(body, typing = '') { try { this.changeStory(body, typing); } catch (e) { this.say(words(e)); } },
  /** Each card with where it starts and how long it is thought to last. */
  get storyPlan() {
    let at = 0;
    const s = this.draftStory?.story;
    return (s?.cards ?? []).map(card => { const length = StoryRender.guess(card, s.voice), from = at; at += length; return { card, at: from, length }; });
  },
  get storyLength() { const p = this.storyPlan.at(-1); return p ? p.at + p.length : 0; },
};
/** Gives a Model all of this and its clock. */
export function extendStory(model) { extendModel(modelExtension); model.storyClock ??= new StoryClock(); }

export async function base64(blob) {
  const bytes = new Uint8Array(blob instanceof Blob ? await blob.arrayBuffer() : blob);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** What making the film will cost, in words. */
export async function cost(s, shelf) {
  const n = await shelf.letters(s), spoken = s.voice && s.speaker !== 'mac', more = s.music !== '' || s.effects && s.cards.some(c => c.sounds.length > 0);
  const first = !spoken ? 'The voice costs nothing.' : n === 0 ? 'The voice is already made.' : `The voice takes ${n.toLocaleString('en-US')} ElevenLabs credits.`;
  return first + (more ? ' New music and effects take some too.' : '');
}

// MARK: the page

const SIDES = [['helper', 'Montazhier'], ['card', 'Card'], ['sound', 'Sound']];
/** The names of the pages of a side panel. */
export function SideTabs(choices, side, pick) {
  return h('div', { class: 'story-tabs' }, choices.map(([v, n]) => Chip(n, () => pick(v), { on: side === v, side: 2, focusable: false })));
}

/** New Video, in the same places as the editor: picture, side panel, controls and timeline. */
export function StoryView(model) {
  const { agent, accounts, storyClock: clock } = model;
  const root = h('div', { class: 'story' });
  let side = 'helper', pick = () => {};
  const cards = () => model.draftStory?.story.cards ?? [];
  const begun = () => cards().length > 0 || agent.busy || agent.lines.length > 0;

  root.append(rebuilt([[model, ['draftStory', 'project', 'storyProgress']], [agent, ['busy']]],
    () => [model.draftStory?.story.title, cards().length > 0, !model.project, model.storyProgress !== null, agent.busy], () => bar(model), { class: 'story-bar' }));
  const panel = h('div', { class: 'story-panel panel' }), body = h('div', { class: 'story-body' }, StoryStage(model), panel);
  const controls = StoryControls(model), timeline = StoryTimeline(model, id => { model.showCard(id); pick('card'); });
  root.append(body, controls, timeline);

  let shown = null;
  const page = () => {
    const c = cards().find(x => x.id === model.storyCard), id = model.draftStory?.id;
    if (side === 'helper') return { key: 'helper', build: () => HelperPanel(model) };
    if (side === 'sound') return { key: `sound ${id}`, build: () => StorySoundPanel(model) };
    return c ? { key: `card ${id}${c.id}`, build: () => CardPanel(model, c.id) } : { key: 'none', build: () => h('p', { class: 'story-none' }, 'Your cards come first.') };
  };
  const lay = () => {
    const p = page();
    if (shown?.key === p.key) return;
    shown?.dispose();
    const now = scope(p.build);
    shown = { key: p.key, dispose: now.dispose };
    panel.replaceChildren(SideTabs(SIDES, side, pick), now.el);
  };
  onCleanup(() => shown?.dispose());
  pick = v => { side = v; shown?.dispose(); shown = null; lay(); };

  let ids = '', lengths = '', was = null;
  const follow = () => {
    const d = model.draftStory;
    if (!d) return;
    const now = cards().map(c => c.id), plan = model.storyPlan.map(p => p.length).join();
    if (was !== d.id) { was = d.id; if (model.storyCard === null && now.length) model.showCard(now[0]); }
    else if (ids !== now.join()) { if (!now.includes(model.storyCard)) { if (now.length) model.showCard(now[0]); else model.set({ storyCard: null }); } }
    if (lengths !== plan && !clock.playing && model.storyCard) model.showCard(model.storyCard);
    ids = now.join(); lengths = plan;
  };
  const begin = () => {
    const on = begun();
    if (on && !root.classList.contains('begun') && root.isConnected && !reduceMotion()) panel.animate([{ opacity: 0, transform: 'translateX(40px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.2,.9,.3,1)' });
    root.classList.toggle('begun', on);
    if (on) lay(); else { shown?.dispose(); shown = null; panel.replaceChildren(); }
  };
  watch(model, ['draftStory', 'storyCard'], () => { follow(); begin(); });
  watch(agent, ['busy', 'lines'], begin);
  onCleanup(() => clock.stop());
  return root;
}

function bar(model) {
  const d = model.draftStory, { agent, accounts } = model;
  if (!d) return [];
  const has = d.story.cards.length > 0;
  const out = [has && h('div', { class: 'story-title' }, d.story.title), h('div', { class: 'story-bar-row' }, Wordmark(model),
    Chip(!model.project ? 'Close' : 'Back to the Film', () => model.leaveStory(), { disabled: model.storyProgress !== null, class: 'story-close' }), h('div', { class: 'spring' }))];
  const row = out[1];
  if (model.storyProgress !== null) {
    const line = Progress(model.storyProgress), text = h('span', { class: 'dim numbers' });
    line.classList.add('story-progress');
    watch(model, ['storyProgress'], () => { if (model.storyProgress === null) return; line.show(model.storyProgress); text.textContent = `Making, ${Math.trunc(model.storyProgress * 100)} percent`; });
    row.append(line, text, Chip('Stop', () => model.filmTask?.abort(), { on: true }));
  } else {
    row.append(Chip('Add Pictures', () => choose(model)));
    if (has) {
      const make = Chip(!model.project ? 'Make the Film' : 'Make a New Version', async () => {
        try { await model.makeFilm(); } catch (e) { if (!stopped(e)) model.say(words(e)); }
        await accounts.refresh();
      }, { solid: true, disabled: agent.busy });
      make.addEventListener('pointerenter', async () => { const s = model.draftStory?.story; if (s) make.title = await cost(s, model.shelf).catch(() => ''); });
      row.append(make);
    }
  }
  return out;
}
async function choose(model) {
  const paths = await window.montart.invoke('dialog.open', { title: 'Choose pictures Montazhier may put in this video.', extensions: PICTURES, multiple: true });
  if (paths?.length) model.addPictures(paths);
}

/** The card under the playhead, moving as it will in the film; before there are cards, the question. */
export function StoryStage(model) {
  const { agent, accounts, storyClock: clock } = model;
  return rebuilt([[model, ['draftStory', 'project']], [agent, ['busy', 'lines']], [accounts, '*']],
    () => { const d = model.draftStory; return !d ? null : d.story.cards.length ? [d.id] : [d.id, agent.busy, agent.lines.length > 0, !model.project, d.story.tall, d.pictures.length, accounts.needed]; },
    () => {
      const d = model.draftStory;
      if (!d) return [];
      if (!d.story.cards.length) return start(model);
      const canvas = h('canvas', { class: 'story-picture', role: 'img', onClick: () => model.playStory() });
      const draw = () => {
        const s = model.draftStory?.story, spot = model.storySpot(clock.time);
        if (!s || !spot) return;
        canvas.setAttribute('aria-label', `Card, ${spot.card.say}`);
        CardPicture(canvas, s, spot.card, clock.time - spot.at, spot.length, model.storyPictures);
      };
      const size = new ResizeObserver(draw);
      size.observe(canvas);
      onCleanup(() => size.disconnect());
      watch(model, ['draftStory', 'storyPictures'], draw);
      watch(clock, ['time'], draw);
      return canvas;
    }, { class: 'story-stage' });
}
function start(model) {
  const { agent, accounts } = model, d = model.draftStory;
  const send = () => {
    const t = trimAll(model.idea);
    if (!t) return;
    if (accounts.needed) { model.set({ showAccounts: true }); return; }
    agent.ask(`Write the cards for a new ${model.draftStory.story.tall ? 'tall' : 'wide'} video: ${t}`);
    if (agent.busy) model.set({ idea: '' });
  };
  const box = h('div', { class: ['story-start', (agent.busy || agent.lines.length > 0) && 'middle'] }, BrandView({ size: 84, mascot: true, busy: agent.busy }),
    h('h1', { class: 'story-question' }, agent.busy ? 'Montazhier Is Writing Your Cards' : 'What Should the Video Be?'));
  if (agent.busy) return box;
  const go = accounts.needed ? Chip('Connect Montazhier', () => model.set({ showAccounts: true }), { solid: true }) : Chip('Write the Cards', send, { solid: true, disabled: StoryRender.blank(model.idea) });
  const field = Writing({ class: 'idea', keep: 'idea', placeholder: 'A 40 second video on why octopuses have three hearts', rows: 2, most: 5, value: model.idea, onInput: v => model.set({ idea: v }), enter: send });
  watch(model, ['idea'], () => { if (field.value !== model.idea) field.value = model.idea; if (!accounts.needed) go.disabled = StoryRender.blank(model.idea); });
  box.append(...[!model.project && KindPicker(model, false), field, h('div', { class: 'story-choices' },
    Chip('Wide', () => model.attemptStory(s => { s.tall = false; }), { on: !d.story.tall }), Chip('Tall', () => model.attemptStory(s => { s.tall = true; }), { on: d.story.tall }),
    d.pictures.length > 0 && h('span', { class: 'dim' }, `${d.pictures.length} ${d.pictures.length === 1 ? 'picture' : 'pictures'}`), go),
    h('p', { class: 'dim' }, 'You see every card before the film is made.')].filter(Boolean));
  requestAnimationFrame(() => { if (field.isConnected && (document.activeElement === document.body || !document.activeElement)) field.focus(); });
  return box;
}

/** Draws one card at one moment into a canvas, as sharp as the screen, with the same code that makes the film. */
export function CardPicture(canvas, story, card, at, length, pictures) {
  const ratio = story.size.w / story.size.h, k = globalThis.devicePixelRatio || 1;
  canvas.style.setProperty('--ratio', ratio);
  const width = canvas.clientWidth * k, w = Math.max(1, Math.round(width)), tall = Math.max(1, Math.round(width / ratio));
  if (width < 1) return;
  if (canvas.width !== w || canvas.height !== tall) { canvas.width = w; canvas.height = tall; }
  StoryRender.draw(card, at, length, { width: w, height: tall }, pictures, canvas.getContext('2d'));
}

export function StoryControls(model) {
  const { storyClock: clock, agent } = model;
  const time = h('span', { class: 'story-time numbers' }), about = h('span', { class: 'story-about dim numbers' }), which = h('span', { class: 'story-which dim' });
  const play = h('button', { type: 'button', class: 'story-play', help: 'Play the cards without sound (Space)', tabIndex: -1, onClick: () => model.playStory() });
  const round = (symbol, label, by) => h('button', { type: 'button', class: 'story-step', help: `${label} (${by < 0 ? 'Left' : 'Right'})`, label, tabIndex: -1, onClick: () => model.stepCard(by) }, icon(symbol, 17));
  const card = () => model.draftStory?.story.cards.findIndex(c => c.id === model.storyCard) ?? -1;
  const swap = by => {
    const a = card(), b = a + by, id = model.storyCard;
    model.attemptStory(s => { if (s.cards[a] && s.cards[b]) [s.cards[a], s.cards[b]] = [s.cards[b], s.cards[a]]; });
    model.showCard(id);
  };
  const b = {
    undo: IconButton('arrow.uturn.backward', 'Undo (Ctrl Z)', () => model.undoStory(-1)), redo: IconButton('arrow.uturn.forward', 'Redo (Shift Ctrl Z)', () => model.undoStory(1)),
    left: IconButton('arrow.left', 'Move this card earlier', () => swap(-1)), right: IconButton('arrow.right', 'Move this card later', () => swap(1)),
    remove: IconButton('trash', 'Remove this card', () => model.removeCard(model.storyCard)),
  };
  const root = h('div', { class: 'story-controls' }, h('div', { class: 'story-times' }, time, about, which),
    h('div', { class: 'story-buttons' }, round('backward.end', 'Card before', -1), play, round('forward.end', 'Next card', 1)), h('div', { class: 'story-tools' }, Object.values(b)));
  const tell = () => {
    const cards = model.draftStory?.story.cards ?? [], now = clock.playing ? model.storySpot(clock.time)?.card.id : model.storyCard, n = cards.findIndex(c => c.id === now);
    time.textContent = clockText(clock.time); about.textContent = `about ${clockText(model.storyLength)}`;
    which.textContent = n < 0 ? '' : `Card ${n + 1} of ${cards.length}`;
  };
  const buttons = () => {
    const n = model.draftStory?.story.cards.length ?? 0, i = card(), off = !n || model.storyProgress !== null || agent.busy || clock.playing;
    root.classList.toggle('off', !n); root.inert = !n;
    b.undo.disabled = off || !model.storyPast.length; b.redo.disabled = off || !model.storyNext.length;
    for (const x of [b.left, b.right, b.remove]) x.hidden = i < 0;
    b.left.disabled = off || i === 0; b.right.disabled = off || i === n - 1; b.remove.disabled = off || n < 2;
  };
  watch(model, ['draftStory', 'storyCard', 'storyPast', 'storyNext', 'storyProgress'], () => { tell(); buttons(); });
  watch(agent, ['busy'], buttons);
  watch(clock, ['time'], tell);
  let was = clock.playing;
  watch(clock, ['playing'], () => {
    play.replaceChildren(icon(clock.playing ? 'pause.fill' : 'play.fill', 22)); play.setAttribute('aria-label', clock.playing ? 'Pause' : 'Play');
    if (was && !clock.playing) model.set({ storyCard: model.storySpot(clock.time)?.card.id ?? null });
    was = clock.playing; tell(); buttons();
  });
  return root;
}

/** The cards laid out in time, with what is said, the effects and the music under them. */
export function StoryTimeline(model, open) {
  const label = 92, lanes = [['Cards', 30, 82], ['Voice', 120, 34], ['Effects', 162, 22], ['Music', 192, 24]], clock = model.storyClock;
  const at = (x, y, w, tall) => ({ left: `${x}px`, top: `${y}px`, width: w === undefined ? undefined : `${w}px`, height: tall === undefined ? undefined : `${tall}px` });
  const inside = h('div', { class: 'story-lanes' }), head = h('div', { class: 'story-head' }, h('i')), root = h('div', { class: 'story-timeline panel' }, lanes.map(([n, y, t]) => h('span', { class: 'story-lane dim', style: at(16, y, undefined, t) }, n)), inside, head);
  const pictures = new Map();
  let k = 0, total = 0.1;
  const ruler = h('div', { class: 'story-ruler' });
  drag(ruler, { move: p => { clock.stop(); clock.time = Math.max(0, Math.min(total - 0.02, p.x / k)); model.set({ storyCard: model.storySpot(clock.time)?.card.id ?? null }); } });
  root.insertBefore(ruler, head);
  const mark = () => { for (const [id, p] of pictures) { p.box.classList.toggle('on', id === model.storyCard); p.box.setAttribute('aria-pressed', String(id === model.storyCard)); } };
  const point = () => { head.style.transform = `translateX(${label + clock.time * k}px)`; };
  const lay = () => {
    const s = model.draftStory?.story, wide = Math.max(1, root.clientWidth - label - 12), plan = s ? model.storyPlan : [];
    if (root.clientWidth < 1) return;
    total = Math.max(0.1, model.storyLength); k = wide / total;
    head.hidden = ruler.hidden = !plan.length;
    Object.assign(ruler.style, { left: `${label}px`, width: `${wide}px` });
    if (!plan.length) {
      pictures.clear();
      inside.replaceChildren(...lanes.map(([, y, t]) => h('div', { class: 'story-empty', style: at(label, y, wide, t) })), h('div', { class: 'story-soon dim', style: at(label, 30, wide, 82) }, 'Your cards appear here'));
      return;
    }
    const parts = [], here = new Set();
    for (const p of plan) {
      const x = label + p.at * k, w = Math.max(3, p.length * k - 2), id = p.card.id;
      here.add(id);
      let c = pictures.get(id);
      if (!c) {
        const canvas = h('canvas', { class: 'story-thumb' });
        c = { canvas, box: h('button', { type: 'button', class: 'story-card', help: 'Double click to change its words', onClick: () => model.showCard(id), onDoubleClick: () => open(id) }, canvas) };
        pictures.set(id, c);
      }
      Object.assign(c.box.style, at(x, 30, w, 82)); c.box.setAttribute('aria-label', p.card.say || 'Card');
      const ratio = s.size.w / s.size.h, fit = Math.min(w, 82 * ratio);
      Object.assign(c.canvas.style, { width: `${fit}px`, height: `${fit / ratio}px` });
      c.next = { key: JSON.stringify([s.tall, p.card, p.length, Math.round(fit * 2)]), pictures: model.storyPictures, card: p.card, length: p.length };
      parts.push(c.box);
      if (s.voice && !StoryRender.blank(p.card.say)) parts.push(h('button', { type: 'button', class: 'story-say', style: at(x, 120, w, 34), help: 'Click to change these words', onClick: () => open(id) }, h('span', {}, p.card.say)));
      if (s.effects) for (const e of p.card.sounds) {
        const long = Math.max(20, Math.min(w, e.seconds * k));
        parts.push(h('div', { class: 'story-fx', style: at(x + Math.min(e.at, p.length) * k, 162, long, 22), help: e.text }, long < 70 ? icon('waveform', 11) : h('span', {}, e.text.slice(0, 1).toUpperCase() + e.text.slice(1))));
      }
      parts.push(h('span', { class: 'story-tick dim numbers', style: at(x + 3, 9) }, clockText(p.at)));
    }
    if (s.music) parts.push(h('div', { class: 'story-music', style: at(label, 192, wide - 2, 24) }, s.music));
    for (const id of pictures.keys()) if (!here.has(id)) pictures.delete(id);
    // Cards that stay are not taken out and put back, so that a double click and the focus survive.
    const keep = new Set([...pictures.values()].map(p => p.box));
    for (const x of [...inside.children]) if (!keep.has(x)) x.remove();
    for (const x of parts) if (x.parentNode !== inside) inside.append(x);
    for (const c of pictures.values()) if (c.key !== c.next.key || c.pictures !== c.next.pictures) {
      c.key = c.next.key; c.pictures = c.next.pictures;
      CardPicture(c.canvas, s, c.next.card, c.next.length * 0.9, c.next.length, c.next.pictures);
    }
    mark(); point();
  };
  const size = new ResizeObserver(lay);
  size.observe(root);
  onCleanup(() => size.disconnect());
  watch(model, ['draftStory', 'storyPictures'], lay);
  watch(model, ['storyCard'], mark);
  watch(clock, ['time'], point);
  return root;
}

/** What one card says and how it comes in. */
export function CardPanel(model, id) {
  const card = () => model.draftStory?.story.cards.find(c => c.id === id);
  const change = (body, typing = '') => model.attemptStory(s => { const c = s.cards.find(x => x.id === id); if (c) body(c); }, typing);
  // Every letter is kept as it is typed, so no button can come before it.
  const say = Writing({ class: 'field', keep: 'say', placeholder: 'Nothing is said here', label: 'What Is Said', rows: 3, most: 12, value: card()?.say ?? '', onInput: (v, el) => {
    if (letters(v) > 1200) { v = prefix(v, 1200); el.value = v; }
    if (v !== card()?.say) change(c => { c.say = v; }, `say ${id}`);
  } });
  watch(model, ['draftStory'], () => { const c = card(); if (c && c.say !== say.value) say.value = c.say; });
  const root = h('div', { class: 'story-page' }, h('strong', {}, 'What Is Said'), say,
    rebuilt([[model, ['draftStory']]], () => [card()?.join, card()?.hold], () => {
      const c = card();
      if (!c) return [];
      const hold = c.hold ?? 0, all = [...new Set([2, 3, 4, 5, 6, 8, 10, ...(hold ? [hold] : [])])].sort((a, b) => a - b);
      return [Picker('Comes In With', [['cut', 'Cut'], ['fade', 'Fade'], ['push', 'Push'], ['wipe', 'Wipe']], c.join, j => change(x => { x.join = j; })),
        Picker('Length', [[0, 'As Long as the Words'], ...all.map(n => [n, `At Least ${n} Seconds`])], hold, n => change(x => { x.hold = n === 0 ? null : n; }))];
    }, { class: 'story-pickers' }),
    rebuilt([[model, ['draftStory']]], () => card()?.sounds, () => {
      const c = card();
      if (!c?.sounds.length) return [];
      return [h('hr'), h('strong', {}, 'Sound Effects'), c.sounds.map((s, i) => h('div', { class: 'story-sound' }, h('span', { class: 'dim' }, `${s.text}, at ${s.at.toFixed(1)}s`),
        IconButton('xmark', 'Remove this effect', () => change(x => { x.sounds.splice(i, 1); }))))];
    }, { class: 'story-sounds' }), h('p', { class: 'dim' }, 'To change the picture, ask Montazhier.'));
  watch(model, ['storyProgress'], () => { root.inert = model.storyProgress !== null; root.classList.toggle('off', root.inert); });
  return root;
}

export function StorySoundPanel(model) {
  const { accounts, shelf } = model, story = () => model.draftStory?.story;
  let trying = null, player = null;
  const said = () => story()?.cards.find(c => c.id === model.storyCard)?.say ?? '';
  const hear = async () => {
    const text = said(), mine = trying = new AbortController();
    show();
    try {
      const v = await shelf.voice(text, story().speaker, { signal: mine.signal, forAgent: false });
      mine.signal.throwIfAborted();
      player?.pause(); player = new Audio(v.url ?? `montart://media/${v.file}`); await player.play();
    } catch (e) { if (!stopped(e)) model.say(words(e)); }
    if (trying === mine) trying = null;
    show();
    await accounts.refresh();
  };
  const button = Chip('Hear This Card', hear, { on: true, help: 'Uses credits the first time. The film then uses the same voice for free' });
  const show = () => { const s = story(); button.hidden = !s?.voice || s.speaker === 'mac'; button.textContent = trying ? 'Making the Voice' : 'Hear This Card'; button.disabled = trying !== null || !said().trim(); };
  const keep = v => { const m = Story.line(v, 600); if (m !== story()?.music) model.attemptStory(s => { s.music = m; }, 'music'); };
  const music = Writing({ class: 'field', keep: 'music', placeholder: 'Calm and curious, light marimba. Empty for no music', label: 'Music', rows: 2, most: 6, plain: true, value: story()?.music ?? '', onInput: keep });
  const effects = Toggle('Sound Effects', story()?.effects, on => model.attemptStory(s => { s.effects = on; }));
  watch(model, ['draftStory', 'storyCard'], () => { const s = story(); if (!s) return; if (Story.line(music.value, 600) !== s.music) music.value = s.music; effects.show(s.effects); show(); });
  const money = h('div', { class: 'story-money' });
  let asked = 0;
  const count = async () => {
    const s = story(), left = accounts.left, turn = ++asked;
    if (!s) return;
    if (left !== null && left !== undefined) {
      const text = await cost(s, shelf).catch(() => '');
      if (turn === asked) money.replaceChildren(h('p', { class: 'dim' }, `${text} You have ${left.toLocaleString('en-US')} credits left.`));
    } else if (['out', 'missing'].includes(statusOf(accounts.eleven))) money.replaceChildren(h('p', { class: 'dim' }, 'ElevenLabs makes the voice, music and effects.'), Chip('Connect ElevenLabs', () => model.set({ showAccounts: true }), { on: true }));
    else money.replaceChildren();
  };
  watch(model, ['draftStory'], count);
  watch(accounts, '*', count);
  const root = h('div', { class: 'story-page' }, h('strong', {}, 'Voice'),
    rebuilt([[model, ['draftStory']], [accounts, '*']], () => [accounts.voices, story()?.voice, story()?.speaker], () => {
      const s = story();
      return s ? VoicePicker(accounts, true, s.voice ? s.speaker : '', v => model.attemptStory(x => { x.voice = v !== ''; if (v) x.speaker = v; })) : [];
    }), button, h('hr'), h('strong', {}, 'Music'), music, effects, h('hr'), money);
  watch(model, ['storyProgress'], () => { root.inert = model.storyProgress !== null; root.classList.toggle('off', root.inert); });
  onCleanup(() => { trying?.abort(); player?.pause(); });
  return root;
}
const statusOf = s => typeof s === 'string' ? s : s?.kind ?? s?.status ?? '';

export function VoicePicker(accounts, none, speaker, onChange) {
  const own = accounts.voices.filter(v => v.own), rest = accounts.voices.filter(v => !v.own), known = accounts.voices.some(v => v.id === speaker), pair = v => [v.id, v.name];
  const choices = [];
  if (!accounts.voices.some(v => v.id === Story.george)) choices.push([Story.george, 'George']);
  if (own.length) choices.push({ group: 'Your Voices', choices: own.map(pair) });
  if (rest.length) choices.push({ group: 'ElevenLabs', choices: rest.map(pair) });
  if (!['', 'mac', Story.george].includes(speaker) && !known) choices.push([speaker, 'Chosen Voice']);
  if (none) choices.push(["mac", "The PC's Voice"], ['', 'No Voice']);
  return Picker('', choices, speaker, onChange, { label: 'Voice', hideLabel: true });
}
