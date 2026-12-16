import { configHash } from "@/domain/hash";
import {
  assertionId,
  Receipt,
  type Assertion,
  type AudioSource,
  type Expectation,
  type Snapshot,
  type TrackNo,
} from "@/domain/schemas";
import { readFileSync } from "node:fs";
export const tracks = (...on: number[]) =>
  Object.fromEntries([1, 2, 3, 4, 5, 6].map((t) => [t, on.includes(t)])) as AudioSource["tracks"];
export const src = (id: string, p: Partial<AudioSource> = {}): AudioSource => ({
  id,
  name: id,
  inputKind: "mic",
  active: "yes",
  muted: false,
  volumeDb: 0,
  monitor: "off",
  tracks: tracks(1),
  sceneMembership: [],
  flags: [],
  ...p,
});
export const snap = (sources: AudioSource[], p: Partial<Omit<Snapshot, "sources">> = {}): Snapshot => {
  const s = {
    schemaVersion: 1 as const,
    id: "s",
    mode: "fixture" as const,
    capturedAt: "2026-01-01T00:00:00Z",
    sources,
    recording: {
      active: "no" as const,
      mode: "standard-advanced" as const,
      selectedTracks: [1, 2, 3] as TrackNo[],
      container: "mkv",
    },
    stream: { active: "no" as const, configuredTrack: 1 as const },
    warnings: [],
    coverage: [],
    ...p,
  };
  return { ...s, configHash: configHash(s) };
};
export const want = (sourceId: string, track: TrackNo, expectation: Expectation = "present"): Assertion => ({
  id: assertionId(sourceId, track),
  sourceId,
  track,
  expectation,
  origin: "user",
  confirmed: true,
});
export const captured = (k: string) =>
  Receipt.parse(JSON.parse(readFileSync(`fixtures/captured/${k}.json`, "utf8")));
