import { describe, expect, it } from "vitest";
import { SAMPLE_RATE, THRESHOLDS, judge, reduce, waveform, windowStats } from "@/proof/measure";
import { checkMeasurements, measureAll, validateWindows } from "@/proof/evaluate";
import { mapFromMetadata } from "@/proof/mapping";
import type { StreamMapping, TestWindow, TrackNo } from "@/domain/schemas";
import { captured, snap, src, tracks, want } from "../helpers";

const amp = (d: number) => 10 ** (d / 20);
/** 5 s stereo: silence, then a tone from 2 s. `right` defaults to the same signal. */
const tone = (
  db: number,
  opts: { right?: (v: number) => number; noise?: number; from?: number; to?: number } = {},
) => {
  const n = SAMPLE_RATE * 5,
    x = new Float32Array(n * 2),
    a = amp(db) * Math.SQRT2;
  let seed = 1;
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_RATE,
      on = t >= (opts.from ?? 2) && t < (opts.to ?? 5);
    seed = (seed * 16807) % 2147483647;
    const v =
      (on ? a * Math.sin(2 * Math.PI * 440 * t) : 0) +
      (opts.noise ? amp(opts.noise) * Math.sqrt(3) * ((seed / 2147483647) * 2 - 1) : 0);
    x[i * 2] = v;
    x[i * 2 + 1] = opts.right ? opts.right(v) : v;
  }
  return reduce(x, 2);
};
const at = (t: ReturnType<typeof tone>) => judge(windowStats(t, 2.25, 4.75)!, windowStats(t, 0.25, 1.75));

describe("measurement", () => {
  it("reads RMS and peak correctly", () => {
    const s = windowStats(tone(-20), 2.25, 4.75)!;
    expect(s.rmsDb).toBeCloseTo(-20, 1);
    expect(s.peakDb).toBeCloseTo(-17, 1);
  });
  it.each<[string, ReturnType<typeof tone>, string]>([
    ["speech-level signal", tone(-20), "present"],
    ["digital silence", tone(-300), "absent"],
    ["noise floor only", tone(-300, { noise: -70 }), "absent"],
    ["quiet bleed", tone(-50), "unknown"],
    ["bleed below −55 but above the floor", tone(-60), "unknown"],
    ["loud baseline", tone(-20, { noise: -30 }), "unknown"],
    ["right channel only", tone(-20, { right: (v) => v }), "present"],
    ["out-of-phase stereo", tone(-20, { right: (v) => -v }), "present"],
  ])("%s → %s", (_, t, want) => expect(at(t).signal).toBe(want));
  it("needs a baseline and a complete cue", () => {
    expect(judge(windowStats(tone(-20), 2.25, 4.75)!, null).signal).toBe("unknown");
    const t = tone(-20);
    expect(judge(windowStats(t, 4, 6)!, windowStats(t, 0.25, 1.75)).signal).toBe("unknown");
    expect(windowStats(t, 6, 7)).toBeNull();
  });
  it("flags clipping and draws a true envelope", () => {
    expect(windowStats(tone(-0.5), 2.25, 4.75)!.clipped).toBe(true);
    const w = waveform(tone(-20), 10);
    expect(w.slice(0, 4).every(([a, b]) => a === 0 && b === 0)).toBe(true);
    expect(w[6]![1]).toBeGreaterThan(0.1);
  });
  it("rejects overlapping, short and overrunning cues", () => {
    const w = (startSec: number, endSec: number) => ({ sourceId: "a", startSec, endSec });
    expect(validateWindows([w(0, 3), w(2, 5)], 9)).toMatch(/overlap/);
    expect(validateWindows([w(0, 0.4)], 9)).toMatch(/one second/);
    expect(validateWindows([w(0, 10)], 9)).toMatch(/past the end/);
    expect(validateWindows([w(0, 2), w(3, 5)], 9)).toBeNull();
  });
});

describe("track mapping", () => {
  const s = (audioOrdinal: number, title: string | null) => ({
    streamIndex: audioOrdinal + 1,
    audioOrdinal,
    codec: "aac",
    channels: 2,
    sampleRate: 48000,
    title,
  });
  it("uses titles, never position", () =>
    expect(
      mapFromMetadata([s(0, "Track1"), s(1, "Track3"), s(2, "Track6")], null).map((m) => [
        m.obsTrack,
        m.streamIndex,
      ]),
    ).toEqual([
      [1, 1],
      [3, 2],
      [6, 3],
    ]));
  it("leaves unnamed or ambiguous streams unmapped", () => {
    expect(mapFromMetadata([s(0, null), s(1, "SoundHandler")], null)).toEqual([]);
    expect(
      mapFromMetadata([s(0, "Mix")], {
        recording: {
          active: "no",
          mode: "standard-advanced",
          selectedTracks: [1, 2],
          container: null,
          trackNames: { 1: "Mix", 2: "Mix" },
        },
      }),
    ).toEqual([]);
  });
});

