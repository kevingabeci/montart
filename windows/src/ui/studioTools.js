// What an agent can do in the Studio.
import { EditError } from '../core/edl.js';
import { prefix } from '../core/text.js';
import { Guide } from '../scene/guide.js';
import { stopped, words } from './studio.js';

export const StudioTools = {
  names: new Set(['studio_guide', 'write_scene', 'change_scene', 'see_scene', 'check_scene', 'make_scene']),
  topics: Guide.topics,
  /** Belongs to the Model, as in Swift: `extendModel(StudioTools)` puts it there. Gives null for a tool that is not the Studio's. */
  studioTool,
};

const text = s => ({ parts: [{ type: 'text', text: s }], failed: false });
const picture = (s, what) => ({ parts: [{ type: 'text', text: what }, { type: 'image', data: s, mimeType: 'image/jpeg' }], failed: false });
const string = v => typeof v === 'string' ? v : null;
const bool = v => typeof v === 'boolean' ? v : null;
const number = v => typeof v === 'number' && Number.isFinite(v) ? v : null;

async function studioTool(name, a = {}, signal = null) {
  if (!StudioTools.names.has(name)) return null;
  const studio = this.studio;
  if (name === 'studio_guide') {
    const g = Guide.text(string(a.topic) ?? 'start');
    if (!g) throw new EditError(`the topics are ${Guide.topics.join(', ')}`);
    return text(g);
  }
  const scene = async id => {
    const d = await this.library.script(id) ?? (studio.draft?.id === id ? studio.draft : null);
    if (!d) throw new EditError(`there is no scene ${prefix(id, 40)}`);
    return d;
  };
  const id = string(a.scene);
  if (name === 'write_scene') {
    const script = string(a.script);
    if (!script) throw new EditError('give the whole script');
    // A piece for the open film, or a film of its own.
    const whole = bool(a.film) ?? !this.project;
    if (id !== null) {
      const d = await scene(id);
      if (studio.draft?.id !== id) this.openScript(d);
    } else if (whole) {
      if (this.project && !this.showStudio) throw new EditError('a film is open. Leave out film to make a piece for it, or ask the person to close it first');
      if (!studio.draft || studio.draft.home || studio.draft.script) this.newScript();
    } else {
      if (!this.project) throw new EditError('no film is open, so there is nothing to make a piece for; set film to true');
      this.newScript(this.project.ref.id);
    }
    studio.change(d => {
      if (string(a.name)) d.name = prefix(a.name, 80);
      if (bool(a.clear) !== null) d.clear = a.clear;
    });
    studio.write(script);
    this.set({ showStudio: true });
    this.agent.did(id === null ? `Wrote ${studio.draft?.name ?? 'a scene'}` : `Rewrote ${studio.draft?.name ?? 'the scene'}`);
    return await studioFacts(this);
  }
  if (id !== null && studio.draft?.id !== id) this.openScript(await scene(id));
  const d = studio.draft;
  if (!d?.script) throw new EditError('no scene is open; write one with write_scene');
  switch (name) {
    case 'change_scene': {
      let s = d.script;
      for (const c of Array.isArray(a.changes) ? a.changes : []) {
        const old = string(c?.old), now = string(c?.new);
        if (!old || now === null) throw new EditError('each change has old and new');
        const parts = s.split(old), n = parts.length - 1;
        if (n !== 1) throw new EditError(n === 0 ? `this is not in the script: ${prefix(old, 120)}` : `this is in the script ${n} times, give more of what is around it: ${prefix(old, 120)}`);
        s = parts.join(now);
      }
      studio.write(s);
      if (a.settings && typeof a.settings === 'object' && !Array.isArray(a.settings)) for (const [k, v] of Object.entries(a.settings)) studio.set(k, v);
      this.set({ showStudio: true });
      this.agent.did(`Changed ${d.name}`);
      return await studioFacts(this);
    }
    case 'see_scene': {
      if (!studio.facts || studio.trouble !== null) await studio.read();
      const times = (Array.isArray(a.times) ? a.times : []).map(number).filter(t => t !== null), around = number(a.around);
      if (around !== null) return picture(await studio.strip(around), `Frames around ${around}s`);
      if (a.large === true && times.length) { studio.seek(times[0]); return picture(await studio.moment(times[0]), `At ${times[0]}s`); }
      return picture(await studio.sheet(times.length ? times.slice(0, 24) : null), times.length ? 'The moments asked for' : 'The whole film at a glance');
    }
    case 'check_scene':
      if (!studio.facts || studio.trouble !== null) await studio.read();
      this.agent.did(`Checked ${d.name}`);
      return text(await studio.check());
    default: {
      this.agent.did(`Making ${d.name}`);
      const place = string(a.place), made = await studio.make(place ?? 'bin', Number.isInteger(a.at) ? a.at : null, signal);
      if (made) { this.set({ showStudio: false }); return text(`Made. It is ${made} in the added media${place === 'insert' ? ', put into the film' : place === 'over' ? ', laid over the film' : ''}.`); }
      return text('Made, and open as a film. Look at it with see.');
    }
  }
}

async function studioFacts(model) {
  const studio = model.studio;
  try { await studio.read(); } catch (e) {
    if (stopped(e)) throw e;
    return { ...text(`Kept as scene ${studio.draft?.id ?? ''}, but it does not run: ${words(e)}`), failed: true };
  }
  const d = studio.draft, f = studio.facts;
  if (!d || !f) throw new EditError('the scene was closed');
  const known = Object.keys(d.files).sort();
  if (d.home) {
    for (const m of model.bin) known.push(`${m.id} (${m.picture ? 'picture' : 'video'}, ${m.label})`);
    for (const m of model.project?.versions ?? []) known.push(`${m.id} (video, the film itself)`);
  }
  return text(`Kept as scene ${d.id}. ${Math.trunc(f.width ?? 0)} by ${Math.trunc(f.height ?? 0)}, ${f.fps ?? 0} frames a second, ${f.seconds ?? 0} seconds, ${f.sounds ?? 0} sounds. Settings: ${f.params ? JSON.stringify(f.params) : 'none'}. Files it may use: ${known.length ? known.join(', ') : 'none'}. Look at it with see_scene.`);
}
