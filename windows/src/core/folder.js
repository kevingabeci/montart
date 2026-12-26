// A project folder made by the web version. Same files, same shapes, written whole, copied aside first.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { EditError } from "./edl.js";
import { patiently, pause, readSmall, resolved, writeAtomic } from "./files.js";
import { stems, versions } from "./git.js";
import { data, parse } from "./json.js";
import { checkedPart } from "./store.js";

const FILES = { comments: ".v2/comments/comments.json", extra: ".kgr/extra.json", edit: ".kgr/edit.json", media: ".kgr/media.json" };

export class FolderStore {
  #lastEditBackup = -Infinity;
  #held = false;
  constructor(folder, backups) { this.folder = folder; this.backups = backups; }

  static isProject(folder) { return fs.statSync(path.join(folder, ".v2"), { throwIfNoEntry: false })?.isDirectory() ?? false; }

  /** Where a part lies. */
  url(part) {
    if (Object.hasOwn(FILES, checkedPart(part))) return path.join(this.folder, FILES[part]);
    const v = part.slice("words-".length);
    if (!/^[vm][0-9]+$/.test(v)) throw new EditError("a version looks like v3");
    return path.join(this.folder, "out", "words", `${v}.json`);
  }
  /** A link or junction is followed only while it stays inside the project folder. */
  #safe(u) {
    const r = resolved(u, this.folder);
    if (r === null) throw new EditError(`${path.basename(u)} leads outside the project folder`);
    return r;
  }
  read(part) {
    const u = this.url(part);
    return fs.existsSync(u) ? parse(readSmall(this.#safe(u))) : undefined;
  }
  write(part, value) {
    const u = this.#safe(this.url(part));
    // The undo history covers the minutes between edit copies.
    if (part !== "edit" || performance.now() - this.#lastEditBackup > 300_000) {
      this.#backup(u, part);
      if (part === "edit") this.#lastEditBackup = performance.now();
    }
    if (part === "extra" || part === "edit" || part === "media") {
      const ignore = path.join(this.folder, ".kgr", ".gitignore");
      if (!fs.existsSync(ignore)) writeAtomic(Buffer.from("*\n"), this.#safe(ignore));
    }
    writeAtomic(data(value, part !== "edit"), u);
  }
  #backup(file, prefix) {
    if (!fs.existsSync(file)) return;
    fs.mkdirSync(this.backups, { recursive: true });
    const time = (Date.now() / 1000).toFixed(3).padStart(17, "0");
    patiently(() => fs.copyFileSync(file, path.join(this.backups, `${prefix}-${time}-${randomBytes(2).toString("hex").toUpperCase()}.json`)));
    const all = fs.readdirSync(this.backups).filter((n) => n.startsWith(prefix + "-")).sort();
    for (const n of all.slice(0, -30)) patiently(() => fs.rmSync(path.join(this.backups, n), { force: true }));
  }
  /** The same lock file the web version uses around the edit list. `fn` must do its work at once, not later. */
  locked(fn) {
    if (this.#held) return fn();
    const lock = path.join(this.folder, ".kgr", "edit.lock");
    // Reading a folder that has never been written must not create anything.
    if (!fs.existsSync(path.dirname(lock))) return fn();
    this.#safe(path.dirname(lock));
    let fd = null;
    for (let i = 0; i < 300 && fd === null; i++) {
      // On Windows a lock file being removed says "not allowed" for a moment; that too is waited for.
      try { fd = fs.openSync(lock, "wx", 0o644); } catch {
        try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.unlinkSync(lock); } catch { /* gone, or still in use */ }
        pause(10);
      }
    }
    if (fd === null) throw new EditError("another program is writing this project; try again");
    this.#held = true;
    try { return fn(); } finally {
      this.#held = false;
      // Closed first: Windows keeps the name taken while a file is open.
      fs.closeSync(fd);
      try { patiently(() => fs.unlinkSync(lock)); } catch { /* it grows old and the next writer removes it */ }
    }
  }
  /** Versions are the tags v1, v2 and so on: [{ id, message, savedAt, video, timeline }]. See git.js. */
  versions() { return versions(this.folder); }
  /** The sound layers of a version, by layer: { voice: path }. */
  stems(version) { return stems(this.folder, version); }
}
