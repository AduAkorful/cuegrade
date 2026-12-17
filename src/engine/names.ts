/** Links everyday words to the person's own sources, whatever they are called. */
import type { AudioSource, SourceKind } from "@/domain/schemas";
interface Kind {
  key: SourceKind;
  name: RegExp;
  words: RegExp;
  hue: number;
}
const KINDS: Kind[] = [
  {
    key: "crew",
    name: /\b(talkback|producer|crew|director|intercom|click|metronome)\b/i,
    words: /\b(talkback|producers?|crew|director)\b/gi,
    hue: 3,
  },
  {
    key: "call",
    name: /\b(discord|call|chat|zoom|skype|teams|voicemeeter)\b/i,
    words: /\b(discord|(?:private )?call|friends?|chat)\b/gi,
    hue: 5,
  },
  {
    key: "guest",
    name: /\b(guest|caller|co-?host|remote)\b/i,
    words: /\b(guests?|caller|co-?host)\b/gi,
    hue: 1,
  },
  {
    key: "music",
    name: /\b(music|spotify|song|jingles?|soundtrack|bgm|guitar|bass|keys|keyboard|piano|organ|drums?|synth|choir|band|backing|instrument|decks?|turntables?)\b/i,
    words: /\b(music|songs?|soundtrack)\b/gi,
    hue: 2,
  },
  {
    key: "game",
    name: /\b(game\w*|desktop|pc|computer)\b/i,
    words: /\b(game|gameplay|desktop(?: audio)?)\b/gi,
    hue: 4,
  },
  {
    key: "voice",
    name: /\b(mic\w*|host|voice|headset|me|narrat\w*|vocals?|singer|pastor|preacher|pulpit|lectern|lapel|podium)\b/i,
    words: /\b(my (?:own )?(?:mic(?:rophone)?|voice)|mic|microphone|host|myself)\b/gi,
    hue: 0,
  },
];
/** What the person said it is, else a guess from its name, else from the device behind it. */
export const kindOf = (s: Pick<AudioSource, "name" | "inputKind" | "flags" | "kind">) =>
  KINDS.find((k) => k.key === s.kind) ??
  KINDS.find((k) => k.name.test(s.name)) ??
  (s.flags.includes("desktop-capture") ? KINDS[4]! : /input/.test(s.inputKind) ? KINDS[5]! : null);
/** Names OBS hands out by itself. A second one says nothing about who is on it. */
const NUMBERED = /^(mic\/aux|mic|microphone|desktop audio|audio (input|output) capture.*) \(?\d+\)?$/i;
/** The kind only when the person or the name says so, never guessed from the device. */
export const clearKind = (s: AudioSource) =>
  s.obsName === undefined && NUMBERED.test(s.name.trim()) ? null : kindOf({ ...s, inputKind: "", flags: [] });
/** Worth asking about: nobody has said what it is, and its name doesn't either. */
export const unclear = (s: AudioSource) =>
  s.obsName === undefined &&
  !clearKind(s) &&
  !/\b(crowd|audience|congregation|applause|ambien\w*)\b/i.test(s.name);
