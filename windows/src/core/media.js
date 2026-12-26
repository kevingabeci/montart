// The few facts about a video that the edit rules rest on, checked once for any file.
import { EditError, MAX_FRAMES, jsRound } from "./edl.js";

/** `rate` is what the file claims. It is held to 1...240 once, and that one value is used for the length check, the stored rate and the frame count. */
export function mediaFacts(rate, duration, width, height) {
  const fps = Number.isFinite(rate) && rate > 0 ? Math.min(240, Math.max(1, rate)) : 30;
  if (!(Number.isFinite(duration) && duration > 0)) throw new EditError("that video has no length");
  const fits = (n) => Math.abs(n) >= 2 && Math.abs(n) <= 16384;
  if (!(duration * fps <= MAX_FRAMES && fits(width) && fits(height))) throw new EditError("that video is too long or too large for Montart");
  return { fps, frames: Math.max(1, jsRound(duration * fps)) };
}
