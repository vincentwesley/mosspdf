import { beforeEach, describe, expect, it } from "vitest";
import * as bench from "../../src/core/bench";

const bytes = (n: number, fill = 1) => new Uint8Array(n).fill(fill);
const files = new Map<string, { bytes: Uint8Array; name: string }>();
const setup = () => {
  bench.reset();
  bench.setLimit(null);
  files.clear();
  files.set("1", { bytes: bytes(100, 1), name: "a.pdf" });
  bench.bind({ current: (id) => files.get(id), apply: (id, b, name) => { files.set(id, { bytes: b, name }); } });
};

describe("bench", () => {
  beforeEach(setup);

  it("commit makes the result current and keeps the original", () => {
    bench.commit("1", { bytes: bytes(50, 2), name: "a-compressed.pdf" }, "compress", { level: "light" });
    expect(files.get("1")!.name).toBe("a-compressed.pdf");
    expect(bench.history("1").map((s) => [s.by, s.size])).toEqual([["original", 100], ["compress", 50]]);
    expect(bench.originalSize("1")).toBe(100);
    expect(bench.canUndo("1")).toBe(true);
  });

  it("undo walks back to the original, then stops", () => {
    bench.commit("1", { bytes: bytes(50, 2), name: "b.pdf" }, "compress");
    bench.commit("1", { bytes: bytes(40, 3), name: "c.pdf" }, "rotate");
    expect(bench.undo("1")).toBe(true);
    expect(files.get("1")!.name).toBe("b.pdf");
    expect(bench.undo("1")).toBe(true);
    expect(files.get("1")!.bytes[0]).toBe(1);
    expect(bench.canUndo("1")).toBe(false);
    expect(bench.undo("1")).toBe(false);
  });

  it("notifies subscribers and stops after unsubscribe", () => {
    let n = 0;
    const off = bench.onBenchChange(() => n++);
    bench.commit("1", { bytes: bytes(10), name: "b.pdf" }, "compress");
    off();
    bench.undo("1");
    expect(n).toBe(1);
  });

  it("frees the oldest middle versions over the memory limit, keeping original and current", () => {
    bench.setLimit(300);
    for (const [i, n] of [90, 90, 90].entries()) bench.commit("1", { bytes: bytes(n, i + 2), name: `v${i}.pdf` }, "compress");
    expect(bench.freed("1")).toBe(true);
    expect(bench.history("1")).toHaveLength(4); // the steps stay listed
    expect(files.get("1")!.name).toBe("v2.pdf");
    bench.undo("1"); // v1 is still held (only v0 was freed)
    expect(files.get("1")!.name).toBe("v1.pdf");
    expect(bench.undo("1")).toBe(false); // v0 was freed
    expect(bench.canUndo("1")).toBe(false);
  });

  it("stepsAsFlow builds a Flow v2 from chain tools only", () => {
    bench.commit("1", { bytes: bytes(50), name: "b.pdf" }, "compress", { level: "light" });
    expect(bench.chainable("1")).toBe(false); // one step is not a workflow
    bench.commit("1", { bytes: bytes(40), name: "c.pdf" }, "rotate", { turn: "right" });
    expect(bench.chainable("1")).toBe(true);
    const flow = bench.stepsAsFlow("1", "Tidy")!;
    expect(flow.name).toBe("Tidy");
    expect(flow.steps).toEqual([{ tool: "compress", vals: { level: "light" } }, { tool: "rotate", vals: { turn: "right" } }]);
    bench.commit("1", { bytes: bytes(30), name: "d.pdf" }, "sign");
    expect(bench.chainable("1")).toBe(false);
    expect(bench.stepsAsFlow("1")).toBeNull();
  });

  it("startFrom records where a merged file came from", () => {
    bench.startFrom("1", "Made from x.pdf, y.pdf.");
    expect(bench.origin("1")).toMatch(/x\.pdf/);
    expect(bench.canUndo("1")).toBe(false);
  });

  it("keeps the newest few non-PDF outputs and drops files that left the store", () => {
    for (let i = 0; i < 7; i++) bench.addOutputs("1", [{ bytes: bytes(5), name: `o${i}.txt`, warnings: [] }]);
    expect(bench.outputs("1").map((o) => o.name)).toEqual(["o2.txt", "o3.txt", "o4.txt", "o5.txt", "o6.txt"]);
    bench.prune([]);
    expect(bench.history("1")).toEqual([]);
  });
});
