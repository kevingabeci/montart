// Reads a video for a script, a picture at a time. ffmpeg decodes, outside: going forwards it reads on; going back or far ahead
// it starts anew there. A picture may be read smaller than the video is, when it is going to be drawn small.
import { EditError } from './parts.js';

export class Reel {
  constructor(name, things, about) {
    this.name = name; this.things = things;
    this.seconds = about.seconds; this.step = about.step; this.width = about.width; this.height = about.height; this.alpha = about.alpha === true;
    this.now = null; this.pen = null; this.id = about.reel;
  }
  static async open(name, things) {
    const at = things.known(name);
    if (!things.outside) throw new EditError('there are no files here');
    return new Reel(name, things, await things.outside('reel', { name, stamp: at.stamp }));
  }
  /**
   * The picture being shown at that moment of the video; before its start and after its end, the nearest one. `need` is how many
   * pixels wide it will be seen. Gives a canvas, used again for the next picture, whose `full` is the size of the video; or null.
   */
  async picture(t, need = this.width) {
    t = Math.max(0, Math.min(this.seconds - this.step * 0.5, t));
    // Halves of the size, so that a slow zoom does not start the reading anew all the time.
    let part = 1;
    while (part < 16 && this.width / (part * 2) >= need && Math.min(this.width, this.height) / (part * 2) >= 32) part *= 2;
    const n = this.now;
    if (n && part === n.part && t >= n.from - 1e-4 && t < n.until - 1e-4) return this.pen.canvas;
    const f = await this.things.outside('frame', { reel: this.id, name: this.name, t, part });
    if (!f) return null;
    const c = this.pen?.canvas.width === f.width && this.pen.canvas.height === f.height ? this.pen : (this.pen = new OffscreenCanvas(f.width, f.height).getContext('2d'));
    const d = new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.width * f.height * 4);
    // Films with see-through parts hold colours already multiplied by their opacity.
    if (this.alpha) for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a > 0 && a < 255) { d[i] = d[i] * 255 / a; d[i + 1] = d[i + 1] * 255 / a; d[i + 2] = d[i + 2] * 255 / a; } }
    c.putImageData(new ImageData(d, f.width, f.height), 0, 0);
    c.canvas.full = { width: this.width, height: this.height };
    this.now = { from: f.from, until: f.until, part };
    return c.canvas;
  }
  close() { this.now = null; this.things.outside('shut', { reel: this.id }).catch(() => {}); }
}
