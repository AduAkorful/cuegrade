import type { Assertion, PatchOperation, Snapshot, TrackMap, TrackNo } from "@/domain/schemas";
import { applyOperations, checkConfiguration, evaluateRoute } from "./routes";

export type MonitorChoice = "both" | "off";
export interface Unresolved {
  sourceId: string | null;
  track: TrackNo | null;
  code: string;
  message: string;
  manualSteps?: string;
}
export interface Plan {
  operations: PatchOperation[];
  choices: { sourceId: string }[];
  unresolved: Unresolved[];
}
/** Direct edits made by the user on top of the suggested correction. */
export type TrackOverrides = Record<string, Partial<Record<TrackNo, boolean>>>;

/** Smallest set of supported changes that satisfies the requirements. Leaves everything else alone. */
export function planPatch(
  snap: Snapshot,
  assertions: Assertion[],
  monitorChoice: Record<string, MonitorChoice> = {},
  overrides: TrackOverrides = {},
): Plan {
  const plan: Plan = { operations: [], choices: [], unresolved: [] };
  const seen = new Map<string, string>();
  for (const a of assertions) {
    const k = `${a.sourceId}:${a.track}`,
      prev = seen.get(k);
    if (prev && prev !== a.expectation)
      return {
        operations: [],
        choices: [],
        unresolved: [
          {
            sourceId: a.sourceId,
            track: a.track,
            code: "CONTRADICTION",
            message: "Two requirements for this route disagree. Keep one.",
          },
        ],
      };
    seen.set(k, a.expectation);
  }
  const ids = new Set([...assertions.map((a) => a.sourceId), ...Object.keys(overrides)]);
  for (const id of ids) {
    const s = snap.sources.find((x) => x.id === id);
    if (!s) {
      plan.unresolved.push({
        sourceId: id,
        track: null,
        code: "SOURCE_MISSING",
        message: "A required source isn't in the current setup. Reassign or remove its requirements.",
      });
      continue;
    }
    const mine = assertions.filter((a) => a.sourceId === id);
    const wanted = mine.filter((a) => a.expectation === "present");
    const before = s.tracks;
    const after: TrackMap = { ...before };
    for (const a of mine) {
      if (before[a.track] === null)
        plan.unresolved.push({
          sourceId: id,
          track: a.track,
          code: "UNKNOWN_CONFIG",
          message: `${s.name}'s track ${a.track} setting couldn't be read.`,
        });
      else after[a.track] = a.expectation === "present";
    }
    for (const [t, on] of Object.entries(overrides[id] ?? {}))
      if (before[Number(t) as TrackNo] !== null) after[Number(t) as TrackNo] = on;
    const changed = ([1, 2, 3, 4, 5, 6] as const).filter((t) => before[t] !== after[t]);
    if (changed.length) {
      const on = changed.filter((t) => after[t]),
        off = changed.filter((t) => !after[t]);
      plan.operations.push({
        field: "tracks",
        sourceId: id,
        before: { ...before },
        after,
        reason: [
          on.length && `send ${s.name} to track ${on.join(" and ")}`,
          off.length && `remove ${s.name} from track ${off.join(" and ")}`,
        ]
          .filter(Boolean)
          .join(", "),
      });
    }
    if (wanted.length) {
      if (s.muted === true)
        plan.operations.push({
          field: "muted",
          sourceId: id,
          before: true,
          after: false,
          reason: `unmute ${s.name} so it can be recorded`,
        });
      if (s.monitor === "only") {
        const pick = monitorChoice[id];
        if (pick)
          plan.operations.push({
            field: "monitor",
            sourceId: id,
            before: "only",
            after: pick,
            reason:
              pick === "both"
                ? `record ${s.name} and keep it in your headphones`
                : `record ${s.name} and stop headphone monitoring`,
          });
        else plan.choices.push({ sourceId: id });
      }
      if (s.active === "no")
        plan.unresolved.push({
          sourceId: id,
          track: null,
          code: "INACTIVE",
          message: `${s.name} isn't active in this scene.`,
          manualSteps: "In OBS, switch to the scene that contains it or turn on its eye icon, then refresh.",
        });
      if (s.volumeDb !== null && s.volumeDb <= -99.9)
        plan.unresolved.push({
          sourceId: id,
          track: null,
          code: "VOLUME_ZERO",
          message: `${s.name}'s volume is at zero in OBS.`,
          manualSteps: "Raise its fader in the OBS Audio Mixer, then refresh.",
        });
      if (s.muted === null || s.monitor === "unknown" || s.active === "unknown")
        plan.unresolved.push({
          sourceId: id,
          track: null,
          code: "UNKNOWN_CONFIG",
          message: `Some of ${s.name}'s settings couldn't be read.`,
        });
      const off = wanted.filter(
        (a) => snap.recording.selectedTracks && !snap.recording.selectedTracks.includes(a.track),
      );
      for (const a of off)
        plan.unresolved.push({
          sourceId: id,
          track: a.track,
          code: "TRACK_NOT_RECORDED",
          message: `Track ${a.track} isn't being recorded at all.`,
          manualSteps: `In OBS, open Settings → Output → Recording, tick Audio Track ${a.track}, then refresh.`,
        });
    }
    for (const a of mine)
      if (evaluateRoute(snap, id, a.track).unknowns.includes("INDIRECT_ROUTE_RISK"))
        plan.unresolved.push({
          sourceId: id,
          track: a.track,
          code: "INDIRECT_ROUTE_RISK",
          message: `A desktop capture could still carry ${s.name} onto track ${a.track}. Only a recording can settle it.`,
        });
  }
  return plan;
}

/** Re-checks a patch against every requirement, including exclusions. */
export const simulate = (snap: Snapshot, ops: PatchOperation[], assertions: Assertion[]) => {
  const after = applyOperations(snap, ops);
  return { after, checks: checkConfiguration(after, assertions) };
};
