import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { Assertion, Snapshot } from "./schemas";

/** JSON with sorted keys, so equal values always serialise identically. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
export const digest = (v: unknown) => bytesToHex(sha256(utf8ToBytes(canonical(v)))).slice(0, 16);

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : 1);

/** Only settings that can change what is recorded. Names, timestamps and connection state are excluded. */
export const configHash = (s: Omit<Snapshot, "configHash">) =>
  digest({
    profile: s.profile,
    scene: s.scene,
    recording: {
      mode: s.recording.mode,
      container: s.recording.container,
      tracks: s.recording.selectedTracks && [...s.recording.selectedTracks].sort(),
    },
    streamTrack: s.stream.configuredTrack,
    sources: [...s.sources]
      .sort(byId)
      .map(
        ({
          id,
          inputKind,
          active,
          muted,
          volumeDb,
          monitor,
          tracks,
          tone,
          effects,
          balance,
          sync,
          flags,
        }) => ({
          id,
          inputKind,
          active,
          muted,
          volumeDb: volumeDb === null ? null : Math.round(volumeDb * 100) / 100,
          monitor,
          tracks,
          tone: tone ?? undefined,
          effects: effects?.length ? effects : undefined,
          balance: balance != null && balance !== 0.5 ? balance : undefined,
          sync: sync || undefined,
          flags: [...flags].sort(),
        }),
      ),
  });

/** Order-independent; confirmation and origin do not change what is being asked for. */
export const contractHash = (assertions: Assertion[]) =>
  digest(
    [...assertions].sort(byId).map(({ sourceId, track, expectation }) => ({ sourceId, track, expectation })),
  );
