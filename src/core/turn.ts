// Pages whose text runs up, down or upside down in the file: a landscape sheet printed on a portrait page and shown turned (/Rotate 90),
// or drawn sideways. Reading such a page as if it were upright puts every word on its own line. Pure.

/** Quarter turns: the direction the page's text runs in the file, in degrees counted against the clock. */
export type Turn = 0 | 90 | 180 | 270;
type Mat = readonly number[];
interface Item { str: string; transform?: number[] }

const quarter = (a: number, b: number): Turn => ((((Math.round(Math.atan2(b, a) / (Math.PI / 2)) % 4) + 4) % 4) * 90) as Turn;

/** The direction most letters run in; `shown` (the page's /Rotate) decides for a page without text. */
export function textTurn(items: readonly Item[], shown = 0): Turn {
  const n: Record<Turn, number> = { 0: 0, 90: 0, 180: 0, 270: 0 };
  for (const it of items) if (it.transform && it.str.trim()) n[quarter(it.transform[0], it.transform[1])] += it.str.trim().length;
  const best = ([0, 90, 180, 270] as Turn[]).reduce((a, b) => (n[b] > n[a] ? b : a));
  return n[best] ? best : ((((Math.round(shown / 90) % 4) + 4) % 4) * 90) as Turn;
}

/** The matrix that sets text of that direction upright (y still goes up). */
export const UPRIGHT: Record<Turn, Mat> = { 0: [1, 0, 0, 1, 0, 0], 90: [0, -1, 1, 0, 0, 0], 180: [-1, 0, 0, -1, 0, 0], 270: [0, 1, -1, 0, 0, 0] };

/** `m` first, then `n` (PDF order). */
export const mulMat = (m: Mat, n: Mat): number[] => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];

/** The items as they are on an upright page; the same list when they already are. */
export function upright<T extends Item>(items: readonly T[], turn = textTurn(items)): T[] {
  return turn ? items.map((it) => (it.transform ? { ...it, transform: mulMat(it.transform, UPRIGHT[turn]) } : it)) : (items as T[]);
}

/** A box found on the upright page, back where it lies in the file. */
export function turnBack([x0, y0, x1, y1]: readonly [number, number, number, number], turn: Turn): [number, number, number, number] {
  if (turn === 90) return [-y1, x0, -y0, x1];
  if (turn === 180) return [-x1, -y1, -x0, -y0];
  if (turn === 270) return [y0, -x1, y1, -x0];
  return [x0, y0, x1, y1];
}
