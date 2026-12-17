import { describe, expect, it } from "vitest";
import { Assertion, Patch, ProductionContract, Snapshot, TrackNo } from "@/domain/schemas";
import { configHash, contractHash } from "@/domain/hash";
import { applyOperations, checkConfiguration, evaluateRoute } from "@/engine/routes";
import { planPatch, simulate } from "@/engine/planner";
import { snap, src, tracks, want } from "../helpers";

describe("schema", () => {
  it("rejects invalid tracks, enums and IDs", () => {
    for (const t of [0, 7, 1.5, "1"]) expect(TrackNo.safeParse(t).success).toBe(false);
    expect(Assertion.safeParse({ ...want("a", 1), expectation: "maybe" }).success).toBe(false);
    expect(Snapshot.safeParse({ ...snap([src("a")]), sources: [{ id: "a" }] }).success).toBe(false);
  });
  it("rejects contradictory duplicates, oversized contracts and too many sources", () => {
    const c = { id: "c", revision: 0, title: "t" };
    expect(
      ProductionContract.safeParse({ ...c, assertions: [want("a", 1), want("a", 1, "absent")] }).success,
    ).toBe(false);
    expect(
      ProductionContract.safeParse({
        ...c,
        assertions: Array.from({ length: 193 }, (_, i) => want(`s${i}`, 1)),
      }).success,
    ).toBe(false);
    expect(Snapshot.safeParse(snap(Array.from({ length: 33 }, (_, i) => src(`s${i}`)))).success).toBe(false);
  });
  it("has no way to express a destructive or unknown operation", () => {
    const base = { id: "p", baseHash: "h", createdAt: "", state: "proposed" };
    for (const op of [
      { field: "stream", sourceId: "a", before: false, after: true, reason: "" },
      { field: "volume", sourceId: "a", before: 0, after: 26, reason: "" },
      {
        field: "tone",
        sourceId: "a",
        before: null,
        after: { low: 40, mid: 0, high: 0, on: true },
        reason: "",
      },
      { field: "monitor", sourceId: "a", before: "off", after: "unknown", reason: "" },
      { field: "device", sourceId: "a", before: "x", after: "y", reason: "" },
      {
        field: "filter",
        sourceId: "a",
        name: "v",
        kind: "vst_filter",
        before: null,
        after: null,
        reason: "",
      },
    ])
      expect(Patch.safeParse({ ...base, operations: [op] }).success).toBe(false);
  });
});

describe("routes", () => {
  const cases: [string, Parameters<typeof src>[1], Parameters<typeof snap>[1], string, string][] = [
    ["assigned and recorded", {}, {}, "yes", "ROUTED"],
    ["monitor and output", { monitor: "both" }, {}, "yes", "ROUTED"],
    ["not assigned", { tracks: tracks(2) }, {}, "no", "TRACK_UNASSIGNED"],
    [
      "track not recorded",
      {},
      { recording: { active: "no", mode: "standard-advanced", selectedTracks: [2, 3], container: null } },
      "no",
      "TRACK_NOT_RECORDED",
    ],
    ["monitor only", { monitor: "only" }, {}, "no", "MONITOR_ONLY"],
    ["muted", { muted: true }, {}, "no", "MUTED"],
    ["zero volume", { volumeDb: -100 }, {}, "no", "VOLUME_ZERO"],
    ["inactive", { active: "no" }, {}, "no", "INACTIVE"],
    ["unknown activity", { active: "unknown" }, {}, "unknown", "UNKNOWN_CONFIG"],
    [
      "unknown selected tracks",
      {},
      { recording: { active: "no", mode: "standard-advanced", selectedTracks: null, container: null } },
      "unknown",
      "UNKNOWN_CONFIG",
    ],
    [
      "unsupported mode",
      {},
      { recording: { active: "no", mode: "other", selectedTracks: null, container: null } },
      "unknown",
      "OUTPUT_UNSUPPORTED",
    ],
    ["known blocker beats unknowns", { muted: true, active: "unknown" }, {}, "no", "MUTED"],
  ];
  it.each(cases)("%s", (_, s, p, status, code) =>
    expect(evaluateRoute(snap([src("a", s)], p), "a", 1)).toMatchObject({ status, primary: code }),
  );
  it("handles sparse recorded tracks", () => {
    const s = snap([src("a", { tracks: tracks(1, 3, 6) })], {
      recording: { active: "no", mode: "standard-advanced", selectedTracks: [1, 3, 6], container: null },
    });
    expect([1, 2, 3, 6].map((t) => evaluateRoute(s, "a", t as TrackNo).status)).toEqual([
      "yes",
      "no",
      "yes",
      "yes",
    ]);
  });
  it("never predicts silence when a desktop capture could pick the source up", () => {
    const s = snap([src("a", { tracks: tracks() }), src("desk", { flags: ["desktop-capture"] })]);
    expect(evaluateRoute(s, "a", 1)).toMatchObject({ status: "unknown", primary: "INDIRECT_ROUTE_RISK" });
    expect(checkConfiguration(s, [want("a", 1, "absent")])[0]!.verdict).toBe("unknown");
  });
  it("gives unknown, not pass, for a missing source", () =>
    expect(checkConfiguration(snap([]), [want("gone", 1, "absent")])[0]).toMatchObject({
      verdict: "unknown",
      reasonCode: "SOURCE_MISSING",
    }));
});

