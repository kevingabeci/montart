// Every read of a file Montart did not just write goes through here: one open, one check on that
// open file, and a bounded read. Paths are plain strings of the system Montart runs on.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { EditError } from "./edl.js";

const WINDOWS = process.platform === "win32";
export const PROJECT_FILE_LIMIT = 1 << 26;

/**
 * Whether one part of a path is an ordinary name on Windows: not CON or NUL, which are devices whatever ends them,
 * no colon, which opens a hidden second stream, and no dot or space at the end, which Windows drops.
 */
export function plainName(name) {
  return !!name && !/[<>:"/\\|?*\0-\x1f]/.test(name) && !/[. ]$/.test(name) && !/^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3]) *(\.|$)/i.test(name);
}
/** A path Windows would take for a device, a pipe or a hidden stream. */
export function devicePath(p) {
  return /^[\\/]{2}[?.][\\/]/.test(p) || !p.replace(/^[a-z]:/i, "").split(/[\\/]+/).every((x) => !x || x === "." || x === ".." || plainName(x));
}

/** Opens a plain file of at most `limit` bytes. A link, a junction, a pipe, a device or a folder is refused. */
function openRegular(file, limit) {
  const name = path.basename(String(file)), closed = () => new EditError(`${name} cannot be opened`), wrong = () => new EditError(`${name} is not a project file Montart will read`);
  if (typeof file !== "string" || !path.isAbsolute(file) || file.includes("\0") || (WINDOWS && devicePath(file))) throw closed();
  const C = fs.constants;
  let fd;
  try {
    // Windows cannot be told to refuse a link while opening, so the name is looked at first and compared with what was opened.
    const seen = fs.lstatSync(file, { bigint: true });
    if (seen.isSymbolicLink()) throw closed();
    if (!seen.isFile()) throw wrong();
    fd = fs.openSync(file, C.O_RDONLY | (C.O_NOFOLLOW ?? 0) | (C.O_NONBLOCK ?? 0));
    const info = fs.fstatSync(fd, { bigint: true });
    if (!info.isFile() || info.size > BigInt(limit) || info.ino !== seen.ino || info.dev !== seen.dev) throw wrong();
    return { fd, size: Number(info.size) };
  } catch (e) {
    if (fd !== undefined) fs.closeSync(fd);
    throw e instanceof EditError ? e : closed();
  }
}

/** The bytes of a small file. */
export function readSmall(file, limit = PROJECT_FILE_LIMIT) {
  const { fd, size } = openRegular(file, limit);
  try {
    // One byte more than it said it has, so a file that grows meanwhile is noticed.
    let out = Buffer.allocUnsafe(Math.min(size, limit) + 1), n = 0;
    for (;;) {
      const got = fs.readSync(fd, out, n, out.length - n, null);
      if (got === 0) return new Uint8Array(out.buffer, out.byteOffset, n);
      n += got;
      if (n > limit) break;
      if (n === out.length) out = Buffer.concat([out], Math.min(limit + 1, n * 2 + 1024));
    }
  } catch { /* said below */ } finally { fs.closeSync(fd); }
  throw new EditError(`${path.basename(file)} is not a project file Montart will read`);
}

/** The same checks for a file too large to copy into memory: { length, bytes(from, to), close() }. */
export function mapRegular(file, limit) {
  const { fd, size } = openRegular(file, limit);
  if (!size) { fs.closeSync(fd); throw new EditError(`${path.basename(file)} cannot be read`); }
  let open = true;
  return {
    length: size,
    bytes(from, to) {
      const out = Buffer.alloc(Math.max(0, Math.min(to, size) - from));
      let n = 0;
      while (n < out.length) { const got = fs.readSync(fd, out, n, out.length - n, from + n); if (!got) break; n += got; }
      return out.subarray(0, n);
    },
    close() { if (open) { open = false; fs.closeSync(fd); } },
  };
}

function real(p) {
  // The native one also gives true letter case and long names; some network and memory drives only know the other.
  try { return fs.realpathSync.native(p); } catch { /* the slower way */ }
  try { return fs.realpathSync(p); } catch { return null; }
}
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

/**
 * Where `file` really leads once every link and junction is followed, or null when that is outside `folder`.
 * Parts that do not exist yet are kept as written.
 */
export function resolved(file, folder) {
  if (typeof file !== "string" || file.includes("\0") || (WINDOWS && devicePath(file))) return null;
  let there = path.resolve(file);
  const rest = [];
  while (!exists(there) && path.dirname(there) !== there) { rest.unshift(path.basename(there)); there = path.dirname(there); }
  const root = real(folder), at = real(there);
  if (root === null || at === null || !(at === root || at.startsWith(root.endsWith(path.sep) ? root : root + path.sep))) return null;
  return path.join(at, ...rest);
}

export const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
/** Virus scanners and indexers hold a new file for a moment, and Windows then refuses to rename or remove it. */
export function patiently(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) { if (!WINDOWS || !BUSY.has(e.code) || i >= 12) throw e; pause(5 * (i + 1)); }
  }
}

/** Writes a file whole or not at all, over the one that is there. Makes the folders it lies in. */
export function writeAtomic(data, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = path.join(path.dirname(file), `.${path.basename(file).slice(0, 80)}.${randomBytes(6).toString("hex")}.part`);
  try {
    const fd = fs.openSync(part, "wx", 0o644);
    try {
      for (let n = 0; n < data.length;) n += fs.writeSync(fd, data, n);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    patiently(() => fs.renameSync(part, file));
  } catch (e) {
    try { patiently(() => fs.rmSync(part, { force: true })); } catch { /* the first trouble matters more */ }
    throw e;
  }
}