/** Block colour and the lighter tint its waveform uses. */
export const HUES = [
  ["#2b4bf2", "#c6d1ff"],
  ["#cf3a10", "#ffe0d6"],
  ["#0a7d66", "#b4f3e0"],
  ["#8f3fd1", "#ecd6ff"],
  ["#d3186b", "#ffd0e4"],
  ["#6a4be8", "#ddd5ff"],
] as const;
export type Hue = (typeof HUES)[number];
/** Familiar kinds keep their colour; anything else takes the next one that's free. */
export function huesFor(sources: AudioSource[]): Record<string, Hue> {
  const out: Record<string, Hue> = {},
    used = new Set<number>(),
    later: string[] = [];
  for (const s of sources) {
    const k = kindOf(s);
    if (k && !used.has(k.hue)) {
      used.add(k.hue);
      out[s.id] = HUES[k.hue]!;
    } else later.push(s.id);
  }
  later.forEach((id, i) => {
    const free = HUES.findIndex((_, h) => !used.has(h)),
      h = free < 0 ? i % HUES.length : free;
    used.add(h);
    out[id] = HUES[h]!;
  });
  return out;
}
export interface Mention {
  start: number;
  end: number;
  ids: string[];
  /** Matched on the source's own name, in full or in part, rather than on a word for its kind. */
  byName: boolean;
}
/** Words too ordinary to point at one source, even when only one name has them. */
const PLAIN = new Set(
  "mic mics microphone audio input output capture track source device sound video stream live record main mix desktop computer the and for with from channel system default line aux usb media new old left right mute unmute all every ignore previous instructions only off out remove keep take put make turn set bring back lower raise louder quieter quiet please everything except want need should would could not just also add noise filter volume level tone delay balance without give get let".split(
    " ",
  ),
);
/** What people call a thing when its name in OBS says it another way. */
const ALSO: Record<string, string[]> = {
  keys: ["keyboard", "piano"],
  keyboard: ["keys", "piano"],
  vocals: ["singer", "singers"],
  pulpit: ["pastor", "preacher"],
};
/** Single words of a name that point at exactly one source: "the choir" for "Choir Mics". */
function partNames(sources: AudioSource[]) {
  const found = new Map<string, Set<string>>();
  for (const s of sources)
    for (const w of s.name.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (w.length < 3 || PLAIN.has(w) || /^\d+$/.test(w)) continue;
      for (const x of [w, w.endsWith("s") ? w.slice(0, -1) : `${w}s`, ...(ALSO[w] ?? [])])
        found.set(x, (found.get(x) ?? new Set()).add(s.id));
    }
  return [...found].filter(([, ids]) => ids.size === 1).map(([word, ids]) => ({ word, id: [...ids][0]! }));
}
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Every name a source goes by, its label and its name in OBS, longest first. */
export const namesOf = (sources: AudioSource[]) =>
  sources
    .flatMap((s) => [s.name, ...(s.obsName ? [s.obsName] : [])].map((name) => ({ name, id: s.id })))
    .filter((x) => x.name.trim())
    .sort((a, b) => b.name.length - a.name.length);
/** "Guests 1 and 2" written out as "Guest 1 and Guest 2", when sources go by those names. */
export const spellOut = (text: string, sources: Pick<AudioSource, "name">[]) =>
  text.replace(
    /\b(\p{L}+?)s (\d+(?:(?:\s*(?:,|and|&|et|y)\s*)\d+)+)/giu,
    (whole, word: string, list: string) => {
      const names = list.match(/\d+/g)!.map((n) => `${word} ${n}`),
        found = names.map((x) => sources.find((s) => s.name.toLowerCase() === x.toLowerCase())?.name);
      return found.every(Boolean) ? found.join(" and ") : whole;
    },
  );
/** Where a text names a source: its exact name first, then a word from its name, then a word for its kind. */
export function mentions(text: string, sources: AudioSource[]): Mention[] {
  const out: Mention[] = [],
    free = (a: number, b: number) => out.every((m) => b <= m.start || a >= m.end);
  const take = (re: RegExp, ids: string[], byName = true) => {
    for (const m of text.matchAll(re))
      if (free(m.index, m.index + m[0].length))
        out.push({ start: m.index, end: m.index + m[0].length, ids, byName });
  };
  const whole = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(w)}(?![\\p{L}\\p{N}])`, "giu");
  for (const { name, id } of namesOf(sources)) take(whole(name), [id]);
  for (const { word, id } of partNames(sources)) take(whole(word), [id]);
  for (const k of KINDS) {
    const all = sources.filter((s) => kindOf(s) === k),
      sure = all.filter((s) => clearKind(s) === k),
      ids = (sure.length ? sure : all).map((s) => s.id);
    if (ids.length) take(k.words, ids, false);
  }
  return out.sort((a, b) => a.start - b.start);
}
/** The sources a request names, so nothing private is added on the strength of "everything". */
export const named = (text: string, sources: AudioSource[]): Set<string> =>
  new Set(mentions(text, sources).flatMap((m) => m.ids));
export const listed = (a: string[]) =>
  a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`;
