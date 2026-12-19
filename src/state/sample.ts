import { contractHash } from "@/domain/hash";
import {
  assertionId,
  type Assertion,
  type Expectation,
  type Receipt,
  type Snapshot,
  type Tone,
  type TrackNo,
} from "@/domain/schemas";
import { checkMeasurements } from "@/proof/evaluate";
import replays from "../../fixtures/generated/index.json";

const load = {
  baseline: () => import("../../fixtures/captured/baseline.json"),
  "guest-both": () => import("../../fixtures/captured/guest-both.json"),
  "guest-off": () => import("../../fixtures/captured/guest-off.json"),
  "talkback-only": () => import("../../fixtures/captured/talkback-only.json"),
  "all-both": () => import("../../fixtures/captured/all-both.json"),
  "all-off": () => import("../../fixtures/captured/all-off.json"),
  "regression-muted": () => import("../../fixtures/captured/regression-muted.json"),
  "stream-baseline": () => import("../../fixtures/captured/stream-baseline.json"),
  "stream-game": () => import("../../fixtures/captured/stream-game.json"),
  "stream-discord": () => import("../../fixtures/captured/stream-discord.json"),
  "stream-both": () => import("../../fixtures/captured/stream-both.json"),
  "stream-loud": () => import("../../fixtures/captured/stream-loud.json"),
  "stream-warm": () => import("../../fixtures/captured/stream-warm.json"),
};
export type CaptureKey = keyof typeof load;
const toSample = (r: Receipt, key: string): Receipt => ({
  ...r,
  id: `sample-${key}`,
  mode: "fixture",
  snapshot: { ...r.snapshot, mode: "fixture" },
});
export const capture = async (k: CaptureKey) => toSample((await load[k]()).default as unknown as Receipt, k);
/** The captured run made with exactly these settings, or null. Nothing is synthesised for other setups. */
export async function captureFor({
  configHash: hash,
}: Pick<Snapshot, "configHash">): Promise<Receipt | null> {
  for (const k of Object.keys(load) as CaptureKey[]) {
    const r = await capture(k);
    if (r.configHash === hash) return r;
  }
  return null;
}

/** Settings that have a recording, once they are loaded. Until then nothing is ruled out. */
let known: Set<string> | null = null;
export const loadKnown = async () => {
  known ??= new Set(
    await Promise.all((Object.keys(load) as CaptureKey[]).map(async (k) => (await capture(k)).configHash)),
  );
};
export const isRecorded = ({ configHash: hash }: Pick<Snapshot, "configHash">) => !known || known.has(hash);

/** Judges the same measurements against different requirements. The audio and numbers don't change. */
export const recheck = (r: Receipt, assertions: Assertion[], title: string): Receipt => ({
  ...r,
  assertions,
  contractTitle: title,
  contractHash: contractHash(assertions),
  checks: checkMeasurements(r.snapshot, assertions, r.measurements, r.windows),
});

type Row = [name: string, t1: Expectation, t2: Expectation, t3: Expectation];
const P = "present",
  A = "absent";
export interface Sample {
  id: "interview" | "stream";
  title: string;
  detail: string;
  source: string;
  start: CaptureKey;
  rows: Row[];
  /** Plain words for this particular story. Every other setup gets the general wording. */
  copy: {
    missing: string;
    leak: string;
    missingNote: string;
    leakNote: string;
    /** The sources the two notes are about. Any other source gets the general wording. */
    missingWho: string;
    leakWho: string;
    fixTitle: string;
    fixNote: string;
  };
  /** The only sound changes that were really recorded for this sample. */
  sound?: { source: string; volumeDb: number; tone: Tone };
}
export const SAMPLES: Sample[] = [
  {
    id: "interview",
    title: "An interview",
    detail: "The guest was never recorded.",
    source: "Sample interview, recorded in OBS",
    start: "baseline",
    rows: [
      ["Host", P, P, A],
      ["Guest", P, A, P],
      ["Music", P, A, A],
      ["Talkback", A, A, A],
    ],
    copy: {
      missing: "Someone’s missing.",
      leak: "Someone’s listening in.",
      missingNote: "Your guest was talking here.",
      leakNote: "Your producer’s private channel.",
      missingWho: "Guest",
      leakWho: "Talkback",
      fixTitle: "They were only in your headphones.",
      fixNote: "You heard every word. OBS didn’t record any of it.",
    },
  },
  {
    id: "stream",
    title: "A game stream",
    detail: "The game has no sound, and a private call is in the mix.",
    source: "Sample game stream, recorded in OBS",
    start: "stream-baseline",
    rows: [
      ["Mic", P, P, A],
      ["Game", P, A, P],
      ["Music", P, A, A],
      ["Discord", A, A, A],
    ],
    copy: {
      missing: "Your game is silent.",
      leak: "Your private call is in here.",
      missingNote: "Your game was playing here.",
      leakNote: "Your friend thinks this is private.",
      missingWho: "Game",
      leakWho: "Discord",
      fixTitle: "OBS wasn’t recording it.",
      fixNote: "You can hear the game on your PC, but in OBS it isn’t ticked for any recording track.",
    },
    sound: { source: "Mic", volumeDb: 0, tone: { low: 5, mid: 0, high: -4, on: true } },
  },
];
export const sampleOf = (id: string | null) => SAMPLES.find((s) => s.id === id) ?? null;
export const sampleContract = (e: Sample, s: Snapshot): Assertion[] =>
  e.rows.flatMap(([n, ...x]) => {
    const id = s.sources.find((y) => y.name === n)!.id;
    return x.map((expectation, i) => ({
      id: assertionId(id, (i + 1) as TrackNo),
      sourceId: id,
      track: (i + 1) as TrackNo,
      expectation,
      origin: "template" as const,
      confirmed: true,
    }));
  });
/** The disposable OBS also holds the other sample's sources, switched off. They aren't part of this story. */
export const sampleOrder = (e: Sample, s: Snapshot) =>
  e.rows.map(([n]) => s.sources.find((x) => x.name === n)!.id);

export interface Replay {
  intent: string;
  configHash: string;
  program: string;
  model: string;
  capturedAt: string;
  ms: number;
}
/** Case, punctuation and spacing don't change what was asked. */
const words = (t: string) =>
  t
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .trim();
/** Two requests that say the same thing in the same words. */
export const sameWords = (a: string, b: string) => words(a) === words(b);
/** Only real model output recorded by scripts/capture-generated.ts, matched to the same words and the same settings. */
export const replayFor = (intent: string, hash: string) =>
  (replays as Replay[]).find((r) => r.configHash === hash && words(r.intent) === words(intent)) ?? null;
/** The requests that have a recorded answer for this exact setup. */
export const recordedFor = (hash: string) =>
  (replays as Replay[]).filter((r) => r.configHash === hash).map((r) => r.intent);
