// Fails when built output exceeds size budgets. Run after the build: `npm run check:budgets`.
// Budgets live in budgets.json beside the project root (raw bytes in KB, not gzip). Directory key `dir:<name>` sums files under any folder of that name.
// Key `match:<regex>` sums the files whose path matches and leaves them out of the extension totals: an opt-in engine (IFC) gets its own line.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist", import.meta.url));
const budgets = JSON.parse(readFileSync(new URL("../budgets.json", import.meta.url), "utf8"));
const KB = 1024;

const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const sum = (fs) => fs.reduce((n, f) => n + statSync(f).size, 0);
const files = walk(dist);

const matchers = new Map(Object.keys(budgets).filter((k) => k.startsWith("match:")).map((k) => [k, new RegExp(k.slice(6))]));
const own = (f) => [...matchers.values()].some((re) => re.test(f));

let bad = false;
for (const [key, maxKb] of Object.entries(budgets).filter(([k]) => k !== "main-gzip")) {
  const sel = key.startsWith("dir:")
    ? files.filter((f) => f.split(/[\\/]/).includes(key.slice(4)))
    : key.startsWith("match:")
      ? files.filter((f) => matchers.get(key).test(f))
      : files.filter((f) => extname(f) === key && !own(f));
  const size = sum(sel);
  const over = size > maxKb * KB;
  bad ||= over;
  console.log(`${over ? "FAIL" : "ok  "} ${key}: ${(size / KB).toFixed(1)} KB / ${maxKb} KB`);
}
// Main-thread bundle: small, and pdf-lib (ops worker only) must not leak into it (A-BLD-5).
const main = files.filter((f) => /[\\/]assets[\\/](index|pdf|sw-update|all)-[\w-]+\.js$/.test(f));
// Boot JS = the entry plus the chunks index.html preloads (shared code rollup splits out): what the first paint downloads.
const boot = [...readFileSync(join(dist, "index.html"), "utf8").matchAll(/rel="modulepreload"[^>]*href="\/(assets\/[^"]+)"/g)].map((m) => join(dist, m[1])).concat(main.filter((f) => /index-/.test(f)));
const gz = boot.reduce((n, f) => n + gzipSync(readFileSync(f)).length, 0);
const leak = main.filter((f) => /setProducer|embedFont|updateMetadata/.test(readFileSync(f, "utf8")));
const gzMax = budgets["main-gzip"] ?? 40;
console.log(`${gz > gzMax * KB ? "FAIL" : "ok  "} boot JS (index + preloaded chunks) gzip: ${(gz / KB).toFixed(1)} KB / ${gzMax} KB`);
console.log(`${leak.length ? "FAIL" : "ok  "} pdf-lib not in the main-thread bundle${leak.length ? ": " + leak.join(", ") : ""}`);
bad ||= gz > gzMax * KB || leak.length > 0;
process.exit(bad ? 1 : 0);