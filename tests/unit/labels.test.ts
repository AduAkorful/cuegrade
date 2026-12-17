import { draftFrom } from "@/engine/wishes";
import { describe, expect, it } from "vitest";
import type { Snapshot } from "@/domain/schemas";
import { configHash } from "@/domain/hash";
import { freeName, labelled, type Labels } from "@/engine/labels";
import { kindOf, named, spellOut, unclear } from "@/engine/names";
import { isVoice } from "@/engine/sound";
import { aliasIntent, buildContext, unalias } from "@/openui/context";
import { answerByRules } from "@/openui/standard";
import { snap, src } from "../helpers";

const S = {
  ...snap([
    src("a", { name: "Audio Input Capture", inputKind: "pulse_input_capture" }),
    src("b", { name: "Audio Input Capture 2", inputKind: "pulse_input_capture" }),
    src("c", { name: "Music" }),
  ]),
  mode: "imported" as const,
};
const L: Labels = {
  a: { name: "My mic", kind: "voice", typed: false },
  b: { name: "Dave", kind: "guest", typed: true },
};
const context = (s: Snapshot, aliases: boolean) =>
  buildContext({ snapshot: s, assertions: [], config: [], latest: null, hasBefore: false, aliases });

describe("labels", () => {
  it("rename in Cuegrade, keep the OBS name, and can be taken off again", () => {
    const x = labelled(S, L);
    expect(x.sources.map((s) => [s.name, s.obsName])).toEqual([
      ["My mic", "Audio Input Capture"],
      ["Dave", "Audio Input Capture 2"],
      ["Music", undefined],
    ]);
    expect(labelled(x, L)).toEqual(x);
    expect(labelled(x, {})).toEqual(S);
  });
  it("never look like a change in OBS", () => expect(configHash(labelled(S, L))).toBe(configHash(S)));
  it("leave the samples alone", () => {
    const f = { ...S, mode: "fixture" as const };
    expect(labelled(f, L)).toBe(f);
  });
  it("never give two sources one name", () => {
    expect(freeName("music", "a", S.sources)).toBe("music 2");
    expect(freeName("  Dave   B ", "a", S.sources)).toBe("Dave B");
    expect(freeName("Audio Input Capture 2", "a", labelled(S, L).sources)).toBe("Audio Input Capture 2 2");
  });
  it("decide the kind, whatever the OBS name says", () => {
    const m = { ...S.sources[2]!, kind: "guest" as const };
    expect(kindOf(m)?.key).toBe("guest");
    expect(isVoice(m)).toBe(true);
    expect(isVoice({ ...S.sources[0]!, kind: "music" })).toBe(false);
  });
  it("are only asked for when the name doesn't say", () => {
    const ask = (name: string) => unclear(src("z", { name, inputKind: "wasapi_input_capture" }));
    expect(["Audio Input Capture", "Mic/Aux 2", "Yeti X"].map(ask)).toEqual([true, true, true]);
    expect(["Mic/Aux", "Guest", "Spotify", "Discord"].map(ask)).toEqual([false, false, false, false]);
    expect(labelled(S, L).sources.some(unclear)).toBe(false);
  });
  it("make everyday words, the label and the OBS name all work", () => {
    const x = labelled(S, L).sources;
    expect([...named("put my guest on track 2", x)]).toEqual(["b"]);
    expect([...named("put Dave on track 2", x)]).toEqual(["b"]);
    expect([...named("mute audio input capture 2", x)]).toEqual(["b"]);
    expect([...named("is my mic on", x)]).toEqual(["a"]);
  });
});
describe("what the AI is told about labels", () => {
  const x = labelled(S, L);
  it("gets the kind, and nothing for a source nobody has identified", () => {
    expect(context(x, true).sources.map((s) => [s.label, s.kind])).toEqual([
      ["Source 1", "voice"],
      ["Source 2", "guest"],
      ["Source 3", "music"],
    ]);
    expect(context(S, true).sources[1]!.kind).toBeNull();
  });
  it("never gets a typed name, even when real names are shared", () => {
    const c = context(x, false);
    expect(c.sources.map((s) => s.label)).toEqual(["My mic", "Source 2", "Music"]);
    expect(JSON.stringify(c)).not.toContain("Dave");
    expect(aliasIntent("Put Dave on track 2, not Music", x, false)).toBe(
      "Put Source 2 on track 2, not Music",
    );
    expect(aliasIntent("Put dave on track 2, not Music", x, true)).toBe(
      "Put Source 2 on track 2, not Source 3",
    );
  });
});

