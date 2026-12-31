import { describe, expect, it, vi } from "vitest";
import { KEEP, around, findCsv, searchAll, searchEntry, type Entry } from "../src/core/findall";
import { setJump, takeJump } from "../src/core/jump";
import { pathOf, pdfsOf, pickFolder, readEntries } from "../src/ui/folder";

const entry = (path: string, ...pages: string[]): Entry => ({ file: new File([], path), path, status: "done", pages, blank: 0 });
const now = () => Promise.resolve();

describe("searching many files", () => {
  it("counts every place, keeps the first ones and gives the words around each", () => {
    const f = searchEntry(entry("a.pdf", "Nothing here", "The Deposit is two months.\nA deposit again."), "deposit", false)!;
    expect(f.count).toBe(2);
    expect(f.matches[0]).toEqual({ page: 1, start: 4, before: "The ", hit: "Deposit", after: " is two months. A deposit again." });
    const many = searchEntry(entry("b.pdf", "x ".repeat(KEEP + 50)), "x", true)!;
    expect(many.count).toBe(KEEP + 50);
    expect(many.matches).toHaveLength(KEEP);
    expect(searchEntry(entry("c.pdf", "deposits"), "deposit", true)).toBeNull();
  });
  it("finds a phrase over a line end and a word cut by a hyphen, and shows both as one line", () => {
    expect(searchEntry(entry("a.pdf", "returned within\nfourteen days"), "within fourteen", false)!.matches[0].hit).toBe("within fourteen");
    expect(searchEntry(entry("a.pdf", "a long agree-\nment text"), "agreement", false)!.matches[0]).toMatchObject({ hit: "agreement", before: "a long ", after: " text" });
  });
  it("cuts the text around a place at a word, never longer than it should be", () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" "), at = words.indexOf("word100");
    const m = around(words, at, at + 7);
    expect(m.before).toMatch(/^…word\d+ .* $/);
    expect(m.after).toMatch(/^ .*word\d+…$/);
    expect((m.before + m.after).length).toBeLessThan(125);
    expect(around("abc", 0, 3)).toEqual({ before: "", hit: "abc", after: "" });
    const solid = "字".repeat(500);
    expect(around(solid, 250, 252).before.length).toBeLessThanOrEqual(61);
  });
  it("a newer search stops the one before it", async () => {
    const list = Array.from({ length: 400 }, (_, i) => entry(`${i}.pdf`, "some words ".repeat(3000)));
    let stale = false;
    const run = searchAll(list, "words", false, () => stale, async () => { stale = true; });
    expect(await run).toBeNull();
    expect(await searchAll([list[0]], "words", false, () => false, now)).toHaveLength(1);
  });
  it("the list is a table a spreadsheet can open without running anything in it", async () => {
    const found = (await searchAll([entry("=cmd.pdf", 'He said "yes", =1+1')], "said", false, () => false, now))!;
    expect(findCsv(found)).toBe('\uFEFFFile,Page,Text\r\n\'=cmd.pdf,1,"He said ""yes"", =1+1"\r\n');
  });
  it("a jump is for one file and is used once", () => {
    setJump(7, { q: "a", whole: false, page: 2, start: 5 });
    expect(takeJump(8)).toBeUndefined();
    expect(takeJump(7)).toEqual({ file: 7, q: "a", whole: false, page: 2, start: 5 });
    expect(takeJump(7)).toBeUndefined();
  });
});

describe("folders", () => {
  const file = (name: string, full: string) => ({ isFile: true, name, fullPath: full, file: (ok: (f: File) => void) => ok(new File(["x"], name)) });
  const folder = (name: string, full: string, kids: unknown[]) => ({ isFile: false, name, fullPath: full, createReader: () => { let at = 0; return { readEntries: (ok: (e: unknown[]) => void) => { ok(kids.slice(at, at + 2)); at += 2; } }; } });
  it("a dropped folder is read to the bottom, in parts, without hidden files or anything that isn't a PDF", async () => {
    const tree = folder("Papers", "/Papers", [file("a.pdf", "/Papers/a.pdf"), file("notes.txt", "/Papers/notes.txt"), file("B.PDF", "/Papers/B.PDF"), folder("2025", "/Papers/2025", [file("c.pdf", "/Papers/2025/c.pdf"), file("._c.pdf", "/Papers/2025/._c.pdf")]), folder("__MACOSX", "/Papers/__MACOSX", [file("a.pdf", "/x/a.pdf")])]);
    const got = await readEntries([tree, file("loose.pdf", "/loose.pdf")] as unknown as FileSystemEntry[]);
    expect(got.map(pathOf)).toEqual(["Papers/a.pdf", "Papers/B.PDF", "Papers/2025/c.pdf", "loose.pdf"]);
    expect(pdfsOf([...got, new File([], "photo.jpg"), new File([], ".hidden.pdf")])).toHaveLength(4);
  });
  it("Chrome's folder dialog: every PDF with its path; Cancel does nothing; refused falls back to the plain field", async () => {
    const handle = { name: "Work", async *values() { yield { kind: "file", name: "a.pdf", getFile: async () => new File(["x"], "a.pdf") }; yield { kind: "file", name: "gone.pdf", getFile: async () => { throw new Error("gone"); } }; yield { kind: "directory", name: "In", async *values() { yield { kind: "file", name: "b.pdf", getFile: async () => new File(["x"], "b.pdf") }; } }; } };
    const input = { click: vi.fn() } as unknown as HTMLInputElement;
    const pick = vi.fn(async () => handle as unknown);
    vi.stubGlobal("window", { showDirectoryPicker: pick }); vi.stubGlobal("navigator", { webdriver: false });
    const got = await new Promise<File[]>((take) => pickFolder(input, take, () => undefined));
    expect(got.map(pathOf)).toEqual(["Work/a.pdf", "Work/In/b.pdf"]);
    const take = vi.fn();
    pick.mockRejectedValueOnce(new DOMException("no", "AbortError")); pickFolder(input, take, () => undefined); await new Promise((r) => setTimeout(r));
    expect(input.click).not.toHaveBeenCalled();
    pick.mockRejectedValueOnce(new DOMException("no", "SecurityError")); pickFolder(input, take, () => undefined); await new Promise((r) => setTimeout(r));
    expect(input.click).toHaveBeenCalledOnce();
    expect(take).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
