// Does what is asked of a script: opens it, then draws, checks, sounds and makes it. One thing at a time.
import { EditError, flag, number, words } from './parts.js';
import { FilmMaker } from './filmMaker.js';
import { SceneCheck } from './sceneCheck.js';
import { SceneFilm } from './sceneFilm.js';
import { Tracer } from './trace.js';

const jpeg = async (canvas) => new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer()).toBase64();

export class SceneWorker {
  /** `ask(what, args)` fetches from outside. What it gave is kept for as long as the files stay the same. */
  constructor(ask = null) { this.film = null; this.ask = ask; this.had = new Map(); }

  /**
   * Does one thing; `a.do` is the word for it. `progress` gets 0 to 1 and says whether to go on, `out` takes a film being made.
   * Pictures come back as { jpeg: base64 } or { file: bytes }, the sound as { l, r }.
   */
  async handle(a, { progress = () => true, out = null } = {}) {
    if (words(a, 'do') === 'open') {
      this.film?.close(); this.film = null;
      if (this.had.size > 400) this.had.clear();
      const f = await SceneFilm.open(words(a, 'script'), { names: a.names ?? {}, given: a.given ?? {}, ask: this.ask, had: this.had });
      this.film = f;
      return { width: f.size.width, height: f.size.height, fps: f.fps, seconds: f.seconds, frames: f.frames, tempo: f.tempo, sounds: f.score.length, cuts: f.cuts, markers: f.markers, params: f.params };
    }
    const f = this.film;
    if (!f) throw new EditError('no script is open');
    const small = (side) => Math.min(1, side / Math.max(f.size.width, f.size.height));
    switch (words(a, 'do')) {
      case 'look': {
        // A moment of the film is one of its frames.
        const t = Math.floor(Math.max(0, Math.min(f.seconds - 0.5 / f.fps, number(a, 't', 0))) * f.fps) / f.fps;
        const picture = (await f.jpeg(t, small(number(a, 'side', 960, 64, 8192)))).toBase64();
        // Said when 3D had to be drawn without the graphics chip.
        return Tracer.note && f.painter?.tracer ? { jpeg: picture, note: Tracer.note } : { jpeg: picture };
      }
      case 'sheet': return { jpeg: await jpeg(await SceneCheck.sheet(f, { times: Array.isArray(a.times) ? a.times.filter((t) => typeof t === 'number') : null, columns: Math.trunc(number(a, 'columns', 4, 1, 8)), width: Math.trunc(number(a, 'width', 1600, 200, 4096)) })) };
      case 'strip': return { jpeg: await jpeg(await SceneCheck.strip(f, number(a, 't', 0), Math.trunc(number(a, 'frames', 5, 2, 12)))) };
      case 'check': { const findings = await SceneCheck.run(f, { loop: f.loops, progress }); return { findings, report: SceneCheck.report(findings) }; }
      case 'sound': { const s = await f.sound(); return { l: s.left, r: s.right }; }
      case 'picture': return { file: flag(a, 'exr') ? await f.exr(number(a, 't', 0)) : await f.png(number(a, 't', 0)) };
      case 'film': {
        if (!out) throw new EditError('say where to write it');
        await FilmMaker.make(f, out, { scale: typeof a.side === 'number' ? small(number(a, 'side', 1920, 64, 8192)) : 1, clear: flag(a, 'clear'), progress });
        return {};
      }
      default: throw new EditError('the studio does not know how to do that');
    }
  }
}
