import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHAIN, LEGACY_KEYS, MAX_FILE, parseExport, parseFlow, runFlow, toExport, type Flow } from "../../src/tools/wf-store";
import { PdfError } from "../../src/ops/types";

const ok: Flow = { id: "abcd1234", name: "Scan clean-up", steps: [{ tool: "rotate", vals: { turn: "right", "rot-pages": "all" } }, { tool: "compress", vals: { level: "light" } }] };

describe("parseFlow", () => {
  it("accepts a good workflow", () => expect(parseFlow(ok)).toEqual(ok));
  it("rejects unknown tool ids, including password tools", () => {
    for (const tool of ["protect", "unprotect", "eval", "__proto__"]) expect(parseFlow({ ...ok, steps: [ok.steps[0], { tool, vals: [] }] })).toBeNull();
    expect(CHAIN).not.toContain("protect");
  });
  it("rejects bad shape, size and values", () => {
    expect(parseFlow({ ...ok, extra: 1 })).toBeNull();
    expect(parseFlow({ ...ok, name: "x".repeat(61) })).toBeNull();
    expect(parseFlow({ ...ok, name: "  " })).toBeNull();
    expect(parseFlow({ ...ok, id: "../x" })).toBeNull();
    expect(parseFlow({ ...ok, steps: [ok.steps[0]] })).toBeNull();
    expect(parseFlow({ ...ok, steps: Array(6).fill(ok.steps[0]) })).toBeNull();
    expect(parseFlow({ ...ok, steps: [ok.steps[0], { tool: "nup", vals: { "nup-sheet": "x".repeat(201) } }] })).toBeNull();
    expect(parseFlow({ ...ok, steps: [ok.steps[0], { tool: "nup", vals: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`k${i}`, "a"])) }] })).toBeNull();
    expect(parseFlow({ ...ok, steps: [ok.steps[0], { tool: "nup", vals: { "nup-sheet": 1 } }] })).toBeNull();
    expect(parseFlow({ ...ok, steps: [ok.steps[0], { tool: "nup", vals: { "bad key!": "a" } }] })).toBeNull();
    expect(parseFlow({ ...ok, steps: [ok.steps[0], { tool: "nup", vals: "x" }] })).toBeNull();
    expect(parseFlow(null)).toBeNull();
  });
  it("keeps a __proto__ key as plain data", () => {
    const f = parseFlow(JSON.parse('{"id":"abcd1234","name":"n","steps":[{"tool":"nup","vals":{"__proto__":"x"}},{"tool":"compress","vals":{}}]}'))!;
    expect(Object.getPrototypeOf(f.steps[0].vals)).toBe(Object.prototype);
  });
});

