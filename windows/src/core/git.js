// Reads version tags of a project folder straight from its .git directory. Only the import of a
// web version's folder uses this; Montart's own projects never touch Git. Git need not be installed,
// and nothing here ever writes. The files are not ours, so every size and offset is checked and a
// damaged file reads as "not there".
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { LAYERS } from "./edl.js";
import { PROJECT_FILE_LIMIT, devicePath, mapRegular, readSmall, resolved } from "./files.js";
import { get, parse, string } from "./json.js";
import { trimAll } from "./text.js";

const text = (b) => new TextDecoder().decode(b);
const be32 = (b, o) => (o >= 0 && o + 4 <= b.length ? b[o] * 0x1000000 + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3] : 0);
const names = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };

export class GitReader {
  /** Larger objects than this are refused. */
  static cap = 1 << 26;
  #packs = [];

  constructor(folder) {
    this.folder = folder;
    this.git = path.join(folder, ".git");
    const dir = path.join(this.git, "objects", "pack");
    for (const n of names(dir).filter((x) => x.endsWith(".idx")).sort().slice(0, 64)) {
      const idx = this.#contents(path.join(dir, n)), at = resolved(path.join(dir, n.slice(0, -3) + "pack"), folder);
      if (idx && at) try { this.#packs.push({ idx, pack: mapRegular(at, 2 ** 32) }); } catch { /* not there */ }
    }
  }
  /** Lets go of the pack files, so that Git may replace them. */
  close() { for (const p of this.#packs) p.pack.close(); this.#packs = []; }

  /** A file of the repository, read only if it really lies inside the project folder. */
  #contents(file, limit = PROJECT_FILE_LIMIT) {
    const at = resolved(file, this.folder);
    try { return at && readSmall(at, limit); } catch { return null; }
  }

  /** Map of tag name to object name. */
  tags() {
    const out = new Map(), packed = this.#contents(path.join(this.git, "packed-refs"));
    for (const line of packed ? text(packed).split(/\r?\n/) : []) {
      const p = line.split(" ").filter(Boolean);
      if (p.length === 2 && p[1].startsWith("refs/tags/")) out.set(p[1].slice(10), p[0]);
    }
    const dir = path.join(this.git, "refs", "tags");
    for (const n of names(dir)) { const d = this.#contents(path.join(dir, n), 200); if (d) out.set(n, trimAll(text(d))); }
    return out;
  }

  static inflate(input, limit = GitReader.cap) {
    try { const out = zlib.inflateSync(input, { maxOutputLength: Math.max(1, limit) }); return out.length <= limit ? out : null; } catch { return null; }
  }

  /** { type, body } of an object, or null; type is commit, tree, blob or tag. */
  object(sha, depth = 0) {
    // Only hex names, so a file cannot point the path anywhere else.
    if (!/^[0-9a-f]{40}$/.test(sha) || depth >= 60) return null;
    const z = this.#contents(path.join(this.git, "objects", sha.slice(0, 2), sha.slice(2))), d = z && GitReader.inflate(z), nul = d ? d.indexOf(0) : -1;
    if (nul >= 0) return { type: text(d.subarray(0, nul)).split(" ").filter(Boolean)[0] ?? "", body: d.subarray(nul + 1) };
    const id = Buffer.from(sha, "hex");
    for (const p of this.#packs) {
      const off = this.offset(p.idx, id);
      if (off !== null) return this.packed(p.pack, off, depth);
    }
    return null;
  }

  /** Where an object sits in its pack, from a version 2 index. */
  offset(idx, id) {
    // header, 256 fanout counts, two trailing checksums
    if (id.length !== 20 || idx.length < 8 + 1024 + 40 || be32(idx, 0) !== 0xff744f63 || be32(idx, 4) !== 2) return null;
    let last = 0;
    for (let i = 0; i < 256; i++) { const n = be32(idx, 8 + i * 4); if (n < last) return null; last = n; }
    const count = last, names = 8 + 1024;
    // name, checksum and offset of each object
    if (count > Math.floor((idx.length - names - 40) / 28)) return null;
    let lo = id[0] === 0 ? 0 : be32(idx, 8 + (id[0] - 1) * 4), hi = be32(idx, 8 + id[0] * 4);
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2), at = names + mid * 20, order = Buffer.compare(Uint8Array.from(idx.slice(at, at + 20)), id);
      if (order === 0) {
        const small = be32(idx, names + count * 24 + mid * 4);
        if (small < 0x80000000) return small;
        const big = names + count * 28 + (small - 0x80000000) * 8;
        if (big + 8 > idx.length - 40) return null;
        const off = be32(idx, big) * 2 ** 32 + be32(idx, big + 4);
        return Number.isSafeInteger(off) ? off : null;
      }
      if (order < 0) lo = mid + 1; else hi = mid;
    }
    return null;
  }

  /** `pack` is bytes, or a file opened with mapRegular. */
  packed(pack, off, depth) {
    if (depth >= 60 || !(off >= 12) || off >= pack.length) return null;
    const bytes = (a, b) => (pack.bytes ? pack.bytes(a, b) : pack.subarray(a, Math.min(b, pack.length)));
    // A size takes at most 9 bytes, the base after it at most 20; endless ones are refused before that runs out.
    const head = bytes(off, off + 64);
    let o = 0;
    const byte = () => head[o++] ?? 0;
    let c = byte(), size = c & 15, shift = 4, base = null;
    const type = (c >> 4) & 7;
    while (c & 0x80) {
      if (shift > 49) return null;
      c = byte(); size += (c & 0x7f) * 2 ** shift; shift += 7;
    }
    if (size > GitReader.cap) return null;
    if (type === 6) {
      c = byte();
      let back = c & 0x7f;
      while (c & 0x80) {
        if (back > off) return null;
        c = byte(); back = (back + 1) * 128 + (c & 0x7f);
      }
      if (back <= 0 || back > off) return null;
      base = this.packed(pack, off - back, depth + 1);
      if (!base) return null;
    } else if (type === 7) {
      base = this.object(Buffer.from(Array.from({ length: 20 }, byte)).toString("hex"), depth + 1);
      if (!base) return null;
    } else if (type < 1 || type > 4) return null;
    const start = off + o, end = Math.min(pack.length, start + size + Math.floor(size / 1000) + 1024);
    if (start >= end) return null;
    const data = GitReader.inflate(bytes(start, end), size);
    if (!data || data.length !== size) return null;
    if (base) { const body = GitReader.delta(base.body, data); return body && { type: base.type, body }; }
    return { type: ["", "commit", "tree", "blob", "tag"][type], body: data };
  }

  static delta(b, x) {
    let i = 0;
    const varint = () => {
      for (let v = 0, s = 0; i < x.length && s <= 49; s += 7) {
        const c = x[i++];
        v += (c & 0x7f) * 2 ** s;
        if (!(c & 0x80)) return v;
      }
      return null;
    };
    if (varint() !== b.length) return null;
    const size = varint();
    if (size === null || size > GitReader.cap) return null;
    const out = new Uint8Array(size);
    let n = 0;
    while (i < x.length) {
      const c = x[i++];
      if (c & 0x80) {
        let off = 0, len = 0;
        for (let k = 0; k < 4; k++) if (c & (1 << k)) { if (i >= x.length) return null; off += x[i++] * 2 ** (8 * k); }
        for (let k = 0; k < 3; k++) if (c & (16 << k)) { if (i >= x.length) return null; len += x[i++] * 2 ** (8 * k); }
        if (len === 0) len = 0x10000;
        if (off + len > b.length || n + len > size) return null;
        out.set(b.subarray(off, off + len), n); n += len;
      } else {
        if (c === 0 || i + c > x.length || n + c > size) return null;
        out.set(x.subarray(i, i + c), n); n += c; i += c;
      }
    }
    return n === size ? out : null;
  }

  /** The bytes of a file as a commit or tag has it; `parts` is its path as a list of names. */
  file(parts, sha) {
    const hash = (body, key) => text(body).split("\n").find((l) => l.startsWith(key + " "))?.slice(key.length + 1) ?? "";
    let o = this.object(sha);
    if (o?.type === "tag") o = this.object(hash(o.body, "object"));
    if (o?.type !== "commit") return null;
    let next = hash(o.body, "tree");
    for (const name of parts) {
      const tree = this.object(next);
      next = tree && entry(tree.body, name);
      if (!next) return null;
    }
    return this.object(next)?.body ?? null;
  }
}

function entry(b, name) {
  for (let i = 0; i < b.length;) {
    const sp = b.indexOf(32, i), nul = sp < 0 ? -1 : b.indexOf(0, sp);
    if (nul < 0 || nul + 21 > b.length) return null;
    if (text(b.subarray(sp + 1, nul)) === name) return Buffer.from(b.subarray(nul + 1, nul + 21)).toString("hex");
    i = nul + 21;
  }
  return null;
}

/** Whether a path from a project's own files stays below the folder, read as either system would. */
export function staysBelow(rel) {
  return !/^[\\/]/.test(rel) && !/^[a-z]:/i.test(rel) && !rel.split(/[\\/]/).includes("..") && !(process.platform === "win32" && devicePath(rel));
}

/** Versions are the tags v1, v2 and so on; each holds .v2/commit.json and .v2/assets.json. */
export function versions(folder) {
  const reader = new GitReader(folder);
  try {
    const tags = reader.tags(), order = (id) => Number(id.slice(1));
    const ids = [...tags.keys()].filter((t) => /^v[0-9]+$/.test(t)).sort((a, b) => order(a) - order(b)).slice(-200);
    const json = (name, sha) => { const d = reader.file([".v2", name], sha); try { return d ? parse(d) : {}; } catch { return {}; } };
    const below = (...rel) => { const u = path.join(folder, ...rel); return fs.existsSync(u) ? resolved(u, folder) : null; };
    const object = (sha) => (typeof sha === "string" && /^[0-9a-f]{3,}$/i.test(sha) ? below(".v2", "objects", sha.slice(0, 2), sha.slice(2)) : null);
    const inside = (rel) => (staysBelow(rel) ? below(rel) : null);
    return ids.map((id, n) => {
      const commit = json("commit.json", tags.get(id)), assets = json("assets.json", tags.get(id)), newest = n === ids.length - 1;
      const render = string(get(commit, "render")) ?? "out/final.mp4", asset = (name) => object(get(get(assets, name), "sha256"));
      return {
        id, message: string(get(commit, "message")) ?? id, savedAt: string(get(commit, "saved_at")) ?? null,
        video: asset(render) ?? (newest ? inside(render) : null),
        timeline: asset("out/timeline.json") ?? (newest ? inside("out/timeline.json") : null),
      };
    });
  } finally { reader.close(); }
}
export function stems(folder, version) {
  const out = {};
  if (!staysBelow(String(version))) return out;
  for (const l of LAYERS) {
    const u = path.join(folder, "out", "stems", String(version), `${l}.m4a`), r = fs.existsSync(u) ? resolved(u, folder) : null;
    if (r) out[l] = r;
  }
  return out;
}
