// Reading and writing JSON exactly as the Mac app does, so a file looks the same whichever of the two wrote it.
// A JSON value is a plain JavaScript value; a missing key is `undefined`, a null is `null`.

export class ParseError extends Error { constructor(at) { super(`this is not JSON (at ${at})`); this.name = "ParseError"; this.at = at; } }

export const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
/** A key of a JSON object, or undefined. Never something inherited. */
export const get = (o, k) => (isObject(o) && Object.hasOwn(o, k) ? o[k] : undefined);
/** Sets a key whatever its name is; `undefined` takes it away. */
export function put(o, k, v) {
  if (v === undefined) delete o[k];
  else if (k === "__proto__") Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true });
  else o[k] = v;
  return o;
}
export const string = (v) => (typeof v === "string" ? v : undefined);
export const double = (v) => (typeof v === "number" ? v : undefined);
export const bool = (v) => (typeof v === "boolean" ? v : undefined);
export const array = (v) => (Array.isArray(v) ? v : undefined);
export const intValue = (v) => (typeof v === "number" && Math.abs(v) < 1e15 ? Math.sign(v) * Math.round(Math.abs(v)) + 0 : undefined);
export function equal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (!isObject(a) || !isObject(b)) return false;
  const k = Object.keys(a);
  return k.length === Object.keys(b).length && k.every((x) => Object.hasOwn(b, x) && equal(a[x], b[x]));
}

/** A number as Swift prints a Double: 30.0, 0.5, 1e-05. */
export function describe(n) {
  if (!Number.isFinite(n)) return Number.isNaN(n) ? "nan" : n < 0 ? "-inf" : "inf";
  if (n === 0) return Object.is(n, -0) ? "-0.0" : "0.0";
  const a = Math.abs(n);
  if (a >= 1e-4 && a <= 2 ** 53) { const s = String(n); return s.includes(".") ? s : s + ".0"; }
  const [m, e] = n.toExponential().split("e"), d = e.slice(1);
  return `${m}e${e[0]}${d.length < 2 ? "0" + d : d}`;
}
const number = (n) => (!Number.isFinite(n) ? "null" : Number.isInteger(n) && Math.abs(n) < 1e15 ? String(n) : describe(n));

function write(v, d, out) {
  if (typeof v?.toJSON === "function") v = v.toJSON();
  if (v === null || v === undefined) out.push("null");
  else if (typeof v === "number") out.push(number(v));
  else if (typeof v === "string") out.push(JSON.stringify(v.toWellFormed()));
  else if (typeof v === "boolean") out.push(v ? "true" : "false");
  else if (Array.isArray(v) || ArrayBuffer.isView(v)) {
    if (!v.length) { out.push("[]"); return; }
    const nl = d === null ? "" : "\n" + "  ".repeat(d + 1);
    for (let i = 0; i < v.length; i++) { out.push(i ? "," : "[", nl); write(v[i], d === null ? null : d + 1, out); }
    out.push(d === null ? "]" : "\n" + "  ".repeat(d) + "]");
  } else if (typeof v === "object") {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined);
    if (!keys.length) { out.push("{}"); return; }
    const nl = d === null ? "" : "\n" + "  ".repeat(d + 1);
    keys.forEach((k, i) => { out.push(i ? "," : "{", nl, JSON.stringify(k.toWellFormed()), d === null ? ":" : ": "); write(v[k], d === null ? null : d + 1, out); });
    out.push(d === null ? "}" : "\n" + "  ".repeat(d) + "}");
  } else throw new TypeError("not a JSON value");
}
/** The value as text, without the line end a file has. */
export function plain(v, pretty = false) { const out = []; write(v, pretty ? 0 : null, out); return out.join(""); }
/** The bytes of a file: Swift's `value.data(pretty:)`. */
export const data = (v, pretty = true) => new TextEncoder().encode(plain(v, pretty) + "\n");

const NUMBER = /[-+.eE0-9]*/y, GOOD = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/, RUN = /[^"\\]*/y, SPACE = /[ \n\r\t]*/y;

/** Reads bytes or text. Throws ParseError. */
export function parse(input) {
  const s = typeof input === "string" ? input : new TextDecoder().decode(input);
  let i = 0;
  const fail = (at = i) => { throw new ParseError(at); };
  const run = (re) => { re.lastIndex = i; const m = re.exec(s)[0]; i += m.length; return m; };
  const peek = (c) => { run(SPACE); if (s[i] === c) { i++; return true; } return false; };
  const eat = (c) => { if (!peek(c)) fail(); };
  const word = (w, v) => { if (!s.startsWith(w, i)) fail(); i += w.length; return v; };
  const hex4 = () => { const h = s.slice(i, i + 4); if (!/^[0-9a-fA-F]{4}$/.test(h)) fail(); i += 4; return parseInt(h, 16); };
  function text() {
    if (s[i] !== '"') fail();
    i++;
    let out = "";
    for (;;) {
      out += run(RUN);
      if (i >= s.length) fail();
      if (s[i++] === '"') return out;
      if (i >= s.length) fail();
      const e = s[i++];
      if (e === "n") out += "\n"; else if (e === "r") out += "\r"; else if (e === "t") out += "\t";
      else if (e === "b") out += "\b"; else if (e === "f") out += "\f";
      else if (e === "u") {
        // A pair is joined only with a real second half; a lone half becomes U+FFFD.
        const u = hex4();
        if (u >= 0xd800 && u < 0xdc00 && s[i] === "\\" && s[i + 1] === "u") {
          const back = i;
          i += 2;
          const lo = hex4();
          if (lo >= 0xdc00 && lo <= 0xdfff) out += String.fromCharCode(u, lo); else { i = back; out += "\ufffd"; }
        } else out += u >= 0xd800 && u <= 0xdfff ? "\ufffd" : String.fromCharCode(u);
      } else out += e;
    }
  }
  function value(depth) {
    run(SPACE);
    if (i >= s.length || depth >= 200) fail();
    switch (s[i]) {
      case "{": {
        i++;
        const o = {};
        if (peek("}")) return o;
        do {
          run(SPACE);
          const k = text();
          eat(":");
          const v = value(depth + 1);
          if (!Object.hasOwn(o, k)) put(o, k, v); // the first of two counts, as on the Mac
        } while (peek(","));
        eat("}");
        return o;
      }
      case "[": {
        i++;
        const a = [];
        if (peek("]")) return a;
        do a.push(value(depth + 1)); while (peek(","));
        eat("]");
        return a;
      }
      case '"': return text();
      case "t": return word("true", true);
      case "f": return word("false", false);
      case "n": return word("null", null);
      default: { const at = i, n = run(NUMBER); if (!GOOD.test(n)) fail(at); return Number(n); }
    }
  }
  const v = value(0);
  run(SPACE);
  if (i !== s.length) fail();
  return v;
}
