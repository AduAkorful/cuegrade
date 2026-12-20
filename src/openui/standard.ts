/**
 * Answers made without a model: the buttons in the picture, and simple requests matched by rules when no model is set up or it fails.
 * The output is ordinary OpenUI Lang, so it goes through the same parser, guard and renderer. The screen says when rules answered.
 */
import type { Assertion, Receipt, Snapshot, TrackNo } from "@/domain/schemas";
import { CATALOG, type EffectId, type SettingId, type Strength } from "@/engine/effects";
import { kindOf, listed, mentions } from "@/engine/names";
import { checkConfiguration, recordedTracks, evaluateRoute } from "@/engine/routes";
import { aimOf, compareLevel, isVoice, levelOf, quietVoice } from "@/engine/sound";
import { mixTrack, setWant, solos, wantOf, observed } from "@/engine/wishes";
import type { OutOfReach } from "@/components/panels";

export type Control =
  | ["Why" | "FixRoute" | "Listen", string]
  | ["Level", string, string]
  | ["Tone", string, number, number, number]
  | ["Effect", string, EffectId, Strength, string?]
  | ["Setting", string, SettingId, number]
  | ["TrackGrid", string[]]
  | ["Note", string]
  | ["CantDo", OutOfReach, string?];
export interface Answer {
  requirements?: Assertion[];
  panel?: { title: string; controls: Control[]; about?: string };
  question?: { prompt: string; options: string[] };
  reply?: string;
}
const q = (v: unknown) => JSON.stringify(v);
export function program(a: Answer): string {
  const reqs = a.requirements ?? [],
    lines = [
      `root = Stage([${reqs.map((_, i) => `r${i + 1}`).join(", ")}], ${a.panel ? "panel" : a.question ? "ask" : "null"}${a.reply ? `, ${q(a.reply)}` : ""})`,
    ];
  reqs.forEach((r, i) =>
    lines.push(`r${i + 1} = Requirement(${q(r.sourceId)}, ${r.track}, ${q(r.expectation)})`),
  );
  if (a.panel) {
    lines.push(
      `panel = Panel(${q(a.panel.title)}, [${a.panel.controls.map((_, i) => `c${i + 1}`).join(", ")}]${a.panel.about ? `, ${q(a.panel.about)}` : ""})`,
    );
    a.panel.controls.forEach(([n, ...x], i) => lines.push(`c${i + 1} = ${n}(${x.map(q).join(", ")})`));
  }
  if (a.question) lines.push(`ask = Question(${q(a.question.prompt)}, ${q(a.question.options)})`);
  return lines.join("\n");
}

export interface Scene {
  snapshot: Snapshot;
  ids: string[];
  assertions: Assertion[];
  latest: Receipt | null;
  /** Set when only some answers can be followed through, as in a sample. */ can?: (a: Answer) => boolean;
}
const nameOf = (s: Scene, id: string) => s.snapshot.sources.find((x) => x.id === id)?.name ?? "This source";
const TONES: [RegExp, [number, number, number]][] = [
  [/bright|crisp|clear|muffled|dull/, [-3, 1, 5]],
  [/harsh|tinny|thin|sharp/, [3, 0, -6]],
  [/boomy|muddy/, [-6, 0, 1]],
  [/./, [5, 0, -4]],
];
const LOUD =
    /\b(quiet\w*|loud\w*|volume|level\w*|balance\w*|drown\w*|turn .*(up|down)|too (low|soft))\b|\d(?:\.\d+)?\s*(?:db|decibels?)\b/,
  TONE =
    /\b(warm\w*|bass\w*|deep\w*|tone|eq|equali[sz]\w*|bright\w*|crisp\w*|harsh\w*|thin|tinny|muffled|boomy|muddy|dull|radio|sounds?|clearer)\b/;
