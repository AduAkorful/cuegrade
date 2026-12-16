import type { Receipt } from "@/domain/schemas";
/** The same moment in another rehearsal: same source, same offset into its cue. Outside cues, keeps the distance from the previous one. */
export function alignTime(from: Receipt, to: Receipt, t: number): number {
  const sorted = [...from.windows].sort((a, b) => a.startSec - b.startSec),
    w = sorted.filter((x) => x.startSec <= t).at(-1);
  if (!w) return Math.min(t, to.durationSec);
  const m = to.windows.find((x) => x.sourceId === w.sourceId);
  return Math.max(0, Math.min(to.durationSec - 0.05, m ? m.startSec + (t - w.startSec) : t));
}
/** True when both runs cue the same sources, so a comparison is like for like. */
export const comparable = (a: Receipt, b: Receipt) => {
  const k = (r: Receipt) =>
    r.windows
      .map((w) => w.sourceId)
      .sort()
      .join();
  return k(a) === k(b);
};
