// ASCII DXF reader. Turns a DXF file into a neutral 2D Drawing (see types.ts): model space only, blocks expanded,
// curves flattened, colours and line weights resolved. Runs anywhere (worker, Node tests); touches no DOM.

import { aciToRgb } from "./aci";
import {
  IDENTITY, type Mat, apply, applyAll, arcPoints, bulgePoints, ellipsePoints, mul, ocsMatrix, rotate, scale, splinePoints, translate,
} from "./geom";
import { mtextPlain, plainText } from "./text";
import { type Bounds, type Drawing, DxfError, type Layer, type Prim, type TextPrim } from "./types";

export const MAX_BYTES = 150 * 1024 * 1024;
const MAX_PRIMS = 1_500_000;
const MAX_VISITS = 6_000_000;
const MAX_DEPTH = 16;
const MAX_ARRAY = 10_000;
const DEG = Math.PI / 180;
const BINARY_SENTINEL = "AutoCAD Binary DXF\r\n\x1a\x00";

/** $INSUNITS code → millimetres per unit and a plain name. */
const UNITS: Record<number, [number, string]> = {
  1: [25.4, "inches"], 2: [304.8, "feet"], 3: [1_609_344, "miles"], 4: [1, "millimetres"], 5: [10, "centimetres"],
  6: [1000, "metres"], 7: [1e6, "kilometres"], 8: [2.54e-5, "microinches"], 9: [0.0254, "mils"], 10: [914.4, "yards"],
  11: [1e-7, "ångströms"], 12: [1e-6, "nanometres"], 13: [1e-3, "microns"], 14: [100, "decimetres"], 15: [1e4, "decametres"],
  16: [1e5, "hectometres"], 17: [1e12, "gigametres"], 18: [1.495978707e14, "astronomical units"], 19: [9.4607304725808e18, "light years"],
  20: [3.0856775814913675e19, "parsecs"], 21: [1_200_000 / 3937, "US survey feet"],
};

/** Old (pre-2007) files name their code page; TextDecoder labels for the common ones. */
const CODEPAGES: Record<string, string> = {
  ANSI_1250: "windows-1250", ANSI_1251: "windows-1251", ANSI_1252: "windows-1252", ANSI_1253: "windows-1253",
  ANSI_1254: "windows-1254", ANSI_1255: "windows-1255", ANSI_1256: "windows-1256", ANSI_1257: "windows-1257",
  ANSI_1258: "windows-1258", ANSI_874: "windows-874", ANSI_932: "shift_jis", ANSI_936: "gbk", ANSI_949: "euc-kr",
  ANSI_950: "big5", DOS932: "shift_jis",
};

/** Things MossPDF reads past without drawing, with words for the warning. */
const LEFT_OUT: Record<string, [string, string]> = {
  IMAGE: ["image", "images"], WIPEOUT: ["wipeout (masking area)", "wipeouts (masking areas)"],
  "3DSOLID": ["3D solid", "3D solids"], BODY: ["3D body", "3D bodies"], REGION: ["region", "regions"],
  SURFACE: ["surface", "surfaces"], PLANESURFACE: ["surface", "surfaces"], EXTRUDEDSURFACE: ["surface", "surfaces"],
  LOFTEDSURFACE: ["surface", "surfaces"], REVOLVEDSURFACE: ["surface", "surfaces"], SWEPTSURFACE: ["surface", "surfaces"],
  NURBSURFACE: ["surface", "surfaces"], MESH: ["3D mesh", "3D meshes"], POLYMESH: ["3D mesh", "3D meshes"],
  MLINE: ["multiline", "multilines"], MULTILEADER: ["multileader", "multileaders"], MLEADER: ["multileader", "multileaders"],
  XLINE: ["construction line", "construction lines"], RAY: ["ray", "rays"],
  OLE2FRAME: ["embedded object", "embedded objects"], OLEFRAME: ["embedded object", "embedded objects"],
  PDFUNDERLAY: ["underlay", "underlays"], DWFUNDERLAY: ["underlay", "underlays"], DGNUNDERLAY: ["underlay", "underlays"],
  HELIX: ["helix", "helices"], TOLERANCE: ["tolerance frame", "tolerance frames"], SHAPE: ["shape", "shapes"],
  ACAD_PROXY_ENTITY: ["proxy object", "proxy objects"], ARCALIGNEDTEXT: ["arc-aligned text", "arc-aligned texts"],
  RTEXT: ["remote text", "remote texts"], OTHER: ["other object", "other objects"],
};
/** Read past silently: not drawn in a plotted model space anyway. */
const QUIET = new Set(["VIEWPORT", "LIGHT", "SUN", "SECTION", "CAMERA", "ENDBLK", "SEQEND", "VERTEX", "ATTRIB"]);

/** One entity: its type and the token range of its group codes (after the 0 / type pair). */
interface Raw { t: string; s: number; e: number; kids?: Raw[] }
interface Block { name: string; bx: number; by: number; xref: boolean; ents: Raw[] }
interface TableLayer { name: string; color: number; off: boolean; noPlot: boolean; lw?: number }
/** What an entity inherits from the INSERT it sits in: BYBLOCK colour and weight, and layer "0" → the insert's layer. */
interface Ctx { m: Mat; layer: string; color: number; lw: number; depth: number }
interface Props { layer: string; color: number; lw: number }

