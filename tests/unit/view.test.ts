import { describe, expect, it } from "vitest";
import { contractHash } from "@/domain/hash";
import type { Assertion, Receipt, Snapshot } from "@/domain/schemas";
import { answerByRules, type Scene } from "@/openui/standard";
import { huesFor, mentions } from "@/engine/names";
import { aimOf, amountOf, compareLevel, quietVoice, startGain } from "@/engine/sound";
import { draftFrom, mixTrack, setWant, solos, wantOf } from "@/engine/wishes";
import { SAMPLES, recheck, sampleContract, sampleOrder } from "@/state/sample";
import { buildView, describe as say, headline, instruct, spans, type Input } from "@/state/view";
import { captured, snap, src, tracks, want } from "../helpers";

const E = SAMPLES[0]!;
const input = (key: string, p: Partial<Input> = {}): Input => {
  const r = captured(key),
    a = sampleContract(E, r.snapshot),
    x = { ...recheck(r, a, "t"), id: "r" };
  return {
    mode: "fixture",
    connected: false,
    stale: false,
    snapshot: r.snapshot,
    assertions: a,
    order: sampleOrder(E, r.snapshot),
    showAll: false,
    receipts: { r: x },
    latestId: "r",
    beforeId: null,
    voided: null,
    ab: "after",
    ...p,
  };
};
const block = (i: Input, n: string) => buildView(i)!.blocks.find((b) => b.name === n)!;

