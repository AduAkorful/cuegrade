/** The contract in the words the screen uses: who is in the mix, who stays out, and who also gets a track alone. */
import {
  TRACKS,
  assertionId,
  type Assertion,
  type Expectation,
  type Snapshot,
  type TrackNo,
} from "@/domain/schemas";
import { evaluateRoute, recordedTracks } from "./routes";

export type Want = "in" | "out" | null;
/** The track that carries the full mix: the one with the most sources on it. */
export function mixTrack(snap: Snapshot, a: Assertion[]): TrackNo {
  const count = (t: TrackNo) => a.filter((x) => x.track === t && x.expectation === "present").length;
  const best = [...TRACKS].sort((x, y) => count(y) - count(x) || x - y)[0]!;
  return count(best) > 1 ? best : (recordedTracks(snap)[0] ?? 1);
}
export const wantOf = (a: Assertion[], id: string, mix: TrackNo): Want => {
  const mine = a.filter((x) => x.sourceId === id),
    m = mine.find((x) => x.track === mix);
  return m
    ? m.expectation === "present"
      ? "in"
      : mine.some((x) => x.expectation === "present")
        ? "in"
        : "out"
    : mine.some((x) => x.expectation === "present")
      ? "in"
      : mine.length
        ? "out"
        : null;
};
/** Tracks that belong to one source only. */
export const solos = (a: Assertion[], mix: TrackNo) =>
  TRACKS.flatMap((t) => {
    const on = a.filter((x) => x.track === t && x.expectation === "present");
    return t !== mix && on.length === 1 ? [{ track: t, sourceId: on[0]!.sourceId }] : [];
  });
export const tracksIn = (snap: Snapshot, a: Assertion[]) =>
  TRACKS.filter((t) => recordedTracks(snap).includes(t) || a.some((x) => x.track === t));

const make = (sourceId: string, track: TrackNo, expectation: Expectation): Assertion => ({
  id: assertionId(sourceId, track),
  sourceId,
  track,
  expectation,
  origin: "user",
  confirmed: true,
});
const replace = (a: Assertion[], next: Assertion[]) => {
  const ids = new Set(next.map((x) => x.id));
  return [...a.filter((x) => !ids.has(x.id)), ...next];
};
/** In: on the mix, and off every track that belongs to someone else. Out: on no track at all. */
export function setWant(
  snap: Snapshot,
  a: Assertion[],
  id: string,
  want: "in" | "out",
  remembered?: Assertion[],
): Assertion[] {
  const mix = mixTrack(snap, a),
    rest = a.filter((x) => x.sourceId !== id);
  if (want === "out") return [...rest, ...tracksIn(snap, a).map((t) => make(id, t, "absent"))];
  const others = new Set(solos(rest, mix).map((s) => s.track));
  if (
    remembered?.some((x) => x.expectation === "present") &&
    !remembered.some((x) => x.expectation === "present" && others.has(x.track))
  )
    return [...rest, ...remembered];
  return [
    ...rest,
    make(id, mix, "present"),
    ...tracksIn(snap, a)
      .filter((t) => others.has(t))
      .map((t) => make(id, t, "absent")),
  ];
}
export const setCell = (a: Assertion[], id: string, track: TrackNo, e: Expectation) =>
  replace(a, [make(id, track, e)]);
/** Only read off OBS: nobody has asked for it or agreed to it yet. */
export const observed = (a: Assertion) => a.origin === "template" && !a.confirmed;
/** What OBS is set to do now, written as a contract for the person to agree with or change. A source is only left out when a known setting keeps it off; an export that doesn't mention something isn't proof. */
export function draftFrom(snap: Snapshot, ids: string[]): Assertion[] {
  const all = recordedTracks(snap),
    mix = all[0] ?? 1;
  return ids.flatMap((id) => {
    const on = all.filter((t) => !evaluateRoute(snap, id, t).blockers.length),
      list = on.length
        ? [
            make(id, mix, on.includes(mix) ? "present" : "absent"),
            ...on.filter((t) => t !== mix).map((t) => make(id, t, "present")),
          ]
        : all.map((t) => make(id, t, "absent"));
    return list.map((x) => ({ ...x, origin: "template" as const, confirmed: false }));
  });
}
/** Requirements from a generated reply only touch the cells they name; everything else stays as it was. */
export const mergeWishes = (a: Assertion[], next: Assertion[]) => replace(a, next);