const startsWith = (b: Uint8Array, s: string) => {
  if (b.length < s.length) return false;
  for (let i = 0; i < s.length; i++) if (b[i] !== s.charCodeAt(i)) return false;
  return true;
};

function decodeText(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 262_144));
  const ver = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*(AC\d{4})/.exec(head)?.[1];
  const page = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*([^\r\n]*)/.exec(head)?.[1]?.trim().toUpperCase();
  const utf8First = !ver || ver >= "AC1021";
  if (utf8First) {
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* fall through */ }
  }
  const label = (page && CODEPAGES[page]) || "windows-1252";
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/** Reads an ASCII DXF. Throws DxfError for anything it can't read; never anything else. */
export function readDxf(bytes: Uint8Array): Drawing {
  if (bytes.length === 0) throw new DxfError("empty", "The file is empty.");
  if (bytes.length > MAX_BYTES) {
    throw new DxfError("too-big", `The file is ${Math.round(bytes.length / 1048576)} MB. MossPDF reads DXF files up to ${MAX_BYTES / 1048576} MB.`);
  }
  if (startsWith(bytes, BINARY_SENTINEL)) {
    throw new DxfError("binary", "This is a binary DXF. Open it in your CAD app, save it again as a text (ASCII) DXF, and try that file.");
  }
  const text = decodeText(bytes);
  if (!text.trim()) throw new DxfError("empty", "The file is empty.");
  return new DxfReader(text).read();
}

class DxfReader {
  private c: Int32Array;
  private v: string[];
  private n: number;
  /** 1-based line where reading stopped because the file was damaged, or 0. */
  private badLine = 0;
  private hdr = new Map<string, string>();
  private tLayers = new Map<string, TableLayer>();
  private layerOrder: string[] = [];
  private blocks = new Map<string, Block>();
  private model: Raw[] = [];
  private sawEntities = false;

  private prims: Prim[] = [];
  private used = new Map<string, Layer>();
  private bounds: Bounds | null = null;
  private counts: Record<string, number> = {};
  private leftOut = new Map<string, Set<Raw>>();
  private missing = new Set<string>();
  private xrefs = new Set<string>();
  private patterned = new Set<Raw>();
  private emptyDims = new Set<Raw>();
  private paper = 0;
  private tooDeep = false;
  private capped = false;
  private bigArray = false;
  private visits = 0;
  private defaultLw = 0.25;
  private textSize = 2.5;

  constructor(text: string) {
    // One pass over the text: code line, value line, code line... Strings are kept only for values.
    let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    const len = text.length;
    let c = new Int32Array(Math.max(16, Math.min(1 << 22, (len / 12) | 0)));
    const v: string[] = [];
    let k = 0, lineNo = 0;
    const nextLine = (): string | null => {
      if (pos >= len) return null;
      let e = text.indexOf("\n", pos);
      if (e < 0) e = len;
      let end = e;
      if (end > pos && text.charCodeAt(end - 1) === 13) end--;
      const line = text.slice(pos, end);
      pos = e + 1;
      lineNo++;
      return line;
    };
    for (;;) {
      const cl = nextLine();
      if (cl === null) break;
      const code = parseCode(cl);
      if (code === null) {
        if (cl.trim() === "" && text.slice(pos).trim() === "") break; // blank lines at the end
        this.badLine = lineNo;
        break;
      }
      const val = nextLine();
      if (val === null) { this.badLine = lineNo; break; }
      if (k === c.length) { const g = new Int32Array(c.length * 2); g.set(c); c = g; }
      c[k] = code;
      v.push(val);
      k++;
    }
    this.c = c;
    this.v = v;
    this.n = k;
    const first = k > 0 ? this.v[0].trim() : "";
    if (k === 0 || !((this.c[0] === 0 && first === "SECTION") || this.c[0] === 999)) {
      throw new DxfError("not-dxf", "This doesn't look like a DXF file. MossPDF reads text (ASCII) DXF files saved from a CAD app.");
    }
  }

  // ---- value helpers -------------------------------------------------------------------------------------

  private str(r: Raw, code: number, def = ""): string {
    for (let i = r.s; i < r.e; i++) if (this.c[i] === code) return this.v[i];
    return def;
  }
  private num(r: Raw, code: number, def = 0): number {
    for (let i = r.s; i < r.e; i++) {
      if (this.c[i] === code) { const x = parseFloat(this.v[i]); return Number.isFinite(x) ? x : def; }
    }
    return def;
  }
  private has(r: Raw, code: number): boolean {
    for (let i = r.s; i < r.e; i++) if (this.c[i] === code) return true;
    return false;
  }
  private f(i: number, def = 0): number {
    const x = parseFloat(this.v[i]);
    return Number.isFinite(x) ? x : def;
  }
  private int(i: number, def = 0): number {
    const x = parseInt(this.v[i], 10);
    return Number.isFinite(x) ? x : def;
  }
  private type(i: number) { return this.v[i].trim().toUpperCase(); }
  private ocs(r: Raw, elevCode: number): Mat {
    return ocsMatrix(this.num(r, 210, 0), this.num(r, 220, 0), this.num(r, 230, 1), this.num(r, elevCode, 0));
  }

  // ---- sections ------------------------------------------------------------------------------------------