describe("the picture", () => {
  it("starts dark where nothing was recorded and says what's missing", () => {
    const i = input("baseline"),
      v = buildView(i)!;
    expect(block(i, "Guest")).toMatchObject({
      state: "off",
      looks: { [v.mix]: "dark" },
      status: "Not on the recording",
      want: "in",
    });
    expect(block(i, "Guest").fix!.choice).toBe(true);
    expect(v.proven).toBe(false);
    expect(headline(v, i, E)).toBe(E.copy.missing);
  });
  it("never lights a block from a settings change alone", () => {
    const i = input("baseline"),
      fixed = captured("all-both").snapshot,
      v = buildView({ ...i, snapshot: fixed })!,
      g = v.blocks.find((b) => b.name === "Guest")!;
    expect(g.looks[v.mix]).toBe("set");
    expect(g.status).toBe("Set to record");
    expect(v.current).toBe(false);
    expect(v.proven).toBe(false);
    expect(headline(v, i, E)).toBe("Set. Now hear it for real.");
  });
  it("is proven only by a passing recording of these settings and wishes", () => {
    const i = input("all-both"),
      v = buildView(i)!;
    expect(v.proven).toBe(true);
    expect(v.blocks.find((b) => b.name === "Guest")!.status).toBe("✓ Heard");
    expect(v.blocks.find((b) => b.name === "Talkback")!.status).toBe("✓ Silent");
    for (const p of [
      { stale: true },
      { voided: "r" },
      { assertions: i.assertions.map((a) => ({ ...a, confirmed: false })) },
      { assertions: i.assertions.slice(1) },
      { snapshot: { ...i.snapshot!, configHash: "other" } as Snapshot },
    ] as Partial<Input>[])
      expect(buildView({ ...i, ...p })!.proven, JSON.stringify(Object.keys(p))).toBe(false);
  });
  it("shows a wish that a good setup still failed", () => {
    const i = input("all-both"),
      r = i.receipts.r!,
      id = i.snapshot!.sources.find((s) => s.name === "Guest")!.id,
      bad: Receipt = {
        ...r,
        contractHash: contractHash(i.assertions),
        checks: r.checks.map((c) =>
          c.assertionId.startsWith(id)
            ? { ...c, verdict: "fail" as const, explanation: "Nothing was heard." }
            : c,
        ),
      };
    const v = buildView({ ...i, receipts: { r: bad } })!;
    expect(v.blocks.find((b) => b.id === id)).toMatchObject({ state: "failed", why: "Nothing was heard." });
    expect(headline(v, i, E)).toBe("Guest was silent.");
  });
  it("gives every source its own stretch of the recording", () => {
    const r = captured("baseline"),
      s = Object.values(spans(r)).sort((a, b) => a[0] - b[0]);
    expect(s).toHaveLength(r.windows.length);
    s.slice(1).forEach((x, i) => expect(x[0]).toBeGreaterThanOrEqual(s[i]![1] - 1e-6));
  });
  it("describes an exact change", () => {
    expect(
      say({ field: "monitor", sourceId: "a", before: "only", after: "both", reason: "" } as never, "Guest"),
    ).toBe("Switches Guest from Monitor Only to Monitor and Output");
    expect(
      say(
        { field: "tracks", sourceId: "a", before: tracks(1), after: tracks(1, 3), reason: "" } as never,
        "Guest",
      ),
    ).toBe("Ticks track 3 for Guest");
  });
});
describe("instructions for an imported setup", () => {
  const op = (x: object) => instruct({ sourceId: "a", reason: "", ...x } as never, "Guest"),
    T = (...on: number[]) => Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [n, on.includes(n)]));
  it("tells the person what to do", () => {
    expect(op({ field: "monitor", before: "only", after: "both" })).toBe(
      "Switch Guest from Monitor Only to Monitor and Output",
    );
    expect(op({ field: "muted", before: true, after: false })).toBe("Unmute Guest");
    expect(op({ field: "tracks", before: T(1), after: T() })).toBe("Untick track 1 for Guest");
    expect(op({ field: "tracks", before: T(1), after: T(3) })).toBe("Tick track 3 for Guest, untick track 1");
  });
});
describe("wishes", () => {
  const s = snap([
      src("a", { tracks: tracks(1, 2) }),
      src("b", { tracks: tracks(1) }),
      src("c", { muted: true }),
    ]),
    base = [want("a", 1), want("a", 2), want("b", 1), want("b", 2, "absent")];
  it("finds the mix and the solo tracks", () => {
    expect(mixTrack(s, base)).toBe(1);
    expect(solos(base, 1)).toEqual([{ track: 2, sourceId: "a" }]);
  });
  it("keeps a source off every recorded track", () => {
    const a = setWant(s, base, "b", "out");
    expect(a.filter((x) => x.sourceId === "b").map((x) => [x.track, x.expectation])).toEqual([
      [1, "absent"],
      [2, "absent"],
      [3, "absent"],
    ]);
    expect(wantOf(a, "b", 1)).toBe("out");
  });
  it("puts it back without spoiling someone's own track", () => {
    const a = setWant(s, setWant(s, base, "b", "out"), "b", "in");
    expect(a.filter((x) => x.sourceId === "b").map((x) => [x.track, x.expectation])).toEqual([
      [1, "present"],
      [2, "absent"],
    ]);
  });
  it("drafts what OBS does now, unconfirmed", () => {
    const d: Assertion[] = draftFrom(s, ["a", "b", "c"]);
    expect(d.every((x) => !x.confirmed)).toBe(true);
    expect(wantOf(d, "a", 1)).toBe("in");
    expect(wantOf(d, "c", 1)).toBe("out");
  });
});
describe("names", () => {
  const all = [
    src("m", { name: "Mic/Aux" }),
    src("d", { name: "Desktop Audio" }),
    src("s", { name: "Spotify" }),
  ];
  it("understands everyday words and exact names", () => {
    const ids = (t: string) => mentions(t, all).flatMap((x) => x.ids);
    expect(ids("turn up my mic over the game")).toEqual(["m", "d"]);
    expect(ids("Mic/Aux")).toEqual(["m"]);
    expect(ids("the songs")).toEqual(["s"]);
    expect(ids("microwave")).toEqual([]);
  });
  it("gives every block a different colour", () => {
    const h = huesFor([...all, src("x", { name: "Zed" }), src("y", { name: "Mic 2" })]);
    expect(new Set(Object.values(h).map((x) => x[0])).size).toBe(5);
  });
});
describe("level advice", () => {
  const r = captured("stream-both"),
    id = (n: string) => r.snapshot.sources.find((s) => s.name === n)!.id,
    live = r.snapshot.sources.filter((s) => r.windows.some((w) => w.sourceId === s.id));
  it("measures the mic against the game", () => {
    const a = compareLevel(
      r,
      live.find((s) => s.name === "Mic")!,
      live,
      1,
    )!;
    expect(a.otherId).toBe(id("Game"));
    expect(a.gapDb).toBeCloseTo(12.4, 0);
    expect(a.gainDb).toBeGreaterThan(0);
  });
  it("says nothing once they match", () => expect(quietVoice(captured("stream-loud"), live, 1)).toBeNull());
});
describe("what it claims before and after a recording", () => {
  it("claims nothing is on a recording when there isn't one", () => {
    const i = input("baseline", { receipts: {}, latestId: null, mode: "live-obs" });
    expect(block(i, "Guest").status).toBe("Won’t be recorded");
    expect(block(i, "Talkback").status).toBe("Set to record");
  });
  it("goes dark when OBS changed so a source would be lost", () => {
    const i = input("all-both"),
      s = i.snapshot!,
      v = buildView(i)!;
    expect(block(i, "Guest").looks[v.mix]).toBe("lit");
    const now: Snapshot = {
        ...s,
        configHash: "f".repeat(64),
        sources: s.sources.map((x) => (x.name === "Guest" ? { ...x, muted: true } : x)),
      },
      j: Input = { ...i, snapshot: now };
    expect(block(j, "Guest")).toMatchObject({
      state: "off",
      status: "Won’t be recorded",
      looks: { [v.mix]: "dark" },
    });
    expect(buildView(j)!.proven).toBe(false);
  });
});
describe("requests answered by rules", () => {
  const s = captured("baseline").snapshot,
    ids = sampleOrder(E, s),
    id = (n: string) => s.sources.find((x) => x.name === n)!.id,
    scene: Scene = { snapshot: s, ids, assertions: draftFrom(s, ids), latest: null };
  const after = (t: string) => {
    const a = answerByRules(t, scene);
    const k = new Set(a.requirements!.map((x) => x.id));
    return [...scene.assertions.filter((x) => !k.has(x.id)), ...a.requirements!];
  };
  it("gives separate tracks only to the names said again", () => {
    const a = after("Record host, guest and music but not talkback. Keep host and guest on their own tracks");
    expect(
      solos(a, 1)
        .map((x) => x.sourceId)
        .sort(),
    ).toEqual([id("Host"), id("Guest")].sort());
    expect(wantOf(a, id("Music"), 1)).toBe("in");
    expect(wantOf(a, id("Talkback"), 1)).toBe("out");
  });
  it("gives them to the whole list when it is said once", () => {
    const a = after("host, guest on their own tracks");
    expect(
      solos(a, 1)
        .map((x) => x.sourceId)
        .sort(),
    ).toEqual([id("Host"), id("Guest")].sort());
  });
  it("never asks a question with nothing to pick", () => {
    const a = answerByRules("make it good", { ...scene, can: () => false });
    expect(a.question).toBeUndefined();
    expect(a.reply).not.toContain("one of these");
  });
});
it("an export that doesn't say which tracks are recorded is not read as recording nobody", () => {
  const s = snap([src("a"), src("b", { monitor: "only" })]);
  const d = draftFrom({ ...s, recording: { ...s.recording, mode: "unknown", selectedTracks: null } }, [
    "a",
    "b",
  ]);
  expect(d.filter((x) => x.expectation === "present").map((x) => x.id)).toEqual(["a:t1"]);
  expect(d.some((x) => x.sourceId === "b" && x.expectation === "present")).toBe(false);
});