const NOT_IN_OBS = /\b(echo\w*|reverb\w*)\b/,
  EFFECT_WORDS: [EffectId, RegExp][] = [
    ["noise", /\b(noise|noisy|hiss\w*|hum|humming|buzz\w*|fans?|static|suppression)\b/],
    ["gate", /\b(gate|keyboard (noise|clicks?)|breath\w*|background sounds?|between words)\b/],
    ["expander", /\bexpander\b/],
    [
      "duck",
      /\b(duck\w*|(lower|quieter|down|dip|drop|fade|soft\w*|reduce|cut|less)\b.*\b(when|while|whenever)\b.*\b(talk|speak|sing|say)\w*|under (my|the|his|her|their) voice)\b/,
    ],
    ["limiter", /\b(limit\w*|clip\w*|distort\w*|peak\w*|blow\w* out)\b/],
    ["compressor", /\b(compress\w*|even (out)?|uneven|consistent|shout\w*)\b/],
    ["lift", /\b(whisper\w*|quiet parts?|soft parts?)\b/],
    ["flip", /\b(polarity|phase|hollow)\b/],
    ["boost", /\bboost\w*\b/],
  ],
  // "Remove the noise" turns noise removal on; only naming the filter itself turns it off.
  OFF =
    /\b(turn off|switch off|disable|take off|remove|get rid of|stop)\b.*\b(filter|removal|suppression|gate|expander|compress\w*|limiter|duck\w*)\b|\bstop (duck|gat|compress|limit)\w*/,
  WHY = /\b(why|where|what happened|can.?t (i )?hear|missing|silent)\b/,
  // A question that asks for nothing to change: explained, never acted on.
  QUESTION =
    /^\s*(what|what.?s|who|which|how|is|isn.?t|are|aren.?t|does|doesn.?t|do|did|should|would|will|could|can|has|have|am i)\b/,
  ACT =
    /\b(make|turn|put|add|remove|take|drop|keep|set(?! up)|lower|raise|mute|unmute|give|let|hide|fix|move|boost|cut|change|switch|get rid)\b/,
  APART = /\b(own|separate\w*|alone|isolat\w*|each|individual\w*)\b/,
  MIXED = /\b(one mix|one track|together|mixed|full mix)\b/;
const NOT = /\b(without|no|not|never|nobody|don.?t|out|off|private|remove|drop|except|hide)\b/,
  SPLIT =
    /[,.;]|\bbut (?!not)|\band (?=keep|leave|put|add|remove|take|drop|give|don|let|make|nobody|no )|(?=\bbut not\b)/;