  read(): Drawing {
    let i = 0;
    while (i < this.n) {
      if (this.c[i] === 0 && this.type(i) === "SECTION") {
        const name = i + 1 < this.n && this.c[i + 1] === 2 ? this.type(i + 1) : "";
        i += 2;
        if (name === "HEADER") i = this.header(i);
        else if (name === "TABLES") i = this.tables(i);
        else if (name === "BLOCKS") i = this.readBlocks(i);
        else if (name === "ENTITIES") { this.sawEntities = true; [this.model, i] = this.collect(i, (t) => t === "ENDSEC"); i++; }
        else i = this.skipSection(i);
      } else if (this.c[i] === 0 && this.type(i) === "EOF") break;
      else i++;
    }
    if (this.badLine && !this.sawEntities) {
      throw new DxfError("damaged", `The file is damaged near line ${this.badLine}, before any drawing data. Save it again from your CAD app and try that file.`);
    }
    return this.build();
  }

  private skipSection(i: number): number {
    while (i < this.n && !(this.c[i] === 0 && this.type(i) === "ENDSEC")) i++;
    return i + 1;
  }

  private header(i: number): number {
    while (i < this.n && !(this.c[i] === 0 && this.type(i) === "ENDSEC")) {
      if (this.c[i] !== 9) { i++; continue; }
      const name = this.v[i].trim().toUpperCase();
      i++;
      while (i < this.n && this.c[i] !== 9 && this.c[i] !== 0) {
        const key = `${name}:${this.c[i]}`;
        if (!this.hdr.has(key)) this.hdr.set(key, this.v[i].trim());
        i++;
      }
    }
    return i + 1;
  }

  private tables(i: number): number {
    while (i < this.n && !(this.c[i] === 0 && this.type(i) === "ENDSEC")) {
      if (this.c[i] === 0 && this.type(i) === "LAYER") {
        const s = i + 1;
        let e = s;
        while (e < this.n && this.c[e] !== 0) e++;
        this.addTableLayer({ t: "LAYER", s, e });
        i = e;
      } else i++;
    }
    return i + 1;
  }

  private addTableLayer(r: Raw) {
    const name = this.str(r, 2).trim();
    if (!name) return;
    const aci = Math.trunc(this.num(r, 62, 7));
    const flags = Math.trunc(this.num(r, 70, 0));
    const tc = this.has(r, 420) ? Math.trunc(this.num(r, 420, 0)) & 0xffffff : null;
    const lw = Math.trunc(this.num(r, 370, -3));
    const key = name.toUpperCase();
    if (!this.tLayers.has(key)) this.layerOrder.push(key);
    this.tLayers.set(key, {
      name,
      color: tc ?? aciToRgb(Math.abs(aci) || 7),
      off: aci < 0 || (flags & 1) === 1,
      noPlot: key === "DEFPOINTS" || (this.has(r, 290) && this.num(r, 290, 1) === 0),
      lw: lw >= 0 ? lw / 100 : undefined,
    });
  }

  private readBlocks(i: number): number {
    while (i < this.n && !(this.c[i] === 0 && this.type(i) === "ENDSEC")) {
      if (!(this.c[i] === 0 && this.type(i) === "BLOCK")) { i++; continue; }
      const s = i + 1;
      let e = s;
      while (e < this.n && this.c[e] !== 0) e++;
      const head: Raw = { t: "BLOCK", s, e };
      const [ents, end] = this.collect(e, (t) => t === "ENDBLK" || t === "ENDSEC");
      const name = this.str(head, 2).trim() || this.str(head, 3).trim();
      if (name) {
        this.blocks.set(name.toUpperCase(), {
          name, bx: this.num(head, 10), by: this.num(head, 20), xref: (Math.trunc(this.num(head, 70)) & 4) === 4, ents,
        });
      }
      i = end;
      if (i < this.n && this.type(i) === "ENDBLK") i++;
    }
    return i + 1;
  }

  /** Groups entity records until `stop(type)` is true; POLYLINE / INSERT take their VERTEX / ATTRIB records as kids. */
  private collect(i: number, stop: (t: string) => boolean): [Raw[], number] {
    const out: Raw[] = [];
    const record = (at: number): Raw => {
      let e = at + 1;
      while (e < this.n && this.c[e] !== 0) e++;
      return { t: this.type(at), s: at + 1, e };
    };
    while (i < this.n) {
      if (this.c[i] !== 0) { i++; continue; }
      const t = this.type(i);
      if (stop(t)) return [out, i];
      const raw = record(i);
      i = raw.e;
      if (t === "POLYLINE" || t === "INSERT") {
        const kids: Raw[] = [];
        while (i < this.n && this.c[i] === 0) {
          const kt = this.type(i);
          if (kt === "SEQEND") { i = record(i).e; break; }
          if (kt !== "VERTEX" && kt !== "ATTRIB") break;
          const k = record(i);
          kids.push(k);
          i = k.e;
        }
        if (kids.length) raw.kids = kids;
      }
      out.push(raw);
    }
    return [out, i];
  }

  // ---- building the drawing ------------------------------------------------------------------------------

