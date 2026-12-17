import { z } from "zod/v4";

export const LIMITS = {
  sources: 32,
  assertions: 192,
  intentChars: 600,
  labelChars: 80,
  mediaBytes: 2 * 1024 ** 3,
  mediaSeconds: 300,
  nodes: 60,
} as const;
export const ANALYZER_VERSION = "cuegrade-analyzer/1";

export const TRACKS = [1, 2, 3, 4, 5, 6] as const;
export const TrackNo = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
]);
export type TrackNo = z.infer<typeof TrackNo>;
export const Tri = z.enum(["yes", "no", "unknown"]);
export type Tri = z.infer<typeof Tri>;
export const Mode = z.enum(["live-obs", "imported", "fixture"]);
export type Mode = z.infer<typeof Mode>;
export const Verdict = z.enum(["pass", "fail", "unknown", "not-applicable"]);
export type Verdict = z.infer<typeof Verdict>;
export const MonitorMode = z.enum(["off", "only", "both", "unknown"]);
export type MonitorMode = z.infer<typeof MonitorMode>;

const Tracks = z.object({
  1: z.boolean().nullable(),
  2: z.boolean().nullable(),
  3: z.boolean().nullable(),
  4: z.boolean().nullable(),
  5: z.boolean().nullable(),
  6: z.boolean().nullable(),
});
export type TrackMap = z.infer<typeof Tracks>;

/** The three bands of OBS's own 3-band equalizer, in dB. `on` is the filter's switch, so an undo can put back exactly what was there. */
export const Tone = z.object({
  low: z.number().min(-20).max(20),
  mid: z.number().min(-20).max(20),
  high: z.number().min(-20).max(20),
  on: z.boolean(),
});
export type Tone = z.infer<typeof Tone>;
/** OBS's audio filters that Cuegrade reads and changes. */
export const FilterKind = z.enum([
  "noise_suppress_filter",
  "noise_suppress_filter_v2",
  "noise_gate_filter",
  "expander_filter",
  "compressor_filter",
  "limiter_filter",
  "gain_filter",
  "upward_compressor_filter",
  "invert_polarity_filter",
]);
export type FilterKind = z.infer<typeof FilterKind>;
export const FilterState = z.object({
  on: z.boolean(),
  settings: z.record(z.string().max(40), z.union([z.number(), z.string().max(200), z.boolean()])),
});
export type FilterState = z.infer<typeof FilterState>;
export const SourceFilter = FilterState.extend({ name: z.string().max(200), kind: FilterKind });
export type SourceFilter = z.infer<typeof SourceFilter>;
/** OBS allows more, but a bigger boost than this mostly amplifies noise. */
export const VOLUME_MAX_DB = 20;

/** What a source is, in everyday terms. */
export const SourceKind = z.enum(["voice", "guest", "game", "music", "crew", "call"]);
export type SourceKind = z.infer<typeof SourceKind>;
export const AudioSource = z.object({
  id: z.string().min(1).max(64),
  obsUuid: z.string().optional(),
  /** What Cuegrade calls it: the person's label when there is one, otherwise the name in OBS. */
  name: z.string().max(LIMITS.labelChars),
  /** Only on labelled sources: the name in OBS, what the person said it is, and whether they typed the label. */
  obsName: z.string().max(LIMITS.labelChars).optional(),
  kind: SourceKind.optional(),
  typed: z.boolean().optional(),
  inputKind: z.string().max(80),
  active: Tri,
  muted: z.boolean().nullable(),
  volumeDb: z.number().nullable(),
  monitor: MonitorMode,
  tracks: Tracks,
  /** Cuegrade's own equalizer on this source. Null = none added; missing = not read. Filters the user made are only flagged. */
  tone: Tone.nullable().optional(),
  /** Every filter of a known kind, the person's own included. Missing = not read. */
  effects: z.array(SourceFilter).max(32).optional(),
  /** 0 is hard left, 1 hard right. */
  balance: z.number().nullable().optional(),
  /** Milliseconds OBS holds this source back. */
  sync: z.number().nullable().optional(),
  sceneMembership: z.array(z.string()),
  flags: z.array(z.string()),
});
export type AudioSource = z.infer<typeof AudioSource>;

export const Snapshot = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  mode: Mode,
  capturedAt: z.string(),
  obsVersion: z.string().optional(),
  rpcVersion: z.number().optional(),
  profile: z.string().optional(),
  scene: z.string().optional(),
  sources: z.array(AudioSource).max(LIMITS.sources),
  recording: z.object({
    active: Tri,
    mode: z.enum(["standard-advanced", "other", "unknown"]),
    selectedTracks: z.array(TrackNo).nullable(),
    trackNames: z.record(z.string(), z.string()).optional(),
    container: z.string().nullable(),
  }),
  stream: z.object({ active: Tri, configuredTrack: TrackNo.nullable() }),
  warnings: z.array(z.string()),
  coverage: z.array(z.string()),
  configHash: z.string(),
});
export type Snapshot = z.infer<typeof Snapshot>;

export const Expectation = z.enum(["present", "absent"]);
export type Expectation = z.infer<typeof Expectation>;
export const Assertion = z.object({
  id: z.string(),
  sourceId: z.string(),
  track: TrackNo,
  expectation: Expectation,
  origin: z.enum(["user", "model-proposed", "template"]),
  confirmed: z.boolean(),
});
export type Assertion = z.infer<typeof Assertion>;
export const assertionId = (sourceId: string, track: TrackNo) => `${sourceId}:t${track}`;