describe("evidence", () => {
  const win = (p: Partial<TestWindow["exercise"]> = {}): TestWindow => ({
    id: "w",
    sourceId: "a",
    startSec: 2,
    endSec: 5,
    exercise: { basis: "obs-input-meter", peakDbfs: -10, othersPeakDbfs: -120, ...p },
  });
  const map = (...t: TrackNo[]): StreamMapping[] =>
    t.map((obsTrack, i) => ({ obsTrack, streamIndex: i + 1, audioOrdinal: i, basis: "verified-metadata" }));
  const run = (
    signal: number,
    w: TestWindow,
    a = want("a", 1),
    s = snap([src("a")]),
    opts: { map?: StreamMapping[]; aligned?: boolean } = {},
  ) => {
    const m = measureAll(
      new Map([[1, tone(signal)]]),
      opts.map ?? map(1),
      [w],
      { startSec: 0.25, endSec: 1.75 },
      [a.track],
      opts.aligned,
    );
    return checkMeasurements(s, [a], m.measurements, m.windows)[0]!;
  };
  it("passes and fails on real signal", () => {
    expect(run(-20, win())).toMatchObject({ verdict: "pass", reasonCode: "HEARD" });
    expect(run(-20, win(), want("a", 1, "absent"))).toMatchObject({
      verdict: "fail",
      reasonCode: "UNEXPECTED_SIGNAL",
    });
    expect(run(-300, win())).toMatchObject({ verdict: "fail", reasonCode: "SIGNAL_MISSING" });
    expect(run(-300, win(), want("a", 1, "absent"))).toMatchObject({
      verdict: "pass",
      reasonCode: "SILENT_WHILE_ACTIVE",
    });
  });
  it("won't call silence a pass unless the source was really sounding", () => {
    for (const e of [{ basis: "none" as const, peakDbfs: null, othersPeakDbfs: null }, { peakDbfs: -70 }])
      expect(run(-300, win(e), want("a", 1, "absent"))).toMatchObject({
        verdict: "unknown",
        reasonCode: "NOT_EXERCISED",
      });
  });
  it("won't attribute sound when sources overlap", () =>
    expect(run(-20, win({ othersPeakDbfs: -12 })).reasonCode).toBe("OVERLAP"));
  it("is inconclusive when the clock and file disagree", () =>
    expect(run(-20, win(), undefined, undefined, { aligned: false }).verdict).toBe("unknown"));
  it("separates a missing track from a silent one", () => {
    const off = snap([src("a", { tracks: tracks(3) })], {
      recording: { active: "no", mode: "standard-advanced", selectedTracks: [1], container: null },
    });
    expect(run(-20, win(), want("a", 3), off)).toMatchObject({
      verdict: "fail",
      reasonCode: "TRACK_NOT_RECORDED",
    });
    expect(run(-20, win(), want("a", 3, "absent"), off).verdict).toBe("not-applicable");
    expect(run(-20, win(), want("a", 3))).toMatchObject({
      verdict: "unknown",
      reasonCode: "MAPPING_UNKNOWN",
    });
  });
  it("reports untested sources as unknown", () =>
    expect(checkMeasurements(snap([src("a"), src("b")]), [want("b", 1)], [], [])[0]!.reasonCode).toBe(
      "NOT_TESTED",
    ));
});

describe("captured OBS recordings", () => {
  const fails = (k: string) => {
    const r = captured(k);
    return checkMeasurements(r.snapshot, r.assertions, r.measurements, r.windows)
      .filter((c) => c.verdict !== "pass")
      .map((c) => {
        const a = r.assertions.find((x) => x.id === c.assertionId)!;
        return `${r.snapshot.sources.find((s) => s.id === a.sourceId)!.name}${a.track}:${c.verdict}`;
      })
      .sort();
  };
  it.each([
    ["baseline", ["Guest1:fail", "Guest3:fail", "Talkback1:fail"]],
    ["guest-both", ["Talkback1:fail"]],
    ["guest-off", ["Talkback1:fail"]],
    ["talkback-only", ["Guest1:fail", "Guest3:fail"]],
    ["all-both", []],
    ["all-off", []],
    ["regression-muted", ["Guest1:fail", "Guest2:unknown", "Guest3:fail"]],
  ])("%s", (k, want) => expect(fails(k)).toEqual(want));
  it("leave a wide margin on both sides of the thresholds", () => {
    for (const k of ["baseline", "all-both", "regression-muted"])
      for (const m of captured(k).measurements)
        m.signal === "present"
          ? expect(m.rmsDbfs!).toBeGreaterThan(THRESHOLDS.presentRms + 15)
          : expect(m.rmsDbfs ?? -120).toBeLessThan(THRESHOLDS.absentRms - 20);
  });
});