  private build(): Drawing {
    const ins = Math.trunc(Number(this.hdr.get("$INSUNITS:70") ?? 0)) || 0;
    const metric = this.hdr.get("$MEASUREMENT:70");
    const lwd = Number(this.hdr.get("$LWDEFAULT:370"));
    if (Number.isFinite(lwd) && lwd >= 0) this.defaultLw = lwd / 100;
    const ts = Number(this.hdr.get("$TEXTSIZE:40"));
    if (Number.isFinite(ts) && ts > 0) this.textSize = ts;
    const known = UNITS[ins];
    const unit = known
      ? { mm: known[0], name: known[1], assumed: false }
      : metric === "0" ? { mm: 25.4, name: "inches", assumed: true } : { mm: 1, name: "millimetres", assumed: true };

    const top: Ctx = { m: IDENTITY, layer: "0", color: 0xffffff, lw: this.defaultLw, depth: 0 };
    for (const r of this.model) {
      this.counts[r.t] = (this.counts[r.t] ?? 0) + 1;
      if (Math.trunc(this.num(r, 67, 0)) === 1) { this.paper++; continue; }
      this.emit(r, top);
      if (this.capped) break;
    }

    const warnings: string[] = [];
    if (unit.assumed && this.prims.length) {
      warnings.push(`The file doesn't say what unit it was drawn in, so ${unit.name} are assumed. Check the scale on the PDF.`);
    }
    if (this.badLine) warnings.push(`The file is cut off or damaged near line ${this.badLine}. Everything before that was read.`);
    if (this.capped) warnings.push(`The drawing is very large, so MossPDF stopped after ${MAX_PRIMS.toLocaleString("en")} shapes. Some of it is missing.`);
    if (this.bigArray) warnings.push(`A block array has more than ${MAX_ARRAY.toLocaleString("en")} copies, so only the first ${MAX_ARRAY.toLocaleString("en")} were drawn.`);
    if (this.tooDeep) warnings.push(`Some blocks are nested more than ${MAX_DEPTH} levels deep (or inside themselves) and were cut off there.`);
    if (this.missing.size) warnings.push(`${this.missing.size === 1 ? "A block was" : `${this.missing.size} blocks were`} used but not found in the file: ${[...this.missing].slice(0, 5).join(", ")}${this.missing.size > 5 ? "…" : ""}.`);
    if (this.xrefs.size) warnings.push(`External references (xrefs) aren't stored in the DXF, so they were left out: ${[...this.xrefs].slice(0, 5).join(", ")}${this.xrefs.size > 5 ? "…" : ""}.`);
    if (this.patterned.size) warnings.push(`${this.patterned.size === 1 ? "1 patterned or gradient hatch is" : `${this.patterned.size} patterned or gradient hatches are`} shown as light shading, not the pattern itself.`);
    if (this.emptyDims.size) warnings.push(`${this.emptyDims.size === 1 ? "1 dimension has" : `${this.emptyDims.size} dimensions have`} no stored graphics and ${this.emptyDims.size === 1 ? "was" : "were"} left out.`);
    if (this.paper) warnings.push(`${this.paper === 1 ? "1 object" : `${this.paper.toLocaleString("en")} objects`} on paper-space layouts ${this.paper === 1 ? "was" : "were"} left out. MossPDF prints the model only.`);
    if (this.leftOut.size) {
      const parts = [...this.leftOut].map(([t, set]) => {
        const [one, many] = LEFT_OUT[t] ?? LEFT_OUT.OTHER;
        return `${set.size.toLocaleString("en")} ${set.size === 1 ? one : many}`;
      });
      warnings.push(`Left out because MossPDF can't draw them yet: ${parts.join(", ")}.`);
    }

    const layers: Layer[] = [];
    for (const key of this.layerOrder) { const l = this.used.get(key); if (l) layers.push(l); }
    for (const [key, l] of this.used) if (!this.tLayers.has(key)) layers.push(l);

    return { prims: this.prims, layers, unit, bounds: this.bounds, version: this.hdr.get("$ACADVER:1"), warnings, counts: this.counts };
  }

  private layerFor(name: string): Layer {
    const key = name.toUpperCase();
    let l = this.used.get(key);
    if (!l) {
      const t = this.tLayers.get(key);
      l = t
        ? { name: t.name, color: t.color, off: t.off, noPlot: t.noPlot, lw: t.lw, count: 0 }
        : { name, color: 0xffffff, off: false, noPlot: key === "DEFPOINTS", count: 0 };
      this.used.set(key, l);
    }
    return l;
  }

  private props(r: Raw, ctx: Ctx): Props {
    let layer = this.str(r, 8, "0").trim() || "0";
    if (layer === "0" && ctx.depth > 0) layer = ctx.layer;
    const lay = this.tLayers.get(layer.toUpperCase());
    const layColor = lay?.color ?? 0xffffff;
    let color: number;
    if (this.has(r, 420)) color = Math.trunc(this.num(r, 420, 0)) & 0xffffff;
    else {
      const aci = Math.abs(Math.trunc(this.num(r, 62, 256)));
      color = aci === 256 || aci > 256 ? layColor : aci === 0 ? ctx.color : aciToRgb(aci);
    }
    const w = Math.trunc(this.num(r, 370, -1));
    const lw = w >= 0 ? w / 100 : w === -2 ? ctx.lw : w === -3 ? this.defaultLw : lay?.lw ?? this.defaultLw;
    return { layer, color, lw };
  }

  private grow(x: number, y: number) {
    const b = this.bounds;
    if (!b) this.bounds = { minX: x, minY: y, maxX: x, maxY: y };
    else {
      if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x;
      if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
    }
  }

