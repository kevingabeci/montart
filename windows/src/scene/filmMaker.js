// Makes the finished video of a scripted film. The pictures and the sound are made here; ffmpeg, outside, writes them.
import { EditError } from './parts.js';

/** A sound file: 48000 a second, both sides, 24 bits. */
export function wav(l, r) {
  const n = l.length, out = new Uint8Array(44 + n * 6), v = new DataView(out.buffer), text = (at, s) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 6, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, 48000, true); v.setUint32(28, 288000, true); v.setUint16(32, 6, true); v.setUint16(34, 24, true); text(36, 'data'); v.setUint32(40, n * 6, true);
  let at = 44;
  const put = (x) => { const k = Math.round(Math.max(-1, Math.min(1, x || 0)) * 8388607); out[at++] = k & 255; out[at++] = (k >> 8) & 255; out[at++] = (k >> 16) & 255; };
  for (let i = 0; i < n; i++) { put(l[i]); put(r[i]); }
  return out;
}

/** As two whole numbers, so that 23.976 is what it is meant to be. */
export function frameRate(fps) {
  for (const whole of [24, 30, 48, 60, 120]) if (Math.abs(fps - whole * 1000 / 1001) < 0.005) return [whole * 1000, 1001];
  return Number.isInteger(fps) ? [fps, 1] : [Math.round(fps * 1000), 1000];
}

export const FilmMaker = {
  /**
   * Draws every frame and hands them over with the sound. `progress` gives 0 to 1 and says whether to go on. `clear` keeps what is not
   * drawn see-through, as ProRes 4444, for laying over another film. `out` is { begin(about), frame(rgba), end(), stop() }, each giving a promise.
   */
  async make(film, out, { scale = 1, clear = false, progress = () => true } = {}) {
    let begun = false;
    try {
      for (let f = 0; f < film.frames; f++) {
        const c = await film.picture(f / film.fps, scale);
        let d;
        try {
          // Without see-through parts, what was left clear is black.
          if (!clear) { film.out.globalCompositeOperation = 'destination-over'; film.out.fillStyle = '#000'; film.out.fillRect(0, 0, c.width, c.height); film.out.globalCompositeOperation = 'source-over'; }
          d = film.out.getImageData(0, 0, c.width, c.height).data;
        } finally { film.done(c); }
        // Colours are multiplied by their opacity in the file, as the Mac writes them.
        if (clear) for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a < 255) { d[i] = d[i] * a / 255; d[i + 1] = d[i + 1] * a / 255; d[i + 2] = d[i + 2] * a / 255; } }
        if (!begun) {
          const heard = film.score.length ? await film.sound() : null;
          await out.begin({ width: c.width, height: c.height, rate: frameRate(film.fps), frames: film.frames, seconds: film.seconds, clear, bits: Math.max(2_000_000, Math.trunc(c.width * c.height * film.fps * 0.25)), sound: heard ? wav(heard.left, heard.right) : null });
          begun = true;
        }
        await out.frame(new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
        if (!progress((f + 1) / film.frames)) throw Object.assign(new EditError('stopped'), { cancelled: true });
      }
      await out.end();
    } catch (e) { await Promise.resolve(out.stop?.()).catch(() => {}); throw e; }
  },
};