describe("which way a level goes", () => {
  it("reads the direction from the words, and none when there isn't one", () => {
    for (const t of ["Discord is too loud", "turn the game down", "make Music quieter", "lower the music"])
      expect(aimOf(t), t).toBe("down");
    for (const t of ["Mic is too quiet", "turn my mic up", "I can't hear Guest", "boost Host"])
      expect(aimOf(t), t).toBe("up");
    for (const t of ["Level it", "balance Mic and Game", "Game drowns out Mic"])
      expect(aimOf(t), t).toBeNull();
  });
  const advice = (gapDb: number, gainDb = Math.max(0, Math.round(gapDb))) => ({
    sourceId: "a",
    otherId: "b",
    gapDb,
    gainDb,
    limited: false,
  });
  it("turns a louder source down to match when asked, never up", () => {
    expect(startGain(advice(-2), "down", 10)).toBe(-2);
    expect(startGain(advice(-30), "down", 10)).toBe(-12);
    expect(startGain(advice(12), "down", 10)).toBe(-3);
  });
  it("turns a quieter source up when asked, within its headroom", () => {
    expect(startGain(advice(12), "up", 20)).toBe(12);
    expect(startGain(advice(-4), "up", 20)).toBe(3);
    expect(startGain(advice(-4), "up", 1.5)).toBe(1);
  });
  it("takes a size in dB as said, still within headroom and the slider", () => {
    for (const [t, n] of [
      ["Turn the music down 6 dB", 6],
      ["up by 2.5 decibels", 2.5],
      ["make it louder", null],
    ] as const)
      expect(amountOf(t), t).toBe(n);
    expect(aimOf("louder")).toBe("up");
    expect(aimOf("a bit quieter please")).toBe("down");
    expect(startGain(advice(-4), "down", 10, 6)).toBe(-6);
    expect(startGain(advice(-4), "down", 10, 30)).toBe(-12);
    expect(startGain(advice(8), "up", 4, 6)).toBe(4);
    expect(startGain(advice(8), null, 20, 6)).toBe(8);
  });
  it("keeps the old advice when the words give no direction", () => {
    expect(startGain(advice(12), null, 20)).toBe(12);
    expect(startGain(advice(-2), null, 20)).toBe(0);
  });
});