  private push(p: Prim, pts: number[][]) {
    for (const ring of pts) for (const x of ring) if (!Number.isFinite(x)) return;
    if (this.prims.length >= MAX_PRIMS) { this.capped = true; return; }
    this.prims.push(p);
    this.layerFor(p.layer).count++;
    for (const ring of pts) for (let i = 0; i < ring.length; i += 2) this.grow(ring[i], ring[i + 1]);
  }

  private path(pts: number[], closed: boolean, m: Mat, p: Props) {
    if (pts.length < 4) return;
    applyAll(m, pts);
    this.push({ k: "path", pts, closed, ...p }, [pts]);
  }

  private fill(rings: number[][], m: Mat, p: Props, pattern?: string) {
    const ok = rings.filter((r) => r.length >= 6);
    if (!ok.length) return;
    for (const r of ok) applyAll(m, r);
    this.push(pattern ? { k: "fill", rings: ok, pattern, ...p } : { k: "fill", rings: ok, ...p }, ok);
  }

  private text(
    m: Mat, x: number, y: number, h: number, rot: number, s: string,
    ha: 0 | 1 | 2, va: 0 | 1 | 2 | 3, wf: number, wrap: number, p: Props,
  ) {
    if (!s.trim() || !(h > 0)) return;
    const [ax, ay] = apply(m, x, y);
    const ux = m[0] * Math.cos(rot) + m[2] * Math.sin(rot), uy = m[1] * Math.cos(rot) + m[3] * Math.sin(rot);
    const vx = -m[0] * Math.sin(rot) + m[2] * Math.cos(rot), vy = -m[1] * Math.sin(rot) + m[3] * Math.cos(rot);
    const sx = Math.hypot(ux, uy), sy = Math.hypot(vx, vy);
    const t: TextPrim = {
      k: "text", x: ax, y: ay, h: h * sy, rot: Math.atan2(uy, ux), s, ha, va,
      wf: wf > 0 ? wf * (sy ? sx / sy : 1) : 1, wrap: wrap > 0 ? wrap * sx : 0, ...p,
    };
    if (![t.x, t.y, t.h, t.rot, t.wf, t.wrap].every(Number.isFinite) || !(t.h > 0)) return;
    this.push(t, [textBox(t)]);
  }

  private leaveOut(r: Raw) {
    const key = LEFT_OUT[r.t] ? r.t : "OTHER";
    let set = this.leftOut.get(key);
    if (!set) this.leftOut.set(key, (set = new Set()));
    set.add(r);
  }

  // ---- entities ------------------------------------------------------------------------------------------

  private emit(r: Raw, ctx: Ctx) {
    if (this.capped || ++this.visits > MAX_VISITS) { this.capped = true; return; }
    if (Math.trunc(this.num(r, 60, 0)) === 1) return; // invisible
    switch (r.t) {
      case "LINE": {
        const p = this.props(r, ctx);
        this.path([this.num(r, 10), this.num(r, 20), this.num(r, 11), this.num(r, 21)], false, ctx.m, p);
        return;
      }
      case "POINT": {
        const p = this.props(r, ctx), x = this.num(r, 10), y = this.num(r, 20);
        this.path([x, y, x, y], false, ctx.m, p);
        return;
      }
      case "CIRCLE": {
        const rad = this.num(r, 40);
        if (!(rad > 0)) return;
        this.path(arcPoints(this.num(r, 10), this.num(r, 20), rad, 0, 0, true), true, mul(ctx.m, this.ocs(r, 30)), this.props(r, ctx));
        return;
      }
      case "ARC": {
        const rad = this.num(r, 40);
        if (!(rad > 0)) return;
        const pts = arcPoints(this.num(r, 10), this.num(r, 20), rad, this.num(r, 50) * DEG, this.num(r, 51, 360) * DEG);
        this.path(pts, false, mul(ctx.m, this.ocs(r, 30)), this.props(r, ctx));
        return;
      }
      case "ELLIPSE": {
        const ratio = this.num(r, 40, 1) * (this.num(r, 230, 1) < 0 ? -1 : 1);
        const { pts, closed } = ellipsePoints(
          this.num(r, 10), this.num(r, 20), this.num(r, 11), this.num(r, 21), ratio, this.num(r, 41, 0), this.num(r, 42, Math.PI * 2),
        );
        this.path(pts, closed, ctx.m, this.props(r, ctx));
        return;
      }
      case "LWPOLYLINE": return this.lwpolyline(r, ctx);
      case "POLYLINE": return this.polyline(r, ctx);
      case "SPLINE": return this.spline(r, ctx);
      case "SOLID": case "TRACE": {
        const x = [10, 11, 12, 13].map((c) => this.num(r, c));
        const y = [20, 21, 22, 23].map((c) => this.num(r, c));
        if (!this.has(r, 13)) { x[3] = x[2]; y[3] = y[2]; }
        this.fill([[x[0], y[0], x[1], y[1], x[3], y[3], x[2], y[2]]], mul(ctx.m, this.ocs(r, 30)), this.props(r, ctx));
        return;
      }
      case "3DFACE": {
        const x = [10, 11, 12, 13].map((c) => this.num(r, c));
        const y = [20, 21, 22, 23].map((c) => this.num(r, c));
        const pts = [x[0], y[0], x[1], y[1], x[2], y[2]];
        if (this.has(r, 13) && (x[3] !== x[2] || y[3] !== y[2])) pts.push(x[3], y[3]);
        this.path(pts, true, ctx.m, this.props(r, ctx));
        return;
      }
      case "HATCH": return this.hatch(r, ctx);
      case "TEXT": return this.textEntity(r, ctx, 73, plainText(this.str(r, 1)));
      case "ATTDEF": {
        const flags = Math.trunc(this.num(r, 70, 0));
        if (flags & 1) return;
        // In a block only constant attributes show; at the top level AutoCAD shows the tag.
        if (ctx.depth > 0) { if (flags & 2) this.textEntity(r, ctx, 74, plainText(this.str(r, 1))); return; }
        this.textEntity(r, ctx, 74, plainText(this.str(r, 2)));
        return;
      }
      case "MTEXT": return this.mtext(r, ctx);
      case "INSERT": case "ACAD_TABLE": return this.insert(r, ctx);
      case "DIMENSION": case "ARC_DIMENSION": case "LARGE_RADIAL_DIMENSION": {
        const name = this.str(r, 2).trim();
        const block = name ? this.blocks.get(name.toUpperCase()) : undefined;
        if (!block) { this.emptyDims.add(r); return; }
        const p = this.props(r, ctx);
        this.expand(block, { m: ctx.m, layer: p.layer, color: p.color, lw: p.lw, depth: ctx.depth + 1 });
        return;
      }
      case "LEADER": {
        const pts: number[] = [];
        for (let i = r.s; i < r.e; i++) {
          if (this.c[i] === 10) pts.push(this.f(i), i + 1 < r.e && this.c[i + 1] === 20 ? this.f(i + 1) : 0);
        }
        this.path(pts, false, ctx.m, this.props(r, ctx));
        return;
      }
      default:
        if (!QUIET.has(r.t)) this.leaveOut(r);
    }
  }

