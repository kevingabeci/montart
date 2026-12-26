// Where a project's notes, edits and words live. Both kinds of project hold the same JSON shapes,
// so the rules above them are written once.
//
// A store has `read(part)` -> value or undefined, `write(part, value)` and `locked(fn)`, which holds off other
// writers while `fn` reads and writes. What `read` gives must not be changed in place.
import fs from "node:fs";
import path from "node:path";
import { EditError } from "./edl.js";
import { readSmall, writeAtomic } from "./files.js";
import { data, get, intValue, parse } from "./json.js";

export { writeAtomic } from "./files.js";
export { stamp } from "./text.js";

/** A part is its key as text, so it crosses the bridge as it is: "comments", "extra", "edit", "media", "words-v1". */
export const Part = Object.freeze({ comments: "comments", extra: "extra", edit: "edit", media: "media", words: (v) => `words-${v}` });
/** The part itself, or an error for anything that is not one. */
export function checkedPart(part) {
  if (typeof part === "string" && (["comments", "extra", "edit", "media"].includes(part) || part.startsWith("words-"))) return part;
  throw new EditError("a project has no such part");
}

/** Montart's own project document: one JSON file in a .montartproj folder. */
export class DocumentStore {
  constructor(url) {
    /** The folder. */
    this.url = url;
    this.file = path.join(url, "project.json");
    if (fs.existsSync(this.file)) {
      this.root = parse(readSmall(this.file));
      if (intValue(get(this.root, "schema")) !== 1) throw new EditError("this project was made by a newer Montart");
    } else this.root = { schema: 1, parts: {} };
  }
  read(part) { return get(get(this.root, "parts"), checkedPart(part)); }
  write(part, value) {
    this.root = { ...this.root, parts: { ...get(this.root, "parts"), [checkedPart(part)]: value } };
    this.#save();
  }
  /** A value beside the parts, such as the name. `undefined` takes it away. */
  set(key, value) {
    const { [key]: _, ...rest } = this.root;
    this.root = value === undefined ? rest : { ...this.root, [key]: value };
    this.#save();
  }
  #save() { writeAtomic(data(this.root), this.file); }
  locked(fn) { return fn(); }
}
