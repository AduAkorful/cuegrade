import {
  ANALYZER_VERSION,
  type Assertion,
  type EvidenceAsset,
  type Receipt,
  type Snapshot,
  type StreamMapping,
  type TestWindow,
  type TrackNo,
} from "@/domain/schemas";
import { AppError } from "@/domain/errors";
import { contractHash } from "@/domain/hash";
import { mapFromMetadata, type ProbedAudio } from "./mapping";
import { THRESHOLDS as T, waveform, type TrackBlocks } from "./measure";
import { checkMeasurements, measureAll, validateWindows } from "./evaluate";

/** How a recording is opened and decoded. The app does this in the browser; the fixture scripts and tests use FFmpeg, which gives an independent second reading. */
export interface MediaKit<F> {
  probe(file: F): Promise<{ durationSec: number; audio: ProbedAudio[] }>;
  decode(
    file: F,
    s: ProbedAudio,
    signal?: AbortSignal,
  ): Promise<{ blocks: TrackBlocks; durationSec: number }>;
  hash(file: F, signal?: AbortSignal): Promise<string>;
  versions(): Promise<Record<string, string>>;
  /** Keeps a listening copy of each track and returns the receipt as stored. */
  save(r: Receipt, file: F, streams: ProbedAudio[]): Promise<Receipt>;
}
const round = (n: number) => Math.round(n * 1000) / 1000;

export interface AnalyzeInput<F> {
  file: F;
  kit: MediaKit<F>;
  snapshot: Snapshot;
  assertions: Assertion[];
  title: string;
  baseline: { startSec: number; endSec: number } | null;
  windows: TestWindow[];
  /** Length measured on the rehearsal clock; null when windows were placed by hand on the file itself. */
  wallSec: number | null;
  obsVersion?: string;
  platform?: string;
  provenance: Receipt["mediaProvenance"];
  mappings?: StreamMapping[];
  signal?: AbortSignal;
}
export async function analyzeRecording<F>(a: AnalyzeInput<F>): Promise<Receipt> {
  const info = await a.kit.probe(a.file);
  const bad = validateWindows(a.windows, Math.max(info.durationSec, a.wallSec ?? 0));
  if (bad) throw new AppError("BAD_WINDOWS", bad);
  const mappings = a.mappings ?? mapFromMetadata(info.audio, a.snapshot);
  const blocks = new Map<TrackNo, TrackBlocks>(),
    assets: EvidenceAsset[] = [];
  let durationSec = 0;
  for (const m of mappings) {
    const s = info.audio.find((x) => x.streamIndex === m.streamIndex);
    if (!s) throw new AppError("BAD_MAPPING", "A track was matched to a stream that isn't in the file.");
    const d = await a.kit.decode(a.file, s, a.signal);
    durationSec = Math.max(durationSec, d.durationSec);
    blocks.set(m.obsTrack, d.blocks);
    assets.push({ track: m.obsTrack, url: "", waveform: waveform(d.blocks, 480) });
  }
  const aligned = a.wallSec === null || Math.abs(durationSec - a.wallSec) <= T.alignmentSec;
  const { measurements, windows } = measureAll(
    blocks,
    mappings,
    a.windows,
    a.baseline,
    [...new Set(a.assertions.map((x) => x.track))],
    aligned,
  );
  const limitations = [
    "Covers this recording and these cue windows only.",
    "Doesn't test what remote viewers hear or what plays in headphones.",
    ...(a.windows.some((w) => w.exercise.basis === "none")
      ? ["No OBS input meters were available. Source activity is inferred from the other tracks."]
      : []),
    ...(aligned ? [] : ["The file length didn't match the check’s clock, so results are inconclusive."]),
    ...a.snapshot.coverage,
  ];
  const receipt: Receipt = {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    mode: a.snapshot.mode,
    createdAt: new Date().toISOString(),
    configHash: a.snapshot.configHash,
    contractHash: contractHash(a.assertions),
    contractTitle: a.title,
    assertions: a.assertions,
    recordingHash: await a.kit.hash(a.file, a.signal),
    durationSec: round(durationSec),
    snapshot: a.snapshot,
    windows,
    baselineWindow: a.baseline,
    mappings,
    measurements,
    checks: checkMeasurements(a.snapshot, a.assertions, measurements, windows),
    assets,
    limitations,
    analyzerVersion: ANALYZER_VERSION,
    thresholdVersion: T.version,
    toolVersions: {
      ...(await a.kit.versions()),
      ...(a.obsVersion ? { obs: a.obsVersion } : {}),
      ...(a.platform ? { os: a.platform } : {}),
    },
    mediaProvenance: a.provenance,
  };
  return a.kit.save(receipt, a.file, info.audio);
}
