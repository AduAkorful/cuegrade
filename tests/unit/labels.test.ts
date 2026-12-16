import { describe, expect, it } from "vitest";
import type { Snapshot } from "@/domain/schemas";
import { configHash } from "@/domain/hash";
import { freeName, labelled, type Labels } from "@/engine/labels";
import { kindOf, named, unclear } from "@/engine/names";
import { isVoice } from "@/engine/sound";
import { aliasIntent, buildContext } from "@/openui/context";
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