  /** Vertex list x, y, bulge... → flattened points. */
  private bulged(v: number[], closed: boolean): number[] {
    const n = v.length / 3;
    if (n === 0) return [];
    const out = [v[0], v[1]];
    for (let k = 0; k + 1 < n; k++) out.push(...bulgePoints(v[3 * k], v[3 * k + 1], v[3 * k + 3], v[3 * k + 4], v[3 * k + 2]));
    if (closed && n > 1 && v[3 * n - 1]) {
      const back = bulgePoints(v[3 * n - 3], v[3 * n - 2], v[0], v[1], v[3 * n - 1]);
      out.push(...back.slice(0, -2));
    }
    return out;
  }

  private lwpolyline(r: Raw, ctx: Ctx) {
    const v: number[] = [];
    for (let i = r.s; i < r.e; i++) {
      const c = this.c[i];
      if (c === 10) v.push(this.f(i), 0, 0);
      else if (c === 20 && v.length) v[v.length - 2] = this.f(i);
      else if (c === 42 && v.length) v[v.length - 1] = this.f(i);
    }
    const closed = (Math.trunc(this.num(r, 70, 0)) & 1) === 1;
    const pts = this.bulged(v, closed);
    this.path(pts, closed && pts.length >= 6, mul(ctx.m, this.ocs(r, 38)), this.props(r, ctx));
  }

  private polyline(r: Raw, ctx: Ctx) {
    const flags = Math.trunc(this.num(r, 70, 0));
    if (flags & (16 | 64)) { this.leaveOut({ ...r, t: "POLYMESH" }); return; }
    const is3d = (flags & 8) === 8;
    const v: number[] = [];
    for (const k of r.kids ?? []) {
      if (k.t !== "VERTEX" || Math.trunc(this.num(k, 70, 0)) & 16) continue;
      v.push(this.num(k, 10), this.num(k, 20), is3d ? 0 : this.num(k, 42));
    }
    const closed = (flags & 1) === 1;
    const m = is3d ? ctx.m : mul(ctx.m, this.ocs(r, 30));
    const pts = this.bulged(v, closed);
    this.path(pts, closed && pts.length >= 6, m, this.props(r, ctx));
  }

  private spline(r: Raw, ctx: Ctx) {
    const knots: number[] = [], weights: number[] = [], ctrl: number[] = [], fit: number[] = [];
    for (let i = r.s; i < r.e; i++) {
      const c = this.c[i];
      if (c === 40) knots.push(this.f(i));
      else if (c === 41) weights.push(this.f(i, 1));
      else if (c === 10) ctrl.push(this.f(i), 0);
      else if (c === 20 && ctrl.length) ctrl[ctrl.length - 1] = this.f(i);
      else if (c === 11) fit.push(this.f(i), 0);
      else if (c === 21 && fit.length) fit[fit.length - 1] = this.f(i);
    }
    const closed = (Math.trunc(this.num(r, 70, 0)) & 1) === 1;
    const pts = ctrl.length >= 4 ? splinePoints(Math.trunc(this.num(r, 71, 3)), knots, ctrl, weights) : fit;
    this.path(pts, closed && pts.length > 4, ctx.m, this.props(r, ctx));
  }