/** Complete requests that make sense for this setup right now. */
export function ideas(s: Scene): string[] {
  const src = s.ids.map((id) => s.snapshot.sources.find((x) => x.id === id)!).filter(Boolean),
    mix = mixTrack(s.snapshot, s.assertions),
    checks = checkConfiguration(s.snapshot, s.assertions),
    bad = (id: string) => checks.some((c) => c.verdict === "fail" && c.assertionId.startsWith(`${id}:t`));
  const want = (id: string) => wantOf(s.assertions, id, mix),
    missing = src.find((x) => want(x.id) === "in" && bad(x.id)),
    priv = src.find((x) => ["crew", "call"].includes(kindOf(x)?.key ?? "")),
    voice = src.find(isVoice),
    quiet = quietVoice(s.latest, src, mix);
  return [
    missing && `Why is ${missing.name} missing?`,
    quiet && `${nameOf(s, quiet.sourceId)} is too quiet`,
    solos(s.assertions, mix).length
      ? "Put everything back in one mix"
      : recordedTracks(s.snapshot).length > 1 && src.length > 1
        ? "I want to edit each voice separately"
        : null,
    priv && (want(priv.id) === "out" ? `Let ${priv.name} be heard too` : `Keep ${priv.name} out`),
    voice && `Make ${voice.name} sound warmer`,
  ]
    .filter((x): x is string => !!x && (!s.can || s.can(answerByRules(x, { ...s, can: undefined }))))
    .slice(0, 4);
}
/** Puts each of these on a track of its own, next to the full mix. */
function apart(s: Scene, ids: string[]): { rows: Assertion[]; left: string[] } {
  const mix = mixTrack(s.snapshot, s.assertions),
    have = solos(s.assertions, mix),
    free = recordedTracks(s.snapshot).filter((t) => t !== mix && !have.some((h) => h.track === t));
  const rows: Assertion[] = [],
    left: string[] = [];
  const row = (sourceId: string, track: TrackNo, expectation: Assertion["expectation"]) =>
    rows.push({
      id: `${sourceId}:t${track}`,
      sourceId,
      track,
      expectation,
      origin: "user",
      confirmed: false,
    });
  for (const id of ids) {
    const t = have.find((h) => h.sourceId === id)?.track ?? free.shift();
    if (!t) {
      left.push(id);
      continue;
    }
    row(id, mix, "present");
    for (const o of s.ids) row(o, t, o === id ? "present" : "absent");
  }
  return { rows, left };
}
/** Whose own track was asked for. A name said again next to "own track" is deliberate, so only those count. */
function whoApart(request: string, src: Snapshot["sources"], all: string[]): string[] {
  const named = (t: string) => [...new Set(mentions(t, src).flatMap((m) => m.ids))],
    parts = request.split(SPLIT).filter(Boolean),
    i = parts.findIndex((c) => APART.test(c.toLowerCase())),
    here = i < 0 ? [] : named(parts[i]!),
    before = named(parts.slice(0, Math.max(0, i)).join(" , "));
  return here.length && here.every((id) => before.includes(id)) ? here : all;
}
/** What a kind of source is, said when someone asks. */
const WHAT: Record<string, (n: string) => string> = {
  crew: (n) =>
    `${n} is the private line between you and your producer. You hear it; the recording shouldn’t.`,
  call: (n) => `${n} is your private call. You hear your friends; the recording shouldn’t.`,
  guest: (n) => `${n} is your guest’s voice.`,
  music: (n) => `${n} is the music bed under the voices.`,
  game: (n) => `${n} is the game’s own sound.`,
  voice: (n) => `${n} is a microphone.`,
};
const OUT_TITLE: Record<OutOfReach, string> = {
  reverb: "No reverb in OBS",
  echo: "Echo comes from the room",
  stream: "Going live stays with you",
  record: "Your recording, your button",
  edit: "That recording is already made",
  video: "Sound only",
};
/** Requests no control here can carry out. Video words count only when no source is named, since a source may be called "Camera mic". */
export function outOfReach(t: string, named: boolean): OutOfReach | null {
  if (NOT_IN_OBS.test(t))
    return /\b(remove|reduce|less|get rid|cut|kill|stop|fix|too much|so much|take\b.*\boff)\b/.test(t)
      ? "echo"
      : "reverb";
  if (/\b(go(ing)? live|(start|stop|begin|end)\w* (the |my |a )?(stream|broadcast)\w*|stream now)\b/.test(t))
    return "stream";
  if (
    /\b(edit|trim|clean up)\b.*\b(recording|file|clip|vod)\b|\b(already recorded|last recording|old recording)\b/.test(
      t,
    )
  )
    return "edit";
  if (/\b(start|stop|begin|end)\w* (the |my |a )?recording\b|\bhit record\b/.test(t)) return "record";
  if (!named && /\b(scenes?|camera|webcam|video|overlay|resolution|bitrate|fps|frame rate)\b/.test(t))
    return "video";
  return null;
}
export function answerByRules(request: string, s: Scene): Answer {
  const t = request.toLowerCase(),
    src = s.ids.map((id) => s.snapshot.sources.find((x) => x.id === id)!).filter(Boolean),
    found = mentions(request, src),
    ids = [...new Set(found.flatMap((m) => m.ids))],
    mix = mixTrack(s.snapshot, s.assertions),
    N = (id: string) => nameOf(s, id);
  const ask = (prompt: string): Answer => {
    const o = ideas(s);
    return o.length > 1
      ? { question: { prompt: `${prompt} Do you mean one of these?`, options: o } }
      : { reply: `${prompt} Try naming a source, such as ${listed(src.slice(0, 2).map((x) => x.name))}.` };
  };
  const voice = ids.find((id) => isVoice(src.find((x) => x.id === id)!)) ?? ids[0] ?? src.find(isVoice)?.id;
  const effectsIn = (): { wanted: EffectId[]; controls: Control[] } => {
    const wanted = EFFECT_WORDS.filter(([, r]) => r.test(t)).map(([e]) => e);
    // "When Host talks" names the voice; "when I talk" means the first voice.
    const talker =
        ids.find((id) => isVoice(src.find((x) => x.id === id)!)) ?? src.find((x) => isVoice(x))?.id,
      // Ducking lowers one thing under a voice; the other filters go on whatever is named, or the voice.
      music =
        ids.find((id) => !isVoice(src.find((x) => x.id === id)!)) ??
        src.find((x) => kindOf(x)?.key === "music")?.id,
      // "Remove the noise and add a gate" is two wishes; each part says on or off for itself.
      parts = t.split(/[,.;]|\band\b|\bbut\b/);
    const controls = wanted.flatMap((e): Control[] => {
      const id = e === "duck" ? music : voice,
        words = EFFECT_WORDS.find(([x]) => x === e)![1],
        strength = OFF.test(parts.find((x) => words.test(x)) ?? t) ? "off" : "medium";
      if (!id || (e === "duck" && !talker)) return [];
      return [e === "duck" ? ["Effect", id, e, strength, talker!] : ["Effect", id, e, strength]];
    });
    return { wanted, controls };
  };
  const gone = /\b(missing|silent|can.?t (i )?hear|where)\b/.test(t);
  if (WHY.test(t) && ids[0] && (gone || !(LOUD.test(t) || TONE.test(t.replace(/\bsounds?\b/g, ""))))) {
    const id = ids[0],
      mine = s.assertions.filter((a) => a.sourceId === id),
      // Asking why is a wish of its own when all we have is what OBS happens to do: the opposite of that.
      asking: Assertion[] = mine.every(observed)
        ? [
            {
              id: `${id}:t${mix}`,
              sourceId: id,
              track: mix,
              expectation: evaluateRoute(s.snapshot, id, mix).status === "yes" ? "absent" : "present",
              origin: "user",
              confirmed: false,
            },
          ]
        : [],
      bad = checkConfiguration(s.snapshot, asking.length ? asking : mine).some((c) => c.verdict !== "pass"),
      wants = wantOf(
        asking.length ? [...s.assertions.filter((a) => a.sourceId !== id), ...asking] : s.assertions,
        id,
        mix,
      );
    return {
      ...(asking.length ? { requirements: asking } : {}),
      panel: {
        title: bad
          ? wants === "out"
            ? `Why ${N(id)} is on the recording`
            : `Why ${N(id)} isn’t on the recording`
          : `How ${N(id)} is set up`,
        about: id,
        controls: bad
          ? [
              ["Why", id],
              ["FixRoute", id],
            ]
          : [["Why", id]],
      },
    };
  }
  if (
    QUESTION.test(t) &&
    !ACT.test(t) &&
    ![LOUD, TONE, ...EFFECT_WORDS.map(([, r]) => r)].some((r) => r.test(t)) &&
    !outOfReach(t, ids.length > 0)
  ) {
    const id = ids[0];
    if (!id) {
      const checks = checkConfiguration(s.snapshot, s.assertions),
        off = src.filter((x) =>
          checks.some((c) => c.verdict === "fail" && c.assertionId.startsWith(`${x.id}:t`)),
        );
      if (
        !/\b(ok|okay|alright|all right|good|fine|right|wrong|ready|working|set|everything|anything)\b/.test(t)
      )
        return ask("Cuegrade changes who is heard on each track, and how they sound.");
      if (!off.length) return { reply: "Yes. Every source is set up the way you asked." };
      return {
        reply: `Not yet. ${listed(
          off.map((x) =>
            wantOf(s.assertions, x.id, mix) === "out"
              ? `${x.name} is on the recording`
              : `${x.name} isn’t on the recording`,
          ),
        )}. Press the button on ${off.length > 1 ? "each block" : "its block"} to fix it.`,
      };
    }
    const bad = checkConfiguration(
        s.snapshot,
        s.assertions.filter((a) => a.sourceId === id),
      ).some((c) => c.verdict !== "pass"),
      kind = kindOf(src.find((x) => x.id === id)!)?.key,
      what = /^\s*(what|who)\b/.test(t) && kind ? WHAT[kind]?.(N(id)) : undefined;
    return {
      ...(what ? { reply: what } : {}),
      panel: {
        title: `How ${N(id)} is set up`,
        about: id,
        controls: bad
          ? [
              ["Why", id],
              ["FixRoute", id],
            ]
          : [["Why", id]],
      },
    };
  }
  const beyond = outOfReach(t, ids.length > 0);
  if (beyond) {
    const out = beyond,
      id = out === "reverb" || out === "echo" ? voice : undefined,
      // "Remove the noise and fix the echo": the half OBS can do is still done.
      also = id ? effectsIn().controls : [];
    return {
      panel: {
        title: also.length ? "Cleaning up the sound" : OUT_TITLE[out],
        controls: [id ? ["CantDo", out, id] : ["CantDo", out], ...also],
      },
    };
  }
  // Settings OBS keeps on the source itself.
  const ms = /(-?\d+)\s*(ms\b|millisec)/.exec(t),
    side = /\b(?:to|on) the (left|right)\b|\b(cent(?:re|er))\b/.exec(t),
    mute = /\b(un)?mute\b/.exec(t),
    to =
      /\b(?:volume|level|fader)\b.*?\b(?:to|at)\s+([-−]?\d+(?:\.\d+)?)\s*db\b/.exec(t) ??
      /\b(?:down|up|set|put|bring|turn)\b.*?\bto\s+([-−]?\d+(?:\.\d+)?)\s*(?:db|decibels?)\b/.exec(t);
  // "Everything" and "except" widen or flip the named sources, so they are never guessed from the names alone.
  const except = /\b(?:except|other than|apart from|besides|but not|but)\b/.test(t),
    every = /\b(?:everything|every source|all (?:the |of the )?(?:sources|sounds|audio|inputs))\b/.test(t),
    targets =
      mute && (except || every) ? src.filter((x) => !except || !ids.includes(x.id)).map((x) => x.id) : ids;
  if (mute && (except || every) && (!targets.length || (except && !ids.length)))
    return { reply: "Tell me which sources, by name, and I’ll show what would be muted." };
  if (targets[0] && (ms || side || mute || to)) {
    const controls: Control[] = targets.map((id): Control =>
      to
        ? ["Setting", id, "volume", Number(to[1]!.replace("−", "-"))]
        : mute
          ? ["Setting", id, "mute", mute[1] ? 0 : 1]
          : ms
            ? ["Setting", id, "delay", Number(ms[1])]
            : ["Setting", id, "balance", side![1] === "left" ? -100 : side![1] === "right" ? 100 : 0],
    );
    return {
      panel: {
        title: to ? "Volume in OBS" : mute ? "Mute in OBS" : ms ? "Delay in OBS" : "Left and right",
        ...(targets.length === 1 ? { about: targets[0] } : {}),
        controls,
      },
    };
  }
  const { wanted, controls: effects } = effectsIn();
  if (wanted.length) {
    const controls = effects;
    if (controls.length)
      return {
        panel: {
          title: wanted.length > 1 ? "Cleaning up the sound" : CATALOG[wanted[0]!].title,
          ...(new Set(controls.map((c) => c[1])).size === 1 ? { about: controls[0]![1] as string } : {}),
          controls,
        },
      };
  }
  if (LOUD.test(t) && voice) {
    // Only what is meant to be heard is worth matching; a private channel is never the yardstick.
    const me = src.find((x) => x.id === voice)!,
      heard = src.filter((x) => x.id === voice || wantOf(s.assertions, x.id, mix) !== "out"),
      against =
        ids.find((id) => id !== voice && levelOf(s.latest, id, mix)) ??
        compareLevel(s.latest, me, heard, mix)?.otherId,
      aim = aimOf(request);
    if (!levelOf(s.latest, voice, mix) || !against)
      return {
        reply: `Record a check first. Then ${N(voice)}’s level can be measured against the others.`,
      };
    return {
      panel: {
        title: aim ? `Turn ${N(voice)} ${aim}` : `${N(voice)} next to ${N(against)}`,
        about: voice,
        controls: TONE.test(t.replace(/\bsounds?\b/g, ""))
          ? [
              ["Level", voice, against],
              ["Tone", voice, ...TONES.find(([r]) => r.test(t))![1]],
            ]
          : [["Level", voice, against]],
      },
    };
  }
  if (TONE.test(t) && !/\btracks?\b/.test(t) && voice)
    return {
      panel: {
        title: `Shape how ${N(voice)} sounds`,
        about: voice,
        controls: [["Tone", voice, ...TONES.find(([r]) => r.test(t))![1]]],
      },
    };
  const said: string[] = [];
  let rows: Assertion[] = [],
    hit = false,
    now = s.assertions;
  const merge = (next: Assertion[]) => {
    const k = new Set(next.map((x) => x.id));
    rows = [...rows.filter((x) => !k.has(x.id)), ...next];
    now = [...now.filter((x) => !k.has(x.id)), ...next];
  };
  const out = new Set<string>();
  for (const c of request.split(SPLIT)) {
    if (!c || APART.test(c) || MIXED.test(c)) continue;
    for (const id of new Set(mentions(c, src).flatMap((m) => m.ids))) {
      hit = true;
      const w = NOT.test(c.toLowerCase()) ? "out" : "in";
      if (w === "out") out.add(id);
      else out.delete(id);
      if (wantOf(now, id, mix) === w) continue;
      merge(setWant(s.snapshot, now, id, w).filter((a) => a.sourceId === id));
      said.push(w === "in" ? `${N(id)} should be on the recording.` : `${N(id)} should stay out.`);
    }
  }
  if (APART.test(t)) {
    hit = true;
    const who = whoApart(request, src, ids).filter((id) => !out.has(id));
    for (const id of who)
      if (wantOf(now, id, mix) !== "in") {
        merge(setWant(s.snapshot, now, id, "in").filter((a) => a.sourceId === id));
        said.push(`${N(id)} should be on the recording.`);
      } // asking for someone's own track means wanting them recorded
    const all = src
        .filter((x) => wantOf(now, x.id, mix) === "in" && kindOf(x)?.key !== "music")
        .map((x) => x.id),
      { rows: r, left } = apart({ ...s, assertions: now }, who.length ? who : all);
    merge(r);
    const done = [
      ...new Set(r.filter((a) => a.expectation === "present" && a.track !== mix).map((a) => a.sourceId)),
    ];
    if (done.length)
      said.push(
        `${listed(done.map(N))} ${done.length > 1 ? "get a track each" : "gets its own track"}, next to the full mix.`,
      );
    if (left.length)
      said.push(`There’s no free track for ${listed(left.map(N))}. Turn on more recording tracks in OBS.`);
  } else if (MIXED.test(t)) {
    hit = true;
    const r = solos(now, mix).map((x) => ({
      ...now.find((a) => a.sourceId === x.sourceId && a.track === x.track)!,
      expectation: "absent" as const,
    }));
    merge(r);
    if (r.length) said.push("Everything goes back in one mix.");
  }
  if (!hit) return ask("I’m not sure what you want changed.");
  return rows.length
    ? { requirements: rows.map((r) => ({ ...r, confirmed: false })), reply: said.join(" ") }
    : checkConfiguration(s.snapshot, s.assertions).some((c) => c.verdict === "fail")
      ? {
          reply:
            "That’s already what you asked for, but OBS isn’t set up that way yet. Press the button on each block that needs it.",
        }
      : { reply: "That’s already what you asked for, and OBS is set up that way." };
}