describe("planner", () => {
  const guest = src("g", { monitor: "only", tracks: tracks(1) }),
    host = src("h", { tracks: tracks(1, 2, 5) });
  it("makes the smallest change and leaves the rest alone", () => {
    const s = snap([host, guest]),
      c = [want("g", 1), want("g", 3), want("g", 2, "absent")];
    const p = planPatch(s, c, { g: "both" });
    expect(p.operations.map((o) => [o.sourceId, o.field])).toEqual([
      ["g", "tracks"],
      ["g", "monitor"],
    ]);
    const r = simulate(s, p.operations, c);
    expect(r.checks.every((x) => x.verdict === "pass")).toBe(true);
    expect(r.after.sources[0]).toEqual(host);
  });
  it("keeps tracks nobody asked about", () => {
    const p = planPatch(snap([host]), [want("h", 3)]);
    expect(p.operations[0]).toMatchObject({ after: { 1: true, 2: true, 3: true, 5: true } });
  });
  it("asks instead of guessing about monitoring", () => {
    const p = planPatch(snap([guest]), [want("g", 1)]);
    expect(p.choices).toEqual([{ sourceId: "g" }]);
    expect(p.operations).toEqual([]);
  });
  it("refuses contradictions, missing sources and disabled tracks", () => {
    const s = snap([host]);
    expect(planPatch(s, [want("h", 1), want("h", 1, "absent")])).toMatchObject({
      operations: [],
      unresolved: [{ code: "CONTRADICTION" }],
    });
    expect(planPatch(s, [want("x", 1)]).unresolved[0]!.code).toBe("SOURCE_MISSING");
    expect(planPatch(s, [want("h", 5)]).unresolved[0]).toMatchObject({
      code: "TRACK_NOT_RECORDED",
      manualSteps: expect.stringContaining("Track 5"),
    });
  });
  it("never raises volume", () => {
    const p = planPatch(snap([src("a", { volumeDb: -100 })]), [want("a", 1)]);
    expect(p.operations).toEqual([]);
    expect(p.unresolved[0]!.code).toBe("VOLUME_ZERO");
  });
  it("needs no change when everything already matches", () =>
    expect(planPatch(snap([host]), [want("h", 1)])).toEqual({ operations: [], choices: [], unresolved: [] }));
});

describe("hashes", () => {
  const a = src("a"),
    b = src("b"),
    s = snap([a, b], { profile: "P", scene: "S" });
  it("ignore order, time, names and connection state", () => {
    expect(configHash({ ...s, sources: [b, a] })).toBe(s.configHash);
    expect(
      configHash({
        ...s,
        capturedAt: "x",
        id: "y",
        recording: { ...s.recording, active: "yes" },
        sources: [{ ...a, name: "renamed" }, b],
      }),
    ).toBe(s.configHash);
    expect(contractHash([want("a", 1), want("b", 2)])).toBe(
      contractHash([{ ...want("b", 2), confirmed: false, origin: "template" }, want("a", 1)]),
    );
  });
  it("change with anything that affects the recording", () => {
    for (const x of [
      { ...s, profile: "Q" },
      { ...s, scene: "T" },
      { ...s, sources: [{ ...a, muted: true }, b] },
      { ...s, sources: [a] },
      { ...s, recording: { ...s.recording, selectedTracks: [1 as const] } },
    ])
      expect(configHash(x)).not.toBe(s.configHash);
    expect(contractHash([want("a", 1)])).not.toBe(contractHash([want("a", 1, "absent")]));
  });
  it("return to the original after apply and undo", () => {
    const op = planPatch(s, [want("a", 3)]).operations,
      up = applyOperations(s, op);
    expect(up.configHash).not.toBe(s.configHash);
    expect(
      applyOperations(
        up,
        op.map((o) => ({ ...o, before: o.after, after: o.before }) as typeof o),
      ).configHash,
    ).toBe(s.configHash);
  });
});
