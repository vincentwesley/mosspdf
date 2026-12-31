import { describe, expect, it } from "vitest";
import { handleOf, rememberHandle, type FileHandle } from "../../src/core/handles";
import { canSaveBack, writeBack } from "../../src/core/saveback";

function fake(name: string, perm: "granted" | "prompt-yes" | "prompt-no", start = [1, 2, 3]) {
  const disk = { bytes: start, writes: 0, asked: 0 };
  const hd: FileHandle = {
    kind: "file", name,
    getFile: async () => new File([new Uint8Array(disk.bytes)], name),
    queryPermission: async () => (perm === "granted" ? "granted" : "prompt"),
    requestPermission: async () => { disk.asked++; return perm === "prompt-no" ? "denied" : "granted"; },
    createWritable: async () => {
      let next: number[] = [];
      return { write: async (b: Blob) => { next = [...new Uint8Array(await b.arrayBuffer())]; }, close: async () => { disk.bytes = next; disk.writes++; } };
    },
  };
  return { hd, disk };
}

describe("save back to the same file (D44)", () => {
  it("remembers a handle per File object only", () => {
    const f = new File(["x"], "a.pdf"), g = new File(["x"], "a.pdf");
    const { hd } = fake("a.pdf", "granted");
    rememberHandle(f, hd);
    expect(handleOf(f)).toBe(hd);
    expect(handleOf(g)).toBeUndefined();
  });

  it("offers it only for a writable .pdf file handle", () => {
    expect(canSaveBack(undefined)).toBe(false);
    expect(canSaveBack(fake("a.pdf", "granted").hd)).toBe(true);
    expect(canSaveBack(fake("A.PDF", "granted").hd)).toBe(true);
    expect(canSaveBack(fake("a.png", "granted").hd)).toBe(false);
    expect(canSaveBack({ ...fake("a.pdf", "granted").hd, kind: "directory" })).toBe(false);
    expect(canSaveBack({ ...fake("a.pdf", "granted").hd, createWritable: undefined as never })).toBe(false);
  });

  it("writes and returns what was there, asking only when not yet allowed", async () => {
    const a = fake("a.pdf", "granted");
    expect(await writeBack(a.hd, new Uint8Array([9, 9]))).toEqual(new Uint8Array([1, 2, 3]));
    expect(a.disk).toMatchObject({ bytes: [9, 9], writes: 1, asked: 0 });
    const b = fake("b.pdf", "prompt-yes");
    expect(await writeBack(b.hd, new Uint8Array([7]))).toEqual(new Uint8Array([1, 2, 3]));
    expect(b.disk).toMatchObject({ bytes: [7], writes: 1, asked: 1 });
  });

  it("a no to the browser's prompt writes nothing", async () => {
    const c = fake("c.pdf", "prompt-no");
    expect(await writeBack(c.hd, new Uint8Array([7]))).toBeNull();
    expect(c.disk).toMatchObject({ bytes: [1, 2, 3], writes: 0, asked: 1 });
  });
});