describe("what OBS happens to do is not a wish", () => {
  const s = {
    ...snap([
      src("g", { name: "Guest", monitor: "only" }),
      src("t", { name: "Talkback", tracks: { ...src("x").tracks, 1: false } }),
    ]),
    mode: "live-obs" as const,
  };
  const context = buildContext({
    snapshot: s,
    assertions: draftFrom(s, ["g", "t"]),
    config: [],
    latest: null,
    hasBefore: false,
    aliases: false,
  });
  it("so a guest left off by mistake isn't private, and a producer kept off still is", () =>
    expect([...new Set(context.requirements.map((r) => r.sourceId))]).toEqual(["t"]));
  it("so asking why offers to put them back", () => {
    const a = answerByRules("why can't I hear my guest", {
      snapshot: s,
      ids: ["g", "t"],
      assertions: draftFrom(s, ["g", "t"]),
      latest: null,
    });
    expect(a.requirements?.map((r) => `${r.id}:${r.expectation}`)).toEqual(["g:t1:present"]);
    expect(a.panel?.controls.map((c) => c[0])).toEqual(["Why", "FixRoute"]);
  });
});

describe("a word from a name is enough", () => {
  const s = snap(
    ["Pulpit Mic", "Choir Mics", "Worship Keys", "Click Track", "Intro Jingle", "Guest 1", "Guest 2"].map(
      (name) => src(name, { name }),
    ),
  );
  const who = (text: string) => [...named(text, s.sources)];
  it("to find the one source meant", () => {
    expect(who("the choir isn't coming through")).toEqual(["Choir Mics"]);
    expect(who("turn off the keyboard")).toEqual(["Worship Keys"]);
    expect(who("mute the click and the jingle")).toEqual(["Click Track", "Intro Jingle"]);
    expect(who("the pastor needs a track")).toEqual(["Pulpit Mic"]);
  });
  it("and it becomes the stand-in before it is sent", () =>
    expect(aliasIntent("Keep the choir and the click out of the mix", s)).toBe(
      "Keep the Source 2 and the Source 4 out of the mix",
    ));
  it("but ordinary and shared words are left alone", () => {
    expect(aliasIntent("record the mic track in the main mix", s)).toBe(
      "record the mic track in the main mix",
    );
    expect(who("the track")).toEqual([]);
  });
});

describe("numbered names", () => {
  it("writes a plural list out, only when those sources exist", () => {
    const g = [{ name: "Guest 1" }, { name: "Guest 2" }];
    expect(spellOut("only the host and guests 1 and 2", g)).toBe("only the host and Guest 1 and Guest 2");
    expect(spellOut("put it on tracks 1 and 2", g)).toBe("put it on tracks 1 and 2");
  });
});

describe("stand-ins in a reply", () => {
  it("become names, one at a time, in lists and in ranges", () => {
    const names = ["Host", "Guest", "Music", "Keys"],
      back = (t: string) => unalias(t, (n) => names[n - 1] ?? null);
    expect(back("Source 2 stays off.")).toBe("Guest stays off.");
    expect(back("Sources 1, 2 and 3 should be in.")).toBe("Host, Guest and Music should be in.");
    expect(back("Keep Sources 2–4 off track 2.")).toBe("Keep Guest, Music, Keys off track 2.");
    expect(back("Source 9 and tracks 1 and 2")).toBe("Source 9 and tracks 1 and 2");
  });
});
