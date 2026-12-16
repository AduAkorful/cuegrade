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
    name: /\b(talkback|producer|crew|director|intercom)\b/i,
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
    name: /\b(music|spotify|song|jingles?|soundtrack|bgm)\b/i,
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
    name: /\b(mic\w*|host|voice|headset|me|narrat\w*)\b/i,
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
export const unclear = (s: AudioSource) => s.obsName === undefined && !clearKind(s);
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
}
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Every name a source goes by, its label and its name in OBS, longest first. */
export const namesOf = (sources: AudioSource[]) =>
  sources
    .flatMap((s) => [s.name, ...(s.obsName ? [s.obsName] : [])].map((name) => ({ name, id: s.id })))
    .filter((x) => x.name.trim())
    .sort((a, b) => b.name.length - a.name.length);
/** Where a text names a source: its exact name first, then an everyday word for its kind. */
export function mentions(text: string, sources: AudioSource[]): Mention[] {
  const out: Mention[] = [],
    free = (a: number, b: number) => out.every((m) => b <= m.start || a >= m.end);
  const take = (re: RegExp, ids: string[]) => {
    for (const m of text.matchAll(re))
      if (free(m.index, m.index + m[0].length)) out.push({ start: m.index, end: m.index + m[0].length, ids });
  };
  for (const { name, id } of namesOf(sources))
    take(new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, "giu"), [id]);
  for (const k of KINDS) {
    const all = sources.filter((s) => kindOf(s) === k),
      sure = all.filter((s) => clearKind(s) === k),
      ids = (sure.length ? sure : all).map((s) => s.id);
    if (ids.length) take(k.words, ids);
  }
  return out.sort((a, b) => a.start - b.start);
}
/** The sources a request names, so nothing private is added on the strength of "everything". */
export const named = (text: string, sources: AudioSource[]): Set<string> =>
  new Set(mentions(text, sources).flatMap((m) => m.ids));
export const listed = (a: string[]) =>
  a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`;
