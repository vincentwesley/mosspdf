// AutoCAD Color Index (ACI) to RGB. Indices 1-9 and 250-255 are fixed; 10-249 are 24 hues 15° apart, each in five shades
// with a full and a pale (one third saturation) variant. Built from that rule, not copied from a table.

const FIXED: Record<number, number> = {
  1: 0xff0000, 2: 0xffff00, 3: 0x00ff00, 4: 0x00ffff, 5: 0x0000ff, 6: 0xff00ff, 7: 0xffffff, 8: 0x414141, 9: 0x808080,
  250: 0x333333, 251: 0x505050, 252: 0x696969, 253: 0x828282, 254: 0xbebebe, 255: 0xffffff,
};
const SHADES = [255, 189, 129, 104, 79];

function hsv(hue: number, s: number, v: number): number {
  const c = v * s, hp = hue / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = v - c;
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const q = (n: number) => Math.min(255, Math.floor(n + m + 1e-9));
  return (q(r) << 16) | (q(g) << 8) | q(b);
}

/** RGB for an ACI index (1-255). Anything else (0 = BYBLOCK, 256 = BYLAYER, out of range) gives 7, white/black. */
export function aciToRgb(i: number): number {
  if (FIXED[i] !== undefined) return FIXED[i];
  if (i < 10 || i > 249) return FIXED[7];
  const group = Math.floor(i / 10) - 1, off = i % 10;
  return hsv(group * 15, off % 2 ? 1 / 3 : 1, SHADES[off >> 1]);
}