  private textEntity(r: Raw, ctx: Ctx, vCode: 73 | 74, s: string) {
    const h72 = Math.trunc(this.num(r, 72, 0));
    const v7x = Math.trunc(this.num(r, vCode, 0));
    let x = this.num(r, 10), y = this.num(r, 20);
    let rot = this.num(r, 50) * DEG;
    let ha: 0 | 1 | 2 = 0, va: 0 | 1 | 2 | 3 = 0;
    const second = this.has(r, 11);
    if (h72 === 3 || h72 === 5) {
      // Aligned / fit: the text runs from the first point to the second.
      if (second) rot = Math.atan2(this.num(r, 21) - y, this.num(r, 11) - x);
    } else if (h72 === 4) {
      ha = 1; va = 2;
      if (second) { x = this.num(r, 11); y = this.num(r, 21); }
    } else {
      ha = (h72 === 1 || h72 === 2 ? h72 : 0) as 0 | 1 | 2;
      va = (v7x >= 0 && v7x <= 3 ? v7x : 0) as 0 | 1 | 2 | 3;
      if ((ha || va) && second) { x = this.num(r, 11); y = this.num(r, 21); }
    }
    const h = this.num(r, 40, this.textSize) || this.textSize;
    this.text(mul(ctx.m, this.ocs(r, 30)), x, y, h, rot, s, ha, va, this.num(r, 41, 1), 0, this.props(r, ctx));
  }

  private mtext(r: Raw, ctx: Ctx) {
    let raw = "";
    for (let i = r.s; i < r.e; i++) if (this.c[i] === 3 || this.c[i] === 1) raw += this.v[i];
    const s = mtextPlain(raw);
    const attach = Math.min(9, Math.max(1, Math.trunc(this.num(r, 71, 1))));
    const ha = ((attach - 1) % 3) as 0 | 1 | 2;
    const va = ([3, 2, 1] as const)[Math.floor((attach - 1) / 3)];
    // Direction vector (WCS) wins over the rotation angle; ezdxf notes the angle is in degrees despite the DXF reference.
    const rot = this.has(r, 11) ? Math.atan2(this.num(r, 21), this.num(r, 11)) : this.num(r, 50) * DEG;
    const h = this.num(r, 40, this.textSize) || this.textSize;
    this.text(ctx.m, this.num(r, 10), this.num(r, 20), h, rot, s, ha, va, 1, Math.max(0, this.num(r, 41, 0)), this.props(r, ctx));
  }

  private insert(r: Raw, ctx: Ctx) {
    const p = this.props(r, ctx);
    const name = this.str(r, 2).trim();
    const block = name ? this.blocks.get(name.toUpperCase()) : undefined;
    if (!block) { if (name) this.missing.add(name); }
    else if (block.xref) this.xrefs.add(block.name);
    else if (ctx.depth >= MAX_DEPTH) this.tooDeep = true;
    else {
      const base = mul(ctx.m, mul(this.ocs(r, 30), mul(translate(this.num(r, 10), this.num(r, 20)), rotate(this.num(r, 50) * DEG))));
      const tail = mul(scale(this.num(r, 41, 1), this.num(r, 42, 1)), translate(-block.bx, -block.by));
      let cols = Math.max(1, Math.trunc(this.num(r, 70, 1)));
      let rows = Math.max(1, Math.trunc(this.num(r, 71, 1)));
      if (cols * rows > MAX_ARRAY) { cols = Math.min(cols, MAX_ARRAY); rows = Math.max(1, Math.floor(MAX_ARRAY / cols)); this.bigArray = true; }
      const cs = this.num(r, 44), rs = this.num(r, 45);
      for (let row = 0; row < rows && !this.capped; row++) {
        for (let col = 0; col < cols && !this.capped; col++) {
          const m = mul(base, mul(translate(col * cs, row * rs), tail));
          this.expand(block, { m, layer: p.layer, color: p.color, lw: p.lw, depth: ctx.depth + 1 });
        }
      }
    }
    for (const k of r.kids ?? []) {
      if (k.t === "ATTRIB" && !(Math.trunc(this.num(k, 70, 0)) & 1)) this.textEntity(k, ctx, 74, plainText(this.str(k, 1)));
    }
  }

  private expand(block: Block, ctx: Ctx) {
    for (const e of block.ents) {
      if (this.capped) return;
      this.emit(e, ctx);
    }
  }

