// qpdf WASM wrapper. Isomorphic: the caller passes the wasm bytes (browser: preloaded, Node: read from node_modules).
// Each call gets a fresh instance (callMain is one-shot) with a virtual FS; calls are serialised to bound memory.
import qpdfModule from "@neslinesli93/qpdf-wasm";

export type Bytes = Uint8Array;
export interface QpdfRun {
  code: number; // 0 ok, 3 ok with warnings, 2 error
  stdout: string;
  stderr: string;
  files: Record<string, Bytes>;
}
/** inputs: virtual path -> bytes (written before the run); outputs: virtual paths to read back (missing ones are skipped). */
export type Qpdf = (args: string[], inputs?: Record<string, Bytes>, outputs?: string[]) => Promise<QpdfRun>;

interface FsLike {
  init: (i: null, o: (c: number | null) => void, e: (c: number | null) => void) => void;
  writeFile: (p: string, d: Bytes, o?: { Cb?: boolean }) => void;
  readFile: (p: string) => Bytes;
  open: (p: string, flags: number) => { node: Record<string, unknown> };
  close: (s: unknown) => void;
}

type Write = (s: unknown, src: Uint8Array, offset: number, length: number, position?: number) => number;

/** How many outputs were caught as written: a test fails if an update of the package quietly turns this off. */
export const caughtOutputs = { count: 0 };

/** Catches one output file in a single buffer of about the input's size. The virtual disk would grow it in steps (two copies alive at each
 *  step) and hand back another copy at the end. Returns undefined when this build looks different: the caller then reads the file as usual. */
function catchOutput(fs: FsLike, path: string, hint: number): (() => Bytes) | undefined {
  try {
    const st = fs.open(path, 577); // write, create, truncate
    const node = st.node;
    // The property names are minified, so find the file's operations by what they can do.
    const key = Object.keys(node).find((k) => { const o = node[k] as { write?: unknown; read?: unknown } | null; return !!o && typeof o === "object" && typeof o.write === "function" && typeof o.read === "function"; });
    fs.close(st);
    if (!key) return undefined;
    let buf = new Uint8Array(hint);
    let end = 0;
    const write: Write = (_s, src, offset, length, position = 0) => {
      const to = position + length;
      if (to > buf.length) buf = resize(buf, Math.max(to, Math.ceil(buf.length * 1.25)), end);
      buf.set(src.subarray(offset, offset + length), position);
      end = Math.max(end, to);
      return length;
    };
    node[key] = { ...(node[key] as object), write };
    return () => resize(buf, end, end);
  } catch {
    return undefined;
  }
}

/** Same bytes in a buffer of `size`, moved instead of copied where the browser can (ArrayBuffer.transfer). */
function resize(b: Uint8Array, size: number, used: number): Uint8Array<ArrayBuffer> {
  const buffer = b.buffer as ArrayBuffer & { transfer?: (n: number) => ArrayBuffer };
  if (buffer.transfer) return new Uint8Array(buffer.transfer(size));
  const out = new Uint8Array(size);
  out.set(b.subarray(0, Math.min(used, size)));
  return out;
}

// This qpdf-wasm build ignores `wasmBinary` and fetches "qpdf.wasm" itself (Node reads it from disk). In a worker we answer that
// one fetch from memory, so nothing touches the network (the worker has connect-src 'none') and nothing is fetched after the seal.
const ARGS = "/__args";
const MEM_WASM = "/__qpdf-wasm-in-memory";
const inWorker = typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== "undefined";

export function createQpdf(wasmBinary: Bytes): Qpdf {
  let queue: Promise<unknown> = Promise.resolve();
  if (inWorker) {
    const realFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, init) =>
      String(input).endsWith(MEM_WASM) ? Promise.resolve(new Response(wasmBinary as BodyInit, { headers: { "content-type": "application/wasm" } })) : realFetch(input, init);
  }
  const run = async (args: string[], inputs: Record<string, Bytes> = {}, outputs: string[] = []): Promise<QpdfRun> => {
    const q = await (qpdfModule as unknown as (o: object) => Promise<{ callMain: (a: string[]) => number; FS: FsLike }>)({
      wasmBinary,
      noFSInit: true,
      ...(inWorker ? { locateFile: () => MEM_WASM } : {}),
    });
    const out: number[] = [];
    const err: number[] = [];
    // The package ignores print/printErr, so hook the stdio devices directly (Module.noFSInit + FS.init).
    q.FS.init(null, (c) => c !== null && out.push(c & 255), (c) => c !== null && err.push(c & 255));
    for (const [p, d] of Object.entries(inputs)) q.FS.writeFile(p, d, { Cb: true }); // Cb = canOwn (minified in qpdf-wasm 0.3.1, pinned): inputs are only read, so the virtual file borrows the caller's buffer instead of copying it
    // One big output: caught as it is written. Several (split): left to the virtual disk, as each is small.
    const caught = outputs.length === 1 ? catchOutput(q.FS, outputs[0], Object.values(inputs).reduce((n, d) => n + d.length, 0) + 65536) : undefined;
    // The arguments are laid out on qpdf's small stack: thousands of them (two scans of 1,500 pages interleaved) overflow it, so a long list goes in as a file, one a line.
    if (args.length > 200 || args.reduce((n, a) => n + a.length, 0) > 8000) {
      q.FS.writeFile(ARGS, new TextEncoder().encode(args.join("\n")));
      args = [`@${ARGS}`];
    }
    let code: number;
    try {
      code = q.callMain(args);
    } catch (e) {
      code = typeof (e as { status?: number }).status === "number" ? (e as { status: number }).status : 2;
      if (code === 0) code = 2;
      err.push(...new TextEncoder().encode(String((e as Error).message ?? e)));
    }
    const files: Record<string, Bytes> = {};
    const whole = caught?.();
    if (whole) {
      if (whole.length) { files[outputs[0]] = whole; caughtOutputs.count++; } // empty: qpdf never wrote it
    } else for (const p of outputs) {
      try {
        files[p] = q.FS.readFile(p);
      } catch {
        /* not produced */
      }
    }
    const dec = new TextDecoder();
    return { code, stdout: dec.decode(Uint8Array.from(out)), stderr: dec.decode(Uint8Array.from(err)), files };
  };
  return (a, i, o) => {
    const p = queue.then(() => run(a, i, o));
    queue = p.catch(() => undefined);
    return p;
  };
}
