// The playhead of the story cards, apart from the film's.

/** Something that tells who watches it what has changed, the way the model does. */
export class Watched extends EventTarget {
  set(values) {
    const keys = [];
    for (const [k, v] of Object.entries(values)) if (!Object.is(this[k], v)) { this[k] = v; keys.push(k); }
    if (keys.length) this.dispatchEvent(new CustomEvent('change', { detail: keys }));
  }
}

export class StoryClock extends Watched {
  #timer = null;
  #time = 0;
  playing = false;
  get time() { return this.#time; }
  set time(t) {
    if (t === this.#time) return;
    this.#time = t;
    this.dispatchEvent(new CustomEvent('change', { detail: ['time'] }));
  }
  play(end) {
    if (this.time >= end - 0.05) this.time = 0;
    const from = this.time, start = performance.now();
    clearInterval(this.#timer);
    this.#timer = setInterval(() => {
      this.time = Math.min(end, from + (performance.now() - start) / 1000);
      if (this.time >= end) this.stop();
    }, 1000 / 30);
    this.set({ playing: true });
  }
  stop() { clearInterval(this.#timer); this.#timer = null; this.set({ playing: false }); }
}