  private hatch(r: Raw, ctx: Ctx) {
    const C = this.c;
    let i = r.s;
    let solid = false, pattern = "";
    for (; i < r.e && C[i] !== 91; i++) {
      if (C[i] === 70) solid = this.int(i) === 1;
      else if (C[i] === 2) pattern = this.v[i].trim();
    }
    if (i >= r.e) return;
    const loops = Math.min(10_000, Math.max(0, this.int(i)));
    i++;
    const take = (code: number, def = 0) => (i < r.e && C[i] === code ? this.f(i++, def) : def);
    const rings: number[][] = [];
    for (let L = 0; L < loops && i < r.e; L++) {
      while (i < r.e && C[i] !== 92) i++;
      if (i >= r.e) break;
      const flags = this.int(i++);
      const ring: number[] = [];
      const add = (pts: number[]) => {
        for (let k = 0; k < pts.length; k += 2) {
          const n = ring.length;
          if (n && Math.abs(ring[n - 2] - pts[k]) < 1e-9 && Math.abs(ring[n - 1] - pts[k + 1]) < 1e-9) continue;
          ring.push(pts[k], pts[k + 1]);
        }
      };
      if (flags & 2) {
        while (i < r.e && C[i] !== 93 && C[i] !== 10) i++;
        if (i < r.e && C[i] === 93) i++;
        const v: number[] = [];
        while (i < r.e && C[i] === 10) {
          const x = take(10), y = take(20);
          v.push(x, y, take(42));
        }
        add(this.bulged(v, true));
      } else {
        while (i < r.e && C[i] !== 93) i++;
        const edges = i < r.e ? Math.min(100_000, Math.max(0, this.int(i++))) : 0;
        for (let E = 0; E < edges && i < r.e; E++) {
          while (i < r.e && C[i] !== 72) { if (C[i] === 92) break; i++; }
          if (i >= r.e || C[i] !== 72) break;
          const type = this.int(i++);
          if (type === 1) {
            const x0 = take(10), y0 = take(20), x1 = take(11), y1 = take(21);
            add([x0, y0, x1, y1]);
          } else if (type === 2 || type === 3) {
            const cx = take(10), cy = take(20);
            const mx = type === 3 ? take(11) : 0, my = type === 3 ? take(21) : 0;
            const rr = take(40, 1);
            let a0 = take(50), a1 = take(51, 360);
            const ccw = i < r.e && C[i] === 73 ? this.int(i++) !== 0 : true;
            if (!ccw) { a0 = 360 - a0; a1 = 360 - a1; }
            const [s, e] = ccw ? [a0, a1] : [a1, a0];
            let pts = type === 2
              ? arcPoints(cx, cy, rr, s * DEG, e * DEG, Math.abs(e - s) >= 360)
              : ellipsePoints(cx, cy, mx, my, rr, s * DEG, e * DEG).pts;
            if (!ccw) pts = reversePairs(pts);
            add(pts);
          } else if (type === 4) {
            const deg = Math.trunc(take(94, 3));
            take(73); take(74);
            take(95); take(96);
            const knots: number[] = [], ctrl: number[] = [], w: number[] = [], fit: number[] = [];
            while (i < r.e && C[i] === 40) knots.push(take(40));
            while (i < r.e && C[i] === 10) { ctrl.push(take(10), take(20)); if (i < r.e && C[i] === 42) w.push(take(42, 1)); }
            if (i < r.e && C[i] === 97) {
              take(97);
              while (i < r.e && C[i] === 11) fit.push(take(11), take(21));
            }
            while (i < r.e && (C[i] === 12 || C[i] === 22 || C[i] === 13 || C[i] === 23)) i++;
            add(ctrl.length >= 4 ? splinePoints(deg, knots, ctrl, w) : fit);
          }
        }
      }
      const n = ring.length;
      if (n >= 4 && Math.abs(ring[0] - ring[n - 2]) < 1e-9 && Math.abs(ring[1] - ring[n - 1]) < 1e-9) ring.length = n - 2;
      if (ring.length >= 6) rings.push(ring);
    }
    let gradient = false;
    for (let k = r.s; k < r.e; k++) if (C[k] === 450 && this.int(k) === 1) { gradient = true; break; }
    const look = solid && !gradient ? undefined : gradient ? "gradient" : pattern || "pattern";
    if (look && rings.length) this.patterned.add(r);
    this.fill(rings, mul(ctx.m, this.ocs(r, 30)), this.props(r, ctx), look);
  }
}

/** A group code line: optional spaces, an integer of up to 4 digits (maybe negative), optional spaces. */
function parseCode(line: string): number | null {
  let i = 0, n = line.length;
  while (i < n && (line.charCodeAt(i) === 32 || line.charCodeAt(i) === 9)) i++;
  while (n > i && (line.charCodeAt(n - 1) === 32 || line.charCodeAt(n - 1) === 9)) n--;
  let neg = false;
  if (i < n && line.charCodeAt(i) === 45) { neg = true; i++; }
  if (i === n || n - i > 4) return null;
  let x = 0;
  for (; i < n; i++) {
    const d = line.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return null;
    x = x * 10 + d;
  }
  return neg ? -x : x;
}

function reversePairs(pts: number[]): number[] {
  const out: number[] = [];
  for (let k = pts.length - 2; k >= 0; k -= 2) out.push(pts[k], pts[k + 1]);
  return out;
}

/** Rough corners of a text's box (5 corners flat, closed), for drawing bounds. */
export function textBox(t: TextPrim): number[] {
  const lines = t.s.split("\n");
  const w = t.wrap > 0 ? t.wrap : Math.max(...lines.map((l) => l.length)) * t.h * 0.6 * t.wf;
  const H = t.h * (1 + (lines.length - 1) * 1.6);
  const x0 = t.ha === 0 ? 0 : t.ha === 1 ? -w / 2 : -w;
  const [y0, y1] = t.va === 3 ? [-H, 0] : t.va === 2 ? [-H / 2, H / 2] : t.va === 1 ? [0, H] : [-0.25 * t.h, H - 0.25 * t.h];
  const c = Math.cos(t.rot), s = Math.sin(t.rot);
  const out: number[] = [];
  for (const [px, py] of [[x0, y0], [x0 + w, y0], [x0 + w, y1], [x0, y1]]) out.push(t.x + px * c - py * s, t.y + px * s + py * c);
  return out;
}
