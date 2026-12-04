import { beforeEach, describe, expect, it } from "vitest";
import { clearOpts, loadOpts, remembers, saveOpts } from "../../src/core/optmemory";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
  } as Storage;
});

describe("optmemory", () => {
  it("round-trips a snapshot under mosspdf.opts.<tool>", () => {
    saveOpts("compress", { level: "strong", flag: true });
    expect([...store.keys()]).toEqual(["mosspdf.opts.compress"]);
    expect(loadOpts("compress")).toEqual({ level: "strong", flag: true });
  });
  it("never keeps password-like keys", () => {
    saveOpts("watermark", { "wm-text": "DRAFT", "pw-password": "x", secret: "y", "pw-owner": "z", "pw-new": "n" });
    expect(loadOpts("watermark")).toEqual({ "wm-text": "DRAFT" });
  });
  it("ignores corrupt or hostile storage", () => {
    store.set("mosspdf.opts.a", "{nope");
    store.set("mosspdf.opts.b", "[1,2]");
    store.set("mosspdf.opts.c", JSON.stringify({ ok: "1", "bad key!": "x", n: 5, long: "x".repeat(300) }));
    expect(loadOpts("a")).toBeNull();
    expect(loadOpts("b")).toBeNull();
    expect(loadOpts("c")).toEqual({ ok: "1" });
  });
  it("clears", () => { saveOpts("nup", { a: "1" }); clearOpts("nup"); expect(loadOpts("nup")).toBeNull(); });
  it("never fails when storage is blocked", () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
    expect(() => saveOpts("nup", { a: "1" })).not.toThrow();
    expect(loadOpts("nup")).toBeNull();
    expect(() => clearOpts("nup")).not.toThrow();
  });
  it("opts out sensitive tools and remember:false", () => {
    for (const id of ["sign", "redact", "fill", "create-form", "password", "protect", "unprotect", "safety-scan"]) expect(remembers(id)).toBe(false);
    expect(remembers("compress")).toBe(true);
    expect(remembers("compress", false)).toBe(false);
  });
});
