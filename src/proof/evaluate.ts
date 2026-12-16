import type {
  Assertion,
  CheckResult,
  Measurement,
  Snapshot,
  StreamMapping,
  TestWindow,
  TrackNo,
} from "@/domain/schemas";
import { evaluateRoute, explain } from "@/engine/routes";
import { THRESHOLDS as T, judge, windowStats, type TrackBlocks } from "./measure";

const fin = (v: number) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
export const measurementId = (sourceId: string, track: TrackNo) => `m:${sourceId}:t${track}`;

export function validateWindows(
  windows: { sourceId: string; startSec: number; endSec: number }[],
  durationSec: number,
): string | null {
  const sorted = [...windows].sort((a, b) => a.startSec - b.startSec);
  for (const [i, w] of sorted.entries()) {
    if (w.endSec - w.startSec < T.minWindowSec + 2 * T.guardSec) return "Each cue needs at least one second.";
    if (w.endSec > durationSec + 0.05) return "A cue runs past the end of the recording.";
    if (i && w.startSec < sorted[i - 1]!.endSec) return "Two cues overlap. Give each source its own moment.";
  }
  return null;
}

/** Measures every source window on every mapped track. Window exercise is upgraded from cross-track evidence when meters weren't available. */
export function measureAll(
  tracks: Map<TrackNo, TrackBlocks>,
  mappings: StreamMapping[],
  windows: TestWindow[],
  baseline: { startSec: number; endSec: number } | null,
  wantedTracks: TrackNo[],
  aligned = true,
) {
  const all = [...new Set([...mappings.map((m) => m.obsTrack), ...wantedTracks])].sort();
  const measurements: Measurement[] = [];
  const outWindows: TestWindow[] = [];
  for (const w of windows) {
    const row: Measurement[] = all.map((track) => {
      const base = { id: measurementId(w.sourceId, track), sourceId: w.sourceId, track, windowId: w.id };
      const map = mappings.find((m) => m.obsTrack === track),
        blocks = tracks.get(track);
      if (!map || !blocks)
        return {
          ...base,
          streamIndex: null,
          rmsDbfs: null,
          peakDbfs: null,
          baselineDbfs: null,
          signal: "track-missing" as const,
          reason: `The file has no stream for track ${track}.`,
        };
      const cue = windowStats(blocks, w.startSec + T.guardSec, w.endSec - T.guardSec);
      const quiet = baseline && windowStats(blocks, baseline.startSec, baseline.endSec);
      if (!cue)
        return {
          ...base,
          streamIndex: map.streamIndex,
          rmsDbfs: null,
          peakDbfs: null,
          baselineDbfs: null,
          signal: "unknown" as const,
          reason: "This cue lies outside the recording.",
        };
      const j = aligned
        ? judge(cue, quiet)
        : {
            signal: "unknown" as const,
            reason: "The recording length doesn't match the check’s clock, so cue timing is uncertain.",
          };
      return {
        ...base,
        streamIndex: map.streamIndex,
        rmsDbfs: fin(cue.rmsDb),
        peakDbfs: fin(cue.peakDb),
        baselineDbfs: quiet ? fin(quiet.rmsDb) : null,
        ...j,
      };
    });
    let exercise = w.exercise;
    if (exercise.basis === "none") {
      const heard = row.filter((m) => m.signal === "present");
      if (heard.length)
        exercise = {
          basis: "cross-track",
          peakDbfs: Math.max(...heard.map((m) => m.peakDbfs ?? -120)),
          othersPeakDbfs: null,
        };
    }
    outWindows.push({ ...w, exercise });
    measurements.push(...row);
  }
  return { measurements, windows: outWindows };
}

export const wasExercised = (w: TestWindow) =>
  w.exercise.basis !== "none" && w.exercise.peakDbfs !== null && w.exercise.peakDbfs >= T.exercisePeak;
/** True unless a meter showed another source sounding in the same window. */
export const wasIsolated = (w: TestWindow) =>
  w.exercise.othersPeakDbfs === null || w.exercise.othersPeakDbfs <= T.isolationPeak;

export function checkMeasurements(
  snap: Snapshot,
  assertions: Assertion[],
  measurements: Measurement[],
  windows: TestWindow[],
): CheckResult[] {
  return assertions.map((a) => {
    const name = snap.sources.find((s) => s.id === a.sourceId)?.name ?? "This source";
    const w = windows.find((x) => x.sourceId === a.sourceId),
      m = measurements.find((x) => x.sourceId === a.sourceId && x.track === a.track);
    const res = (verdict: CheckResult["verdict"], reasonCode: string, explanation: string): CheckResult => ({
      assertionId: a.id,
      layer: "measurement",
      verdict,
      reasonCode,
      explanation,
      evidenceRefs: m ? [m.id] : [],
    });
    const want = a.expectation === "present";
    if (!w || !m) return res("unknown", "NOT_TESTED", `${name} had no turn in this check.`);
    if (m.signal === "track-missing") {
      const off = snap.recording.selectedTracks !== null && !snap.recording.selectedTracks.includes(a.track);
      if (!off)
        return res(
          "unknown",
          "MAPPING_UNKNOWN",
          `Track ${a.track} couldn't be matched to a stream in the file.`,
        );
      return want
        ? res("fail", "TRACK_NOT_RECORDED", explain("TRACK_NOT_RECORDED", name, a.track))
        : res(
            "not-applicable",
            "TRACK_NOT_RECORDED",
            `Track ${a.track} isn't recorded, so there is nothing to check.`,
          );
    }
    if (m.signal === "unknown") return res("unknown", "INCONCLUSIVE", m.reason);
    if (m.signal === "present") {
      if (!wasIsolated(w))
        return res(
          "unknown",
          "OVERLAP",
          `Another source was also making sound during ${name}'s cue, so this signal can't be attributed.`,
        );
      return want
        ? res("pass", "HEARD", `${name} is audible on track ${a.track}.`)
        : res(
            "fail",
            "UNEXPECTED_SIGNAL",
            `${name} was recorded on track ${a.track}, where it should be silent.`,
          );
    }
    if (wasExercised(w))
      return want
        ? res("fail", "SIGNAL_MISSING", `${name} was making sound, but nothing reached track ${a.track}.`)
        : res(
            "pass",
            "SILENT_WHILE_ACTIVE",
            `${name} was making sound and none of it reached track ${a.track}.`,
          );
    const route = evaluateRoute(snap, a.sourceId, a.track);
    if (want && route.status === "no")
      return res("fail", "BLOCKED", `Nothing was recorded. ${explain(route.primary, name, a.track)}`);
    return res(
      "unknown",
      "NOT_EXERCISED",
      `Nothing shows ${name} was making sound, so silence proves nothing.`,
    );
  });
}
