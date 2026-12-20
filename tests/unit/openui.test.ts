import { describe, expect, it } from "vitest";
import { GenRequest, aliasIntent, buildContext, type GenContext } from "@/openui/context";
import { guard } from "@/openui/guard";
import { answerByRules, ideas, outOfReach, program, type Scene } from "@/openui/standard";
import { programText } from "@/openui/prompt";
import { named as sourcesNamed } from "@/engine/names";
import replays from "../../fixtures/generated/index.json";
import schema from "@/openui/generated/schema.json";
import { checkConfiguration } from "@/engine/routes";
import { alignTime, comparable } from "@/proof/align";
import { SAMPLES, replayFor, sampleContract, sampleOrder, type Replay } from "@/state/sample";
import { receiptMarkdown } from "@/state/export";
import { captured, snap, src, want } from "../helpers";

const S = snap([src("src_host", { name: "Host" }), src("src_guest", { name: "Guest", monitor: "only" })]);
const ctx = (p: Partial<GenContext> = {}): GenContext => ({
  ...buildContext({
    snapshot: S,
    assertions: [],
    config: [],
    latest: null,
    hasBefore: false,
    aliases: false,
  }),
  ...p,
});
const heard = () => ctx({ sources: ctx().sources.map((s) => ({ ...s, heardAtDb: -20 })) });
const g = (p: string, c = ctx()) => guard(p, schema as never, c);
const GOOD = `root = Stage([r1], panel, "The guest goes on track 1.")\nr1 = Requirement("src_guest", 1, "present")\npanel = Panel("Guest is missing", [fix], "src_guest")\nfix = FixRoute("src_guest")`;

describe("guard", () => {
  it("accepts a valid program and keeps requirements unconfirmed", () => {
    const r = g(GOOD);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.panel).toEqual({ title: "Guest is missing", about: "src_guest" });
    expect(r.requirements).toMatchObject([
      { sourceId: "src_guest", track: 1, expectation: "present", confirmed: false, origin: "model-proposed" },
    ]);
  });
  it.each<[string, string, RegExp, GenContext?]>([
    [
      "unknown requirement source",
      GOOD.replace('Requirement("src_guest"', 'Requirement("src_evil"'),
      /unknown source/,
    ],
    ["unknown control source", GOOD.replace('FixRoute("src_guest")', 'FixRoute("nope")'), /unknown source/],
    ["unknown panel source", GOOD.replace('[fix], "src_guest"', '[fix], "nope"'), /unknown source/],
    ["a track that isn't recorded", GOOD.replace('"src_guest", 1', '"src_guest", 6'), /isn't recorded/],
    [
      "contradiction",
      GOOD.replace("[r1]", "[r1, r2]") + `\nr2 = Requirement("src_guest", 1, "absent")`,
      /both present and absent/,
    ],
    ["undefined reference", GOOD.replace("[fix]", "[fix, ghost]"), /never defined/],
    [
      "a level without a recording",
      `root = Stage([], p)\np = Panel("x", [l], "src_guest")\nl = Level("src_guest", "src_host")`,
      /needs a recording/,
    ],
    [
      "a claim of success",
      GOOD.replace("The guest goes on track 1.", "I've fixed the guest."),
      /Only measurements/,
    ],
    ["a claim in a title", GOOD.replace("Guest is missing", "Guest is fixed"), /Only measurements/],
    ["one option", `root = Stage([], q)\nq = Question("Which?", ["Only this"])`, /2 to 4/],
    ["overlong text", GOOD.replace("Guest is missing", "x".repeat(400)), /too long/],
    ["empty output", "", /no Stage root/],
    ["prose", "Sure! Here is your panel.", /no Stage root/],
    ["empty answer", `root = Stage([])`, /empty/],
    ["unknown component", `root = Stage([], a)\na = RawHtml("<script>alert(1)</script>")`, /./],
  ])("rejects %s", (_, p, why, c) => {
    const r = g(p, c);
    expect(r.ok).toBe(false);
    expect(r.problems.join(" ")).toMatch(why);
  });
  it("allows level controls once both were heard", () =>
    expect(
      g(
        `root = Stage([], p)\np = Panel("Guest next to Host", [l, t], "src_guest")\nl = Level("src_guest", "src_host")\nt = Tone("src_guest", 4, 0, -3)`,
        heard(),
      ).problems,
    ).toEqual([]));
  it("survives hostile and truncated input", () => {
    for (const p of ["((((".repeat(3000), GOOD.slice(0, 60), "\u0000\uffff", `root = Stage([], root)`])
      expect(() => g(p)).not.toThrow();
    expect(g(GOOD.slice(0, 60)).ok).toBe(false);
  });
});

