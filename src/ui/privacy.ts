import { netlog } from "../core/netlog";
import { seal } from "../core/seal";
export const VERSION = __APP_VERSION__;

export function badgeText(): string {
  if (seal.status === "sealed") {
    const after = netlog.after();
    const n = after.filter((e) => !e.blocked).length;
    const b = after.length - n;
    return `Sealed · ${n} ${n === 1 ? "request" : "requests"}${b ? ` · ${b} blocked` : ""}`;
  }
  return seal.status === "failed" ? "Not sealed" : "Getting ready…";
}

/** The visible seal label: calm and short. The full text (badgeText) stays as the accessible name. */
export function badgeShort(): string {
  if (seal.status === "sealed") {
    const n = netlog.after().filter((e) => !e.blocked).length;
    return n ? `${n} ${n === 1 ? "request" : "requests"}` : "Private";
  }
  return seal.status === "failed" ? "Not sealed" : "Getting ready…";
}
