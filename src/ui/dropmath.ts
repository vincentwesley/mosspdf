// Pure maths for drag-to-reorder: where a drop lands, how the others shift, how fast to auto-scroll.
export interface Rect { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

const cy = (r: Rect) => r.y + r.h / 2;
const sameRow = (a: Rect, b: Rect) => cy(b) > a.y && cy(b) < a.y + a.h;
/** One item per row (a list, not a grid). */
export const isColumn = (rs: Rect[]): boolean => rs.every((r, i) => i === 0 || !sameRow(rs[i - 1], r));

/** Where to insert (0..n) among `slots` (the layout without the dragged items): the gap nearest the pointer, in 2D. */
export function insertionIndex(slots: Rect[], x: number, y: number): number {
  if (!slots.length) return 0;
  if (isColumn(slots)) return slots.filter((r) => cy(r) < y).length;
  let best = 0, bd = Infinity;
  const gap = (k: number, gx: number, gy: number) => { const d = (gx - x) ** 2 + (gy - y) ** 2; if (d < bd) { bd = d; best = k; } };
  slots.forEach((r, i) => {
    const prev = slots[i - 1], next = slots[i + 1];
    if (!prev || !sameRow(prev, r)) gap(i, r.x, cy(r)); else gap(i, (prev.x + prev.w + r.x) / 2, cy(r));
    if (!next || !sameRow(r, next)) gap(i + 1, r.x + r.w, cy(r));
  });
  return best;
}

/** `arr` with the items at indexes `dragged` taken out and put back, in their old order, at `at` among the rest. */
export function reorder<T>(arr: T[], dragged: number[], at: number): T[] {
  const d = new Set(dragged);
  const rest = arr.filter((_, i) => !d.has(i));
  return [...rest.slice(0, at), ...arr.filter((_, i) => d.has(i)), ...rest.slice(at)];
}

/** Move the items at indexes `dragged` so the first lands at 1-based `pos` (clamped). */
export const moveTo = <T>(arr: T[], dragged: number[], pos: number): T[] =>
  reorder(arr, dragged, Math.min(Math.max(pos - 1, 0), arr.length - dragged.length));

/** Where each item (by current index) sits once `dragged` are dropped at `at`: the gap opens there, the rest slide. */
export function previewPositions(rects: Rect[], dragged: number[], at: number): Pt[] {
  const order = reorder(rects.map((_, i) => i), dragged, at); // order[slot] = current index
  const out: Pt[] = new Array(rects.length);
  if (isColumn(rects)) { // rows can differ in height: stack them
    const gap = rects.length > 1 ? rects[1].y - rects[0].y - rects[0].h : 0;
    let y = rects[0]?.y ?? 0;
    for (const i of order) { out[i] = { x: rects[i].x, y }; y += rects[i].h + gap; }
  } else order.forEach((i, slot) => { out[i] = { x: rects[slot].x, y: rects[slot].y }; });
  return out;
}

/** Scroll step per frame for a pointer at `pos` in a viewport `size` long: 0 in the middle, faster the closer to (or past) an edge. */
export function autoScrollSpeed(pos: number, size: number, zone = 90, max = 24): number {
  if (pos < zone) return -max * Math.min(1, (zone - pos) / zone);
  if (pos > size - zone) return max * Math.min(1, (pos - (size - zone)) / zone);
  return 0;
}
