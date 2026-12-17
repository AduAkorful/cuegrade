/**
 * OBS's own audio filters and source settings, described once: what each is for, the numbers behind "light" to "strong",
 * and the exact operations that turn a choice on screen into a change in OBS.
 */
import {
  VOLUME_MAX_DB,
  type AudioSource,
  type FilterKind,
  type FilterState,
  type PatchOperation,
  type SourceFilter,
} from "@/domain/schemas";

export const EFFECTS = [
  "noise",
  "gate",
  "expander",
  "compressor",
  "duck",
  "limiter",
  "boost",
  "lift",
  "flip",
] as const;
export type EffectId = (typeof EFFECTS)[number];
export const STRENGTHS = ["off", "light", "medium", "strong"] as const;
export type Strength = (typeof STRENGTHS)[number];
export const SETTINGS = ["volume", "mute", "headphones", "balance", "delay"] as const;
export type SettingId = (typeof SETTINGS)[number];

type Values = FilterState["settings"];
interface Spec {
  /** What the person reads. */
  title: string;
  about: string;
  /** OBS's own name for the filter. */
  obs: string;
  kind: FilterKind;
  /** The name Cuegrade gives a filter it adds. Only these are ever removed; anything else is switched off. */
  name: string;
  levels: Record<Exclude<Strength, "off">, Values>;
}
const gate = (open: number, close: number): Values => ({
  open_threshold: open,
  close_threshold: close,
  attack_time: 25,
  hold_time: 200,
  release_time: 150,
});
const expand = (ratio: number, threshold: number): Values => ({
  presets: "expander",
  detector: "RMS",
  ratio,
  threshold,
  attack_time: 10,
  release_time: 50,
  output_gain: 0,
});
const compress = (ratio: number, threshold: number, gain: number): Values => ({
  ratio,
  threshold,
  output_gain: gain,
  attack_time: 6,
  release_time: 60,
  sidechain_source: "none",
});
const duck = (ratio: number, threshold: number): Values => ({
  ratio,
  threshold,
  output_gain: 0,
  attack_time: 100,
  release_time: 600,
});
const lift = (ratio: number): Values => ({
  detector: "RMS",
  ratio,
  threshold: -20,
  attack_time: 10,
  release_time: 50,
  output_gain: 0,
  knee_width: 10,
});
export const CATALOG: Record<EffectId, Spec> = {
  noise: {
    title: "Noise removal",
    about: "Takes steady background noise such as hiss, hum and fans out of this source.",
    obs: "Noise Suppression",
    kind: "noise_suppress_filter_v2",
    name: "Cuegrade noise removal",
    levels: {
      light: { method: "speex", suppress_level: -15 },
      medium: { method: "speex", suppress_level: -30 },
      strong: { method: "rnnoise" },
    },
  },
  gate: {
    title: "Noise gate",
    about: "Silences this source between words. Too strong clips the starts of quiet words.",
    obs: "Noise Gate",
    kind: "noise_gate_filter",
    name: "Cuegrade gate",
    levels: { light: gate(-45, -52), medium: gate(-36, -42), strong: gate(-28, -34) },
  },
  expander: {
    title: "Expander",
    about: "Turns the gaps between words down, more gently than a gate.",
    obs: "Expander",
    kind: "expander_filter",
    name: "Cuegrade expander",
    levels: { light: expand(2, -45), medium: expand(3, -40), strong: expand(5, -35) },
  },
  compressor: {
    title: "Even out the loudness",
    about: "Brings shouts and whispers closer together.",
    obs: "Compressor",
    kind: "compressor_filter",
    name: "Cuegrade compressor",
    levels: { light: compress(2, -16, 0), medium: compress(4, -20, 3), strong: compress(8, -24, 6) },
  },
  duck: {
    title: "Ducking",
    about: "Lowers this source by itself while someone is talking.",
    obs: "Compressor with sidechain ducking",
    kind: "compressor_filter",
    name: "Cuegrade ducking",
    levels: { light: duck(3, -24), medium: duck(8, -30), strong: duck(20, -36) },
  },
  limiter: {
    title: "Stop it clipping",
    about: "Holds the loudest moments under a ceiling so they don’t distort.",
    obs: "Limiter",
    kind: "limiter_filter",
    name: "Cuegrade limiter",
    levels: {
      light: { threshold: -3, release_time: 60 },
      medium: { threshold: -6, release_time: 60 },
      strong: { threshold: -12, release_time: 60 },
    },
  },
  boost: {
    title: "Extra volume",
    about: "Makes this source louder than its fader can.",
    obs: "Gain",
    kind: "gain_filter",
    name: "Cuegrade boost",
    levels: { light: { db: 4 }, medium: { db: 8 }, strong: { db: 12 } },
  },
  lift: {
    title: "Bring up quiet parts",
    about: "Raises soft moments without raising the loud ones.",
    obs: "Upward Compressor",
    kind: "upward_compressor_filter",
    name: "Cuegrade lift",
    levels: { light: lift(0.7), medium: lift(0.5), strong: lift(0.35) },
  },
  flip: {
    title: "Flip polarity",
    about: "Fixes a thin or hollow sound when two microphones cancel each other out.",
    obs: "Invert Polarity",
    kind: "invert_polarity_filter",
    name: "Cuegrade polarity",
    levels: { light: {}, medium: {}, strong: {} },
  },
};

