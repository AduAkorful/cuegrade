import {
  TRACKS,
  type Assertion,
  type AudioSource,
  type CheckResult,
  type PatchOperation,
  type Snapshot,
  type TrackNo,
  type Tri,
  type Verdict,
} from "@/domain/schemas";
import { configHash } from "@/domain/hash";

export type ReasonCode =
  | "ROUTED"
  | "MUTED"
  | "INACTIVE"
  | "VOLUME_ZERO"
  | "MONITOR_ONLY"
  | "TRACK_UNASSIGNED"
  | "TRACK_NOT_RECORDED"
  | "UNKNOWN_CONFIG"
  | "OUTPUT_UNSUPPORTED"
  | "INDIRECT_ROUTE_RISK"
  | "SOURCE_MISSING";
export interface RouteResult {
  status: Tri;
  blockers: ReasonCode[];
  unknowns: ReasonCode[];
  primary: ReasonCode;
}

const SILENT_DB = -99.9; // OBS reports -100 dB for a zero multiplier
export const isDesktopCapture = (s: AudioSource) => s.flags.includes("desktop-capture");

/** Is there a direct configured route from this source into this recorded track? Says nothing about actual sound. */
export function evaluateRoute(snap: Snapshot, sourceId: string, track: TrackNo): RouteResult {
  const s = snap.sources.find((x) => x.id === sourceId);
  if (!s) return { status: "unknown", blockers: [], unknowns: ["SOURCE_MISSING"], primary: "SOURCE_MISSING" };
  const blockers: ReasonCode[] = [],
    unknowns: ReasonCode[] = [];
  const add = (blocked: boolean | null, code: ReasonCode) => {
    if (blocked === null) {
      if (!unknowns.includes("UNKNOWN_CONFIG")) unknowns.push("UNKNOWN_CONFIG");
    } else if (blocked) blockers.push(code);
  };

  add(s.active === "unknown" ? null : s.active === "no", "INACTIVE");
  add(s.muted, "MUTED");
  add(s.volumeDb === null ? null : s.volumeDb <= SILENT_DB, "VOLUME_ZERO");
  add(s.monitor === "unknown" ? null : s.monitor === "only", "MONITOR_ONLY");
  add(s.tracks[track] === null ? null : !s.tracks[track], "TRACK_UNASSIGNED");
  if (snap.recording.mode !== "standard-advanced") unknowns.push("OUTPUT_UNSUPPORTED");
  else
    add(
      snap.recording.selectedTracks === null ? null : !snap.recording.selectedTracks.includes(track),
      "TRACK_NOT_RECORDED",
    );

  if (blockers.length) {
    // A desktop capture on the same track could pick the source up again, so "blocked" is not "silent".
    const recapture =
      !blockers.includes("TRACK_NOT_RECORDED") &&
      snap.sources.some(
        (o) =>
          o.id !== s.id &&
          isDesktopCapture(o) &&
          o.active !== "no" &&
          o.muted !== true &&
          o.monitor !== "only" &&
          o.tracks[track] !== false,
      );
    if (recapture)
      return {
        status: "unknown",
        blockers,
        unknowns: ["INDIRECT_ROUTE_RISK", ...unknowns],
        primary: "INDIRECT_ROUTE_RISK",
      };
    return { status: "no", blockers, unknowns, primary: blockers[0]! };
  }
  if (unknowns.length) return { status: "unknown", blockers, unknowns, primary: unknowns[0]! };
  return { status: "yes", blockers, unknowns, primary: "ROUTED" };
}

export const verdictFor = (expectation: Assertion["expectation"], status: Tri): Verdict =>
  status === "unknown" ? "unknown" : (status === "yes") === (expectation === "present") ? "pass" : "fail";

export function explain(code: ReasonCode, name: string, track: TrackNo): string {
  switch (code) {
    case "ROUTED":
      return `${name} is routed to track ${track}.`;
    case "MUTED":
      return `${name} is muted in OBS.`;
    case "INACTIVE":
      return `${name} is not active in the current scene.`;
    case "VOLUME_ZERO":
      return `${name}'s volume is at zero.`;
    case "MONITOR_ONLY":
      return `${name} is set to Monitor Only, so it plays in headphones but is never recorded.`;
    case "TRACK_UNASSIGNED":
      return `${name} is not assigned to track ${track}.`;
    case "TRACK_NOT_RECORDED":
      return `Track ${track} is not switched on in OBS recording settings.`;
    case "INDIRECT_ROUTE_RISK":
      return `A desktop audio capture on track ${track} could pick ${name} up again.`;
    case "OUTPUT_UNSUPPORTED":
      return "This recording mode isn't modelled. Use Advanced output with Standard recording.";
    case "SOURCE_MISSING":
      return "This source no longer exists in the current setup.";
    case "UNKNOWN_CONFIG":
      return "Some of the settings for this route couldn't be read.";
  }
}

export function checkConfiguration(snap: Snapshot, assertions: Assertion[]): CheckResult[] {
  return assertions.map((a) => {
    const r = evaluateRoute(snap, a.sourceId, a.track);
    const name = snap.sources.find((s) => s.id === a.sourceId)?.name ?? "Unknown source";
    const codes =
      r.status === "yes" ? (["ROUTED"] as const) : r.status === "unknown" ? r.unknowns : r.blockers;
    return {
      assertionId: a.id,
      layer: "configuration",
      verdict: verdictFor(a.expectation, r.status),
      reasonCode: r.primary,
      explanation: codes.map((c) => explain(c, name, a.track)).join(" "),
      evidenceRefs: [`snapshot:${snap.configHash}`],
    };
  });
}

/** Local simulation of a patch, using the same model that judges the live configuration. */
export function applyOperations(snap: Snapshot, ops: PatchOperation[]): Snapshot {
  const sources = snap.sources.map((s) => {
    const next = { ...s, tracks: { ...s.tracks } };
    for (const op of ops)
      if (op.sourceId === s.id) {
        if (op.field === "muted") next.muted = op.after;
        else if (op.field === "monitor") next.monitor = op.after;
        else if (op.field === "volume") next.volumeDb = op.after;
        else if (op.field === "balance") next.balance = op.after;
        else if (op.field === "sync") next.sync = op.after;
        else if (op.field === "tone" || op.field === "filter") {
          if (op.field === "tone") next.tone = op.after;
          else {
            const rest = (next.effects ?? []).filter((f) => f.name !== op.name);
            next.effects = op.after ? [...rest, { name: op.name, kind: op.kind, ...op.after }] : rest;
          }
          if (op.after?.on) next.flags = [...new Set([...next.flags, "filtered"])];
          else if (op.before?.on && !next.tone?.on && !next.effects?.some((f) => f.on))
            next.flags = next.flags.filter((f) => f !== "filtered");
        } else next.tracks = { ...op.after };
      }
    return next;
  });
  const next = { ...snap, sources };
  return { ...next, configHash: configHash(next) };
}
export const recordedTracks = (snap: Snapshot): TrackNo[] => snap.recording.selectedTracks ?? [...TRACKS];