const scene = (id: "interview" | "stream", key: string): Scene => {
  const e = SAMPLES.find((x) => x.id === id)!,
    r = captured(key);
  return {
    snapshot: r.snapshot,
    ids: sampleOrder(e, r.snapshot),
    assertions: sampleContract(e, r.snapshot),
    latest: r,
  };
};
const named = (s: Scene, n: string) => s.snapshot.sources.find((x) => x.name === n)!.id;
const scenes: [string, Scene][] = [
  ["interview", scene("interview", "baseline")],
  ["fixed interview", scene("interview", "all-both")],
  ["stream", scene("stream", "stream-baseline")],
  ["fixed stream", scene("stream", "stream-both")],
];
const context = (s: Scene) =>
  buildContext({
    snapshot: s.snapshot,
    assertions: s.assertions,
    config: checkConfiguration(s.snapshot, s.assertions),
    latest: s.latest && { checks: s.latest.checks, measurements: s.latest.measurements, current: true },
    hasBefore: false,
    aliases: false,
  });
describe("answers by rules", () => {
  it.each(scenes)("every idea for the %s is understood and passes the same guard", (_, s) => {
    const all = ideas(s);
    expect(all.length).toBeGreaterThan(1);
    for (const t of [...all, "hello", "make it louder", "why is the music missing", "remove the hiss"]) {
      const a = answerByRules(t, s),
        r = g(program(a), context(s));
      expect(r.problems, t).toEqual([]);
      if (all.includes(t)) expect(a.question, t).toBeUndefined();
    }
  });
  it("draws what can't be done, offers the nearest thing, and passes the guard", () => {
    for (const [, s] of [scenes[0]!, scenes[2]!]) {
      const voice = s.snapshot.sources.find((x) => s.ids.includes(x.id) && /^(Host|Mic)$/.test(x.name))!;
      for (const [t, what] of [
        [`add some reverb to ${voice.name}`, "reverb"],
        ["make me sound like I'm in a cathedral with echo", "reverb"],
        ["remove the echo", "echo"],
        ["start the stream", "stream"],
        ["go live now", "stream"],
        ["start recording", "record"],
        ["trim my last recording", "edit"],
        ["switch to my camera scene", "video"],
      ] as const) {
        const a = answerByRules(t, s),
          c = a.panel?.controls[0];
        expect(c?.slice(0, 2), t).toEqual(["CantDo", what]);
        expect(a.panel?.about, t).toBeUndefined();
        if (what === "reverb" || what === "echo") expect(c?.[2], t).toBe(voice.id);
        expect(g(program(a), context(s)).problems, t).toEqual([]);
      }
    }
  });
  it("lowers the music under a voice instead of taking anyone off the recording", () => {
    const [i, g] = [scenes[0]![1], scenes[2]![1]];
    for (const [s, t, talker] of [
      [g, "Drop the music when I talk", "Mic"],
      [i, "Drop the music when Host talks", "Host"],
      [i, "fade the music while Guest is speaking", "Guest"],
      [g, "turn the music down when I talk", "Mic"],
    ] as const) {
      const a = answerByRules(t, s);
      expect(a.requirements, t).toBeUndefined();
      expect(a.panel?.controls, t).toEqual([
        ["Effect", named(s, "Music"), "duck", "medium", named(s, talker)],
      ]);
    }
  });
  it("explains a question about a source without changing anything", () => {
    const s = scenes[0]![1];
    for (const t of [
      "what is talkback?",
      "Is Guest on the recording?",
      "how is Music set up",
      "who is Host",
    ]) {
      const a = answerByRules(t, s);
      expect(a.requirements, t).toBeUndefined();
      expect(a.panel?.controls[0]?.[0], t).toBe("Why");
      expect(g(program(a), context(s)).problems, t).toEqual([]);
    }
    expect(answerByRules("what is this?", s).requirements).toBeUndefined();
    // Asking for a change in question form is still a change.
    expect(answerByRules("could you take Host off the recording?", s).requirements?.length).toBeGreaterThan(
      0,
    );
  });
  it("answers a yes-or-no question without changing the goal", () => {
    const s = scenes[0]![1];
    for (const t of [
      "can the audience hear talkback?",
      "does Guest get recorded?",
      "has Music got its own track?",
    ]) {
      const a = answerByRules(t, s);
      expect(a.requirements, t).toBeUndefined();
      expect(g(program(a), context(s)).problems, t).toEqual([]);
    }
    expect(answerByRules("what is talkback?", s).reply).toMatch(/private line/);
    expect(answerByRules("is everything okay?", s).reply).toMatch(/^Not yet\. Guest isn’t on the recording/);
    expect(answerByRules("is everything okay?", scenes[1]![1]).reply).toMatch(/^Yes/);
  });
  it("reads a size in dB, signed or not, as a level change", () => {
    const s = scenes[1]![1];
    for (const [t, who, title] of [
      ["Host +4.5 dB", "Host", "Turn Host up"],
      ["make the music -6dB", "Music", "Turn Music down"],
      ["lower the guest by 2 decibels", "Guest", "Turn Guest down"],
    ] as const) {
      const a = answerByRules(t, s);
      expect(a.panel?.controls[0]?.slice(0, 2), t).toEqual(["Level", named(s, who)]);
      expect(a.panel?.title, t).toBe(title);
    }
    expect(answerByRules("turn the music down to -20 dB", s).panel?.controls).toEqual([
      ["Setting", named(s, "Music"), "volume", -20],
    ]);
  });
  it("sends a quiet or muffled why to the level or tone, and a missing one to the route", () => {
    const s = scenes[0]![1];
    expect(answerByRules("why is my host so quiet", s).panel?.controls[0]?.[0]).toBe("Level");
    expect(answerByRules("why can't I hear my guest?", s).panel?.title).toBe(
      "Why Guest isn’t on the recording",
    );
  });
  it("does the half of a request OBS can do", () => {
    const s = scenes[1]![1],
      c = answerByRules("remove the background noise from the guest and fix the echo", s).panel?.controls;
    expect(c?.map((x) => x[0])).toEqual(["CantDo", "Effect"]);
  });
  it("names the direction in a level title, and never measures against a private channel", () => {
    const s = scenes[0]![1],
      a = answerByRules("Turn the music down 6 dB", s);
    expect(a.panel?.title).toBe("Turn Music down");
    const q = answerByRules("Mic is too quiet", s).panel?.controls[0];
    expect(q?.[0]).toBe("Level");
    expect(q?.[2]).not.toBe(named(s, "Talkback"));
  });
  it("leaves possible requests alone, even with words that sound like video or recording", () => {
    for (const t of [
      "record a check",
      "Host is too quiet",
      "why is Guest missing",
      "make the recording sound good",
    ])
      expect(outOfReach(t.toLowerCase(), false), t).toBeNull();
    expect(outOfReach("the camera mic is too quiet", true)).toBeNull();
    expect(outOfReach("the camera mic is too quiet", false)).toBe("video");
  });
  it("opens the fix for a missing source", () => {
    const s = scenes[0]![1];
    expect(answerByRules("Why can't I hear my guest?", s).panel).toMatchObject({
      about: named(s, "Guest"),
      controls: [
        ["Why", named(s, "Guest")],
        ["FixRoute", named(s, "Guest")],
      ],
    });
  });
  it("only touches the source that was named", () => {
    const s = scenes[0]![1],
      a = answerByRules("keep the music out", s);
    expect(new Set(a.requirements!.map((r) => r.sourceId))).toEqual(new Set([named(s, "Music")]));
    expect(a.requirements!.every((r) => r.expectation === "absent" && !r.confirmed)).toBe(true);
  });
  it("handles one in and one out", () => {
    const s = { ...scenes[0]![1], assertions: [] },
      a = answerByRules("I want the guest but not the producer", s),
      on = (n: string) => a.requirements!.filter((r) => r.sourceId === named(s, n)).map((r) => r.expectation);
    expect(on("Guest")).toContain("present");
    expect(on("Talkback")).not.toContain("present");
  });
  it("compares a quiet mic with the game", () => {
    const s = scenes[3]![1];
    expect(answerByRules("my mic is too quiet", s).panel?.controls).toEqual([
      ["Level", named(s, "Mic"), named(s, "Game")],
    ]);
  });
  it("asks for a recording before judging levels", () => {
    const s = { ...scenes[3]![1], latest: null };
    expect(answerByRules("my mic is too quiet", s)).toMatchObject({
      reply: expect.stringMatching(/Record a check/),
    });
  });
  it("asks when it doesn't understand", () =>
    expect(answerByRules("make it good", scenes[0]![1]).question?.options.length).toBeGreaterThan(1));
});
describe("what the model is sent", () => {
  it("carries only allowlisted fields", () => {
    const dirty = {
      intent: "x",
      context: {
        ...ctx(),
        password: "hunter2",
        path: "/home/me",
        sources: ctx().sources.map((s) => ({
          ...s,
          obsUuid: "uuid",
          settings: { local_file: "/home/me/a.wav" },
        })),
      },
    };
    const out = JSON.stringify(GenRequest.parse(dirty));
    for (const bad of ["hunter2", "/home/me", "uuid", "local_file"]) expect(out).not.toContain(bad);
  });
  it("leaves out scene names, warnings and paths", () => {
    const out = JSON.stringify(context(scenes[0]![1]));
    expect(out).not.toMatch(/sceneMembership|obsUuid|recordDirectory|waveform|"warnings"/);
  });
  it("replaces names when aliases are on", () => {
    const c = buildContext({
      snapshot: S,
      assertions: [],
      config: [],
      latest: null,
      hasBefore: false,
      aliases: true,
    });
    expect(JSON.stringify(c)).not.toMatch(/"Host"|"Guest"/);
    expect(aliasIntent("Put guest on 2, not the Host. Guestbook stays", S)).toBe(
      "Put Source 2 on 2, not the Source 1. Guestbook stays",
    );
  });
  it("handles names with regex characters", () =>
    expect(aliasIntent("mute Mic (1)+", snap([src("a", { name: "Mic (1)+" })]))).toBe("mute Source 1"));
  it("rejects an empty or oversized goal", () => {
    expect(GenRequest.safeParse({ intent: "  ", context: ctx() }).success).toBe(false);
    expect(GenRequest.safeParse({ intent: "x".repeat(601), context: ctx() }).success).toBe(false);
  });
});
describe("before and after alignment", () => {
  const a = captured("baseline"),
    b = captured("guest-both");
  it("maps a moment in a cue to the same offset in the other recording", () => {
    for (const w of a.windows) {
      const o = b.windows.find((x) => x.sourceId === w.sourceId)!;
      expect(alignTime(a, b, w.startSec + 1)).toBeCloseTo(o.startSec + 1, 3);
    }
  });
  it("never leaves the recording", () => {
    for (const t of [0, 0.5, a.durationSec, 999]) {
      const x = alignTime(a, b, t);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(b.durationSec);
    }
  });
  it("only compares like with like", () => {
    expect(comparable(a, b)).toBe(true);
    expect(comparable(a, { ...b, windows: b.windows.slice(1) })).toBe(false);
  });
});
describe("markdown report", () => {
  it("escapes names and lists limitations", () => {
    const r = captured("baseline");
    r.contractTitle = "A | <script>";
    r.snapshot.sources[0]!.name = "Host | `x`";
    r.assertions = [want(r.snapshot.sources[0]!.id, 1)];
    const md = receiptMarkdown(r);
    expect(md).toContain("# A \\| \\<script\\>");
    expect(md).not.toContain("<script>");
    expect(md).toContain("What this doesn't prove");
  });
});