// v1 stored each step as the positional list of its panel's controls (a radio is one boolean each). These are real v1 lists, written out by hand.
describe("v1 to v2", () => {
  const cases: Record<string, [v1: (string | boolean)[], v2: Record<string, string | boolean>]> = {
    repair: [[], {}],
    rotate: [[false, true, false, true, false, ""], { turn: "left", "rot-pages": "all", "rot-range": "" }],
    crop: [["5", "0", "2.5", "0", false, true, "1-3"], { "crop-top": "5", "crop-right": "0", "crop-bottom": "2.5", "crop-left": "0", "crop-pages": "range", "crop-range": "1-3" }],
    flatten: [[false, true], { flat: "all" }],
    watermark: [["DRAFT", "25", false, false, false, true, "30", "64", "#808080", false, true, true, false, ""], { "wm-text": "DRAFT", "wm-opacity": "25", "wm-angle": "custom", "wm-angle-custom": "30", "wm-size": "64", "wm-colour": "#808080", "wm-layer": "under", "wm-pages": "all", "wm-range": "" }],
    "page-numbers": [[false, false, false, false, true, false, "Page {n}", "Page {n}", "1", "12", "12.7", true, false, true, false, ""], { position: "bottom-center", "pn-format": "Page {n}", "pn-text": "Page {n}", "pn-start": "1", "pn-size": "12", "pn-margin": "12.7", "pn-mirror": true, "pn-pages": "skip", "pn-range": "" }],
    "add-pages": [[false, false, false, true, "4", "2"], { "ap-where": "after", "ap-page": "4", "ap-count": "2" }],
    nup: [[false, true, false, "a4", true], { "nup-layout": "4", "nup-sheet": "a4", "nup-border": true }],
    compress: [[false, false, true], { level: "strong" }],
  };
  it("covers every chain tool", () => expect(Object.keys(cases).sort()).toEqual([...CHAIN].sort()));
  it.each(Object.entries(cases))("%s", (tool, [v1, v2]) => {
    expect(LEGACY_KEYS[tool].length).toBe(v1.length);
    const other = { tool: tool === "compress" ? "repair" : "compress", vals: [] };
    // as a stored flow
    expect(parseFlow({ id: "abcd1234", name: "n", steps: [{ tool, vals: v1 }, other] })!.steps[0]).toEqual({ tool, vals: v2 });
    // as a v1 export file
    const f = parseExport(JSON.stringify({ format: "mosspdf-workflow", version: 1, name: "n", steps: [{ tool, vals: v1 }, other] }))!;
    expect(f.steps[0]).toEqual({ tool, vals: v2 });
  });
  it("drops a list of the wrong length (v1 used the defaults then)", () => {
    expect(parseFlow({ id: "abcd1234", name: "n", steps: [{ tool: "rotate", vals: ["right", true] }, { tool: "compress", vals: [] }] })!.steps[0].vals).toEqual({});
  });
  it("names real controls (ids and radio names appear in each tool's source)", () => {
    for (const [tool, keys] of Object.entries(LEGACY_KEYS)) {
      const src = readFileSync(`src/tools/${tool}.ts`, "utf8");
      for (const k of keys.map((x) => x.split(":")[0])) if (!/-pages$|-range$|^crop-(top|right|bottom|left)$/.test(k)) expect(src, `${tool} ${k}`).toContain(`"${k}"`);
    }
  });
  it("reads a v2 export and writes version 2", () => {
    const f = parseExport(toExport(ok))!;
    expect(JSON.parse(toExport(f)).version).toBe(2);
    expect(f.steps).toEqual(ok.steps);
  });
});

describe("export and import", () => {
  it("round-trips with a fresh id", () => {
    const f = parseExport(toExport(ok))!;
    expect(f.name).toBe(ok.name);
    expect(f.steps).toEqual(ok.steps);
    expect(f.id).toMatch(/^[a-z0-9]{8}$/);
  });
  it("rejects junk, wrong format and oversized files", () => {
    expect(parseExport("not json")).toBeNull();
    expect(parseExport(JSON.stringify({ format: "other", version: 1, name: "a", steps: ok.steps }))).toBeNull();
    expect(parseExport(JSON.stringify({ format: "mosspdf-workflow", version: 1, name: "a", steps: [{ tool: "x", vals: {} }, ok.steps[0]] }))).toBeNull();
    expect(parseExport(" ".repeat(MAX_FILE + 1))).toBeNull();
  });
});

describe("runFlow", () => {
  const b = (n: number) => new Uint8Array(n);
  it("runs steps in order with their index, feeding each result on", async () => {
    const seen: string[] = [];
    const out = await runFlow(ok, async (s, cur, i) => { seen.push(`${i}:${s.tool}:${cur.bytes.length}`); return { file: { name: "o.pdf", bytes: b(cur.bytes.length + 1) }, detail: "" }; }, { name: "i.pdf", bytes: b(5) }, () => undefined);
    expect(seen).toEqual(["0:rotate:5", "1:compress:6"]);
    expect(out.bytes.length).toBe(7);
  });
  it("stops at a failing step", async () => {
    const states: string[] = [];
    await expect(runFlow(ok, async (_s, _c, i) => { if (i === 1) throw new PdfError("corrupt", "bad"); return { file: { name: "o.pdf", bytes: b(1) }, detail: "" }; }, { name: "i.pdf", bytes: b(1) }, (i, s) => states.push(`${i}${s}`))).rejects.toThrow("bad");
    expect(states.at(-1)).toBe("1stopped");
  });
});
