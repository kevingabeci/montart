// What leaves Montart as words: subtitle files, chapters, and the edit itself for Final Cut Pro and DaVinci Resolve.
import { EditError } from "./edl.js";
import { plain } from "./json.js";
import { away, letters, prefix, trimSpaces } from "./text.js";
import { TEXT_LOOKS, Word } from "./words.js";

/** A plain object; `new` may be left out. */
export function Subtitle(from, to, text) { return { from, to, text }; }
/** `url` and `picture` are paths or file: addresses; `picture` is the picture itself, when this is a still. */
export function Source(id, name, url, width, height, seconds, sound, fps, picture = null) { return { id, name, url, width, height, seconds, sound, fps, picture }; }

const two = (n) => String(n).padStart(2, "0");
function clock(t, mark) {
  const ms = Math.round(Math.max(0, t) * 1000), s = Math.floor(ms / 1000);
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}${mark}${String(ms % 1000).padStart(3, "0")}`;
}
function seconds(s) {
  const parts = trimSpaces(s).replaceAll(",", ".").split(":").filter(Boolean);
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => /^\+?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(p) && Number.isFinite(Number(p)))) return null;
  return parts.reduce((a, p) => a * 60 + Number(p), 0);
}
/** The frame of a rate as a fraction: 29.97 is 1001/30000. */
function frame(fps) {
  for (const whole of [24, 30, 48, 60, 120]) if (Math.abs(fps - whole * 1000 / 1001) < 0.005) return { n: 1001, d: whole * 1000 };
  return { n: 100, d: Math.max(100, Math.round(fps * 100)) };
}
const MARKS = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const safe = (s) => s.toWellFormed().replace(/[\0-\x09\x0b-\x1f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => MARKS[c]);
const round3 = (x) => plain(away(x * 1000) / 1000);
/** A path as other programs want it: C:\a b\film.mp4 is file:///C:/a%20b/film.mp4. */
export function fileAddress(path) {
  if (/^file:/i.test(path)) return path;
  const windows = /^[a-z]:[\\/]|^\\\\/i.test(path), p = windows ? path.replaceAll("\\", "/") : path;
  const coded = encodeURI(p.toWellFormed()).replace(/[?#]/g, encodeURIComponent);
  return p.startsWith("//") ? `file:${coded}` : p.startsWith("/") ? `file://${coded}` : `file:///${coded}`;
}

