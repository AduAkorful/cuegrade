/** What the person calls their sources. Labels live in Cuegrade only: nothing is renamed in OBS, and writes go by OBS's own ids. */
import type { AudioSource, Snapshot, SourceKind } from "@/domain/schemas";

export interface Label {
  name: string;
  kind: SourceKind | null;
  /** The person typed this name, so it never leaves the computer. */
  typed: boolean;
}
export type Labels = Record<string, Label>;
export const LABEL_CHARS = 40;
/** What each one-tap answer to "Who is this?" says, and what the source is called afterwards. */
export const ANSWERS: { kind: SourceKind; say: string; name: string }[] = [
  { kind: "voice", say: "Me", name: "My mic" },
  { kind: "guest", say: "Guest", name: "Guest" },
  { kind: "music", say: "Music", name: "Music" },
  { kind: "game", say: "Game", name: "Game" },
  { kind: "call", say: "Call", name: "Call" },
  { kind: "crew", say: "Producer", name: "Producer" },
];
/** Puts the labels on a snapshot. Safe to repeat, and an empty set restores OBS's own names. */
export const labelled = (snap: Snapshot, labels: Labels): Snapshot =>
  snap.mode === "fixture"
    ? snap
    : {
        ...snap,
        sources: snap.sources.map(({ obsName, kind: _k, typed: _t, ...s }) => {
          const l = labels[s.id],
            name = obsName ?? s.name;
          return l
            ? { ...s, name: l.name, obsName: name, typed: l.typed, ...(l.kind ? { kind: l.kind } : {}) }
            : { ...s, name };
        }),
      };
/** Two sources never share a name, or a request couldn't tell them apart. */
export function freeName(want: string, id: string, sources: AudioSource[]): string {
  const base = want.replace(/\s+/g, " ").trim().slice(0, LABEL_CHARS),
    taken = new Set(
      sources.flatMap((s) => (s.id === id ? [] : [s.name, s.obsName ?? s.name])).map((n) => n.toLowerCase()),
    );
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  return name;
}