const sidechain = (f: SourceFilter) => String(f.settings.sidechain_source ?? "none") !== "none";
/** The filter on this source that does the job already: Cuegrade's own first, otherwise the person's. */
export function filterFor(s: AudioSource, id: EffectId): SourceFilter | null {
  const same = (s.effects ?? []).filter((f) =>
    id === "noise"
      ? f.kind.startsWith("noise_suppress")
      : f.kind === CATALOG[id].kind && (f.kind !== "compressor_filter" || sidechain(f) === (id === "duck")),
  );
  return same.find((f) => f.name === CATALOG[id].name) ?? same[0] ?? null;
}
/** How strong it is now. "custom" means the person's own numbers, which no button may silently replace. */
export function strengthOf(s: AudioSource, id: EffectId): Strength | "custom" {
  const f = filterFor(s, id);
  if (!f?.on) return "off";
  return (
    (["light", "medium", "strong"] as const).find((k) =>
      Object.entries(CATALOG[id].levels[k]).every(([key, v]) => f.settings[key] === v),
    ) ?? "custom"
  );
}

export interface EffectChoice {
  effect: EffectId;
  strength: Strength;
  /** For ducking: the source whose voice lowers this one. */
  against?: string;
}
export interface SettingChoice {
  setting: SettingId;
  value: number;
}
/** The filter change one choice means, or null when OBS already is that way. */
export function effectOp(s: AudioSource, c: EffectChoice, sources: AudioSource[]): PatchOperation | null {
  const spec = CATALOG[c.effect],
    have = filterFor(s, c.effect),
    before = have ? { on: have.on, settings: have.settings } : null;
  let after: FilterState | null;
  if (c.strength === "off") {
    if (!have) return null;
    after = have.name === spec.name ? null : { on: false, settings: have.settings };
  } else {
    const values = { ...spec.levels[c.strength] };
    if (c.effect === "duck") {
      const voice = sources.find((x) => x.id === c.against);
      if (!voice || voice.id === s.id) return null;
      values.sidechain_source = voice.obsName ?? voice.name;
    }
    after = { on: true, settings: { ...have?.settings, ...values } };
  }
  if (same(before, after)) return null;
  return {
    field: "filter",
    sourceId: s.id,
    name: have?.name ?? spec.name,
    kind: have?.kind ?? spec.kind,
    before,
    after,
    reason: `${c.strength === "off" ? "turn off" : "set"} ${spec.title.toLowerCase()} on ${s.name}`,
  };
}
const same = (a: FilterState | null, b: FilterState | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.on === b.on &&
    Object.keys({ ...a.settings, ...b.settings }).every((k) => a.settings[k] === b.settings[k]));

const MONITORS = ["off", "both", "only"] as const;
/** Where a setting stands now, in the numbers the controls use. Null = OBS didn't say. */
export function settingOf(s: AudioSource, id: SettingId): number | null {
  if (id === "volume") return s.volumeDb === null ? null : Math.round(s.volumeDb);
  if (id === "mute") return s.muted === null ? null : s.muted ? 1 : 0;
  if (id === "headphones") return s.monitor === "unknown" ? null : MONITORS.indexOf(s.monitor);
  if (id === "balance") return s.balance == null ? null : Math.round((s.balance - 0.5) * 200);
  return s.sync ?? null;
}
const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));
export function settingOp(s: AudioSource, c: SettingChoice): PatchOperation | null {
  const now = settingOf(s, c.setting);
  if (now === null) return null;
  const at = { sourceId: s.id },
    name = s.name;
  if (c.setting === "volume") {
    const value = clamp(c.value, -60, VOLUME_MAX_DB);
    return value === now || s.volumeDb === null
      ? null
      : { ...at, field: "volume", before: s.volumeDb, after: value, reason: `set ${name}'s volume` };
  }
  if (c.setting === "mute") {
    const after = c.value >= 1;
    return after === s.muted
      ? null
      : { ...at, field: "muted", before: s.muted!, after, reason: `${after ? "mute" : "unmute"} ${name}` };
  }
  if (c.setting === "headphones") {
    const after = MONITORS[clamp(c.value, 0, 2)]!;
    return after === s.monitor
      ? null
      : { ...at, field: "monitor", before: s.monitor, after, reason: `change ${name} in your headphones` };
  }
  if (c.setting === "balance") {
    const value = clamp(c.value, -100, 100);
    return value === now
      ? null
      : {
          ...at,
          field: "balance",
          before: s.balance!,
          after: (value + 100) / 200,
          reason: `move ${name} left or right`,
        };
  }
  const value = clamp(c.value, -950, 20_000);
  return value === now ? null : { ...at, field: "sync", before: now, after: value, reason: `delay ${name}` };
}
/** The order filters should sit in when several are added at once: clean first, limit last. */
export const ORDER: FilterKind[] = [
  "noise_suppress_filter",
  "noise_suppress_filter_v2",
  "noise_gate_filter",
  "expander_filter",
  "gain_filter",
  "upward_compressor_filter",
  "compressor_filter",
  "invert_polarity_filter",
  "limiter_filter",
];