export const Handoff = {
  frame,
  srt: (list) => list.map((s, i) => `${i + 1}\n${clock(s.from, ",")} --> ${clock(s.to, ",")}\n${s.text}\n`).join("\n"),
  vtt: (list) => "WEBVTT\n\n" + list.map((s) => `${clock(s.from, ".")} --> ${clock(s.to, ".")}\n${s.text.replaceAll("-->", "->")}\n`).join("\n"),

  /** Reads SRT and VTT. Anything that is not a time line with words under it is passed over. */
  subtitles(file) {
    const lines = file.split(/\r\n|\r|\n/), out = [];
    for (let i = 0; i < lines.length; i++) {
      const ends = lines[i].split("-->");
      if (ends.length !== 2) continue;
      const a = seconds(ends[0]), b = seconds(trimSpaces(ends[1]).split(" ")[0]);
      if (a === null || b === null || !(b > a && b < 1e7)) continue;
      const words = [];
      while (i + 1 < lines.length && trimSpaces(lines[i + 1])) words.push(lines[++i]);
      const text = trimSpaces(words.join(" ").replace(/<[^>]{0,80}>/g, ""));
      if (text) out.push(Subtitle(a, b, prefix(text, 600)));
      if (out.length > 20_000) throw new EditError("that subtitle file is too long");
    }
    if (!out.length) throw new EditError("no subtitles were found in that file");
    return out.sort((a, b) => a.from - b.from);
  },
  /** Subtitles as words with times, so that cutting, captions and search work on them. A line's time is shared out by length. */
  words(list) {
    return list.flatMap((s) => {
      const parts = s.text.split(/\s+/u).filter(Boolean).map((p) => prefix(p, 80)), all = parts.reduce((n, p) => n + letters(p) + 1, 0);
      let at = s.from;
      return parts.map((p) => {
        const d = (s.to - s.from) * (letters(p) + 1) / Math.max(1, all), w = Word(at, at + d * 0.95, p);
        at += d;
        return w;
      });
    });
  },

  /** Chapters as YouTube reads them from a description: the first at 0:00, each at least ten seconds, three or more. `list` is [{ at, label }]. */
  chapters(list) {
    const out = [];
    for (const c of [...list].sort((a, b) => a.at - b.at)) {
      if (!c.label || (out.length && c.at - out.at(-1)[0] < 10)) continue;
      out.push([out.length ? c.at : 0, c.label]);
    }
    return out.map(([t, label]) => {
      const s = Math.trunc(t), h = Math.floor(s / 3600), m = Math.floor(s / 60);
      return `${h ? `${h}:${two(m % 60)}` : m}:${two(s % 60)} ${label}`;
    }).join("\n");
  },

  /**
   * The edit for Final Cut Pro and DaVinci Resolve: cuts, speed, holds, zoom, layers over the film, sounds and texts.
   * `sounds` is [{ id, url, seconds }], `markers` [{ at, text }].
   */
  fcpxml(e, name, sources, sounds, markers = []) {
    const { n, d } = frame(e.fps), t = (f) => (f === 0 ? "0s" : `${f * n}/${d}s`);
    const all = new Map();
    for (const s of sources) if (!all.has(s.id)) all.set(s.id, s);
    const base = all.get(e.base) ?? sources[0];
    if (!base) return "";
    let formats = `    <format id="r1" frameDuration="${n}/${d}s" width="${base.width}" height="${base.height}" colorSpace="1-1-1 (Rec. 709)"/>\n`, assets = "";
    const used = new Set([...e.clips, ...e.overlays].map((x) => x.src));
    for (const s of sources) {
      if (!used.has(s.id)) continue;
      const own = frame(s.fps), still = !!s.picture, frames = Math.round(s.seconds * e.fps);
      formats += `    <format id="f-${safe(s.id)}"${still ? ' name="FFVideoFormatRateUndefined"' : ` frameDuration="${own.n}/${own.d}s"`} width="${s.width}" height="${s.height}"/>\n`;
      assets += `    <asset id="a-${safe(s.id)}" name="${safe(s.name)}" start="0s" duration="${still ? "0s" : t(frames)}" hasVideo="1" format="f-${safe(s.id)}"${s.sound ? ' hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"' : ""}><media-rep kind="original-media" src="${safe(fileAddress(s.picture || s.url))}"/></asset>\n`;
    }
    for (const s of sounds) assets += `    <asset id="s-${safe(s.id)}" name="${safe(e.sounds.find((x) => x.id === s.id)?.name ?? s.id)}" start="0s" duration="${t(Math.trunc(s.seconds * e.fps))}" hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"><media-rep kind="original-media" src="${safe(fileAddress(s.url))}"/></asset>\n`;
    if (e.texts.length) assets += '    <effect id="title" name="Basic Title" uid=".../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti"/>\n';

    const total = e.total, shape = base.width / base.height;
    let spine = "";
    for (const p of e.placed) {
      const c = p.clip, len = p.end - p.at, still = !!all.get(c.src)?.picture;
      // Everything hung on this clip is timed in the clip's own time, which here runs as the film does.
      const start = c.hold !== null || still ? 0 : Math.round(c.inF / c.rate), local = (f) => t(start + f - p.at);
      let inside = "", hung = "";
      if (c.hold !== null && !still) {
        inside += `<timeMap><timept time="0s" value="${t(c.inF)}" interp="linear"/><timept time="${t(len)}" value="${t(c.inF)}" interp="linear"/></timeMap>`;
      } else if (c.speed !== null && all.has(c.src)) {
        const frames = Math.trunc(all.get(c.src).seconds * e.fps);
        inside += `<timeMap><timept time="0s" value="0s" interp="smooth2"/><timept time="${t(Math.round(frames / c.rate))}" value="${t(frames)}" interp="smooth2"/></timeMap>`;
      }
      const z = c.zoom;
      if (z && z.scale > 1) {
        // Positions there are in hundredths of the height, from the middle.
        const half = (1 - 1 / z.scale) / 2, wide = base.width / Math.max(1, base.height) * 100;
        const x = Math.min(0.5 + half, Math.max(0.5 - half, z.x)), y = Math.min(0.5 + half, Math.max(0.5 - half, z.y));
        inside += `<adjust-transform scale="${round3(z.scale)} ${round3(z.scale)}" position="${round3((0.5 - x) * wide * z.scale)} ${round3((y - 0.5) * 100 * z.scale)}"/>`;
      }
      e.overlays.forEach((v, i) => {
        if (v.kind !== "media" || v.clip !== c.id) return;
        const at = e.anchorAt(v.clip, v.f), s = all.get(v.src);
        if (at === null || !s) return;
        const fit = Math.min(base.width / s.width, base.height / s.height), scale = v.w * base.width / (s.width * fit);
        const place = `<adjust-transform scale="${round3(scale)} ${round3(scale)}" position="${round3((v.x - 0.5) * 100 * shape)} ${round3((0.5 - v.y) * 100)}" rotation="${round3(-v.angle)}"/>` + (v.opacity < 1 ? `<adjust-blend amount="${round3(v.opacity)}"/>` : "");
        const kind = s.picture ? "video" : "asset-clip";
        hung += `\n          <${kind} ref="a-${safe(v.src)}" lane="${i + 1}" offset="${local(at)}" name="${safe(s.name)}" start="${s.picture ? "0s" : t(v.inF)}" duration="${t(Math.min(v.dur, total - at))}"${kind === "asset-clip" ? (v.db === null ? ' srcEnable="video"' : ' audioRole="effects"') : ""}>${place}</${kind}>`;
      });
      e.sounds.forEach((x, i) => {
        if (x.clip !== c.id) return;
        const at = e.anchorAt(x.clip, x.f);
        if (at === null || !sounds.some((s) => s.id === x.id)) return;
        hung += `\n          <asset-clip ref="s-${safe(x.id)}" lane="${-1 - i}" offset="${local(at)}" name="${safe(x.name)}" duration="${t(Math.min(x.dur, total - at))}" audioRole="${x.kind === "music" ? "music" : x.kind === "fx" ? "effects" : "dialogue"}"><adjust-volume amount="${round3(x.db)}dB"/></asset-clip>`;
      });
      e.texts.forEach((x, i) => {
        if (x.clip !== c.id) return;
        const at = e.anchorAt(x.clip, x.f);
        if (at === null) return;
        const size = (TEXT_LOOKS[x.style]?.size ?? 0.07) * (x.size ?? 1) * 1080, id = `text-${i}-style`;
        hung += `\n          <title ref="title" lane="${200 + i}" offset="${local(at)}" name="${safe(prefix(x.text, 40))}" duration="${t(Math.min(x.dur, total - at))}"><text><text-style ref="${id}">${safe(x.text)}</text-style></text><text-style-def id="${id}"><text-style font="Helvetica Neue" fontSize="${round3(size)}" bold="1" fontColor="1 1 1 1" alignment="center"/></text-style-def><adjust-transform position="${round3((x.x - 0.5) * 100 * shape)} ${round3((0.5 - x.y) * 100)}"/></title>`;
      });
      for (const m of markers) if (m.at >= p.at && m.at < p.end) hung += `\n          <marker start="${local(m.at)}" duration="${n}/${d}s" value="${safe(m.text)}"/>`;
      const label = safe(all.get(c.src)?.name ?? c.src), kind = still ? "video" : "asset-clip";
      spine += `\n        <${kind} ref="a-${safe(c.src)}" offset="${t(p.at)}" name="${label}" start="${t(start)}" duration="${t(len)}"${kind === "asset-clip" ? ` format="f-${safe(c.src)}" audioRole="dialogue"${c.hold !== null ? ' srcEnable="video"' : ""}` : ""}>${inside}${hung}\n        </${kind}>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
${formats}${assets}  </resources>
  <library><event name="Montart"><project name="${safe(name)}">
    <sequence format="r1" duration="${t(total)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k"><spine>${spine}
    </spine></sequence>
  </project></event></library>
</fcpxml>
`;
  },
};