describe("programText", () => {
  const body = 'root = Stage([], null, "Hi")\nr1 = Requirement("a", 1, "present")';
  it("unwraps the gateway's markers and code fence", () => {
    expect(
      programText(`\n]]>openui:content?thesys=true\n\`\`\`openui-lang\n${body}\n\`\`\`\n]]>openui:end\n`),
    ).toBe(body);
  });
  it("leaves a bare program alone and copes with a half-streamed one", () => {
    expect(programText(body)).toBe(body);
    expect(programText("]]>openui:content?thesys=true\n```openui-lang\nroot = Sta")).toBe("root = Sta");
  });
});

describe("kept-out sources", () => {
  const c = ctx({ requirements: [{ sourceId: "src_guest", track: 1, expectation: "absent" }] });
  const add = `root = Stage([r1], null, "Everyone should be on track 1.")\nr1 = Requirement("src_guest", 1, "present")`;
  const ask = (request: string) => guard(add, schema as never, c, sourcesNamed(request, S.sources));
  it("stay out unless the request names them", () => {
    expect(ask("Put everything in one mix").problems.join()).toMatch(/meant to stay out/);
    expect(ask("Let the guest be heard too").ok).toBe(true);
  });
  it("stay out in every saved sample answer", () => {
    let n = 0;
    for (const e of SAMPLES)
      for (const key of ["baseline", "all-both", "stream-baseline", "stream-both"] as const) {
        if (key.startsWith("stream") !== (e.id === "stream")) continue;
        const s = captured(key).snapshot,
          shown = sampleOrder(e, s).map((id) => s.sources.find((x) => x.id === id)!),
          context = buildContext({
            snapshot: { ...s, sources: shown },
            assertions: sampleContract(e, s),
            config: [],
            latest: null,
            hasBefore: false,
            aliases: false,
          });
        // Levels come from a recording, which this test leaves out.
        context.sources.forEach((x) => (x.heardAtDb = -20));
        for (const r of (replays as Replay[]).filter((x) => x.configHash === s.configHash)) {
          expect(
            guard(r.program, schema as never, context, sourcesNamed(r.intent, shown)).problems,
            r.intent,
          ).toEqual([]);
          n++;
        }
      }
    expect(n).toBe(replays.length);
  });
  it("finds a recorded answer whatever the case, punctuation or spacing, but only for the same setup", () => {
    const r = (replays as Replay[]).find((x) => x.intent === "Make Host sound warmer")!;
    for (const typed of ["make host sound warmer", "  Make Host  sound warmer! ", "MAKE HOST SOUND WARMER."])
      expect(replayFor(typed, r.configHash)?.program, typed).toBe(r.program);
    expect(replayFor("Make Host sound warmer please", r.configHash)).toBeNull();
    expect(replayFor("Make Host sound warmer", "another-setup")).toBeNull();
    const why = (replays as Replay[]).find((x) => x.intent === "Why is Guest missing?")!;
    expect(replayFor("why’s guest missing", why.configHash)).toBeNull();
    expect(replayFor("why is Guest missing", why.configHash)?.program).toBe(why.program);
  });
});