export const ProductionContract = z
  .object({
    id: z.string(),
    revision: z.number().int().nonnegative(),
    title: z.string().max(120),
    assertions: z.array(Assertion).max(LIMITS.assertions),
    confirmedAt: z.string().optional(),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    for (const a of c.assertions) {
      const k = assertionId(a.sourceId, a.track);
      if (seen.has(k)) ctx.addIssue({ code: "custom", message: `More than one requirement for ${k}` });
      seen.add(k);
    }
  });
export type ProductionContract = z.infer<typeof ProductionContract>;

export const PatchOperation = z.discriminatedUnion("field", [
  z.object({
    field: z.literal("muted"),
    sourceId: z.string(),
    before: z.boolean(),
    after: z.boolean(),
    reason: z.string(),
  }),
  z.object({
    field: z.literal("monitor"),
    sourceId: z.string(),
    before: MonitorMode,
    after: z.enum(["off", "only", "both"]),
    reason: z.string(),
  }),
  z.object({
    field: z.literal("tracks"),
    sourceId: z.string(),
    before: Tracks,
    after: Tracks,
    reason: z.string(),
  }),
  z.object({
    field: z.literal("volume"),
    sourceId: z.string(),
    before: z.number(),
    after: z.number().min(-60).max(VOLUME_MAX_DB),
    reason: z.string(),
  }),
  z.object({
    field: z.literal("tone"),
    sourceId: z.string(),
    before: Tone.nullable(),
    after: Tone.nullable(),
    reason: z.string(),
  }),
  z.object({
    field: z.literal("filter"),
    sourceId: z.string(),
    name: z.string().min(1).max(200),
    kind: FilterKind,
    before: FilterState.nullable(),
    after: FilterState.nullable(),
    reason: z.string(),
  }),
  z.object({
    field: z.literal("balance"),
    sourceId: z.string(),
    before: z.number(),
    after: z.number().min(0).max(1),
    reason: z.string(),
  }),
  z.object({
    field: z.literal("sync"),
    sourceId: z.string(),
    before: z.number(),
    after: z.number().int().min(-950).max(20_000),
    reason: z.string(),
  }),
]);
export type PatchOperation = z.infer<typeof PatchOperation>;

export const Patch = z.object({
  id: z.string(),
  baseHash: z.string(),
  operations: z
    .array(PatchOperation)
    .min(1)
    .max(LIMITS.sources * 5),
  createdAt: z.string(),
  state: z.enum(["proposed", "applied", "rejected", "partial", "rolled-back"]),
});
export type Patch = z.infer<typeof Patch>;

/** What proves the source really made sound during its window. */
export const Exercise = z.object({
  basis: z.enum(["obs-input-meter", "cross-track", "none"]),
  peakDbfs: z.number().nullable(),
  /** Loudest other source during the window, when meters were available. */
  othersPeakDbfs: z.number().nullable(),
});
export type Exercise = z.infer<typeof Exercise>;

export const TestWindow = z.object({
  id: z.string(),
  sourceId: z.string(),
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  exercise: Exercise,
});
export type TestWindow = z.infer<typeof TestWindow>;

export const StreamMapping = z.object({
  obsTrack: TrackNo,
  streamIndex: z.number().int().nonnegative(),
  audioOrdinal: z.number().int().nonnegative(),
  basis: z.enum(["confirmed-user", "verified-metadata"]),
});
export type StreamMapping = z.infer<typeof StreamMapping>;

export const Measurement = z.object({
  id: z.string(),
  sourceId: z.string(),
  track: TrackNo,
  streamIndex: z.number().nullable(),
  windowId: z.string(),
  /** null = digital silence */
  rmsDbfs: z.number().nullable(),
  peakDbfs: z.number().nullable(),
  baselineDbfs: z.number().nullable(),
  signal: z.enum(["present", "absent", "unknown", "track-missing"]),
  reason: z.string(),
});
export type Measurement = z.infer<typeof Measurement>;

export const CheckResult = z.object({
  assertionId: z.string(),
  layer: z.enum(["configuration", "measurement"]),
  verdict: Verdict,
  reasonCode: z.string(),
  explanation: z.string(),
  evidenceRefs: z.array(z.string()),
});
export type CheckResult = z.infer<typeof CheckResult>;

export const EvidenceAsset = z.object({
  track: TrackNo,
  url: z.string(),
  /** Real min/max envelope from decoded PCM: [min,max] per bin, -1..1 */
  waveform: z.array(z.tuple([z.number(), z.number()])),
});
export type EvidenceAsset = z.infer<typeof EvidenceAsset>;

export const Receipt = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  mode: Mode,
  createdAt: z.string(),
  configHash: z.string(),
  contractHash: z.string(),
  contractTitle: z.string(),
  assertions: z.array(Assertion),
  recordingHash: z.string(),
  durationSec: z.number(),
  snapshot: Snapshot,
  windows: z.array(TestWindow),
  baselineWindow: z.object({ startSec: z.number(), endSec: z.number() }).nullable(),
  mappings: z.array(StreamMapping),
  measurements: z.array(Measurement),
  checks: z.array(CheckResult),
  assets: z.array(EvidenceAsset),
  limitations: z.array(z.string()),
  analyzerVersion: z.string(),
  thresholdVersion: z.string(),
  toolVersions: z.record(z.string(), z.string()),
  mediaProvenance: z.enum(["captured-obs", "synthetic", "user-file"]),
});
export type Receipt = z.infer<typeof Receipt>;
