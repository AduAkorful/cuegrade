/** Turns settings, wishes and recordings into what the picture shows. Pure, so every claim on screen can be tested. */
import type {
  Assertion,
  AudioSource,
  CheckResult,
  FilterKind,
  Mode,
  PatchOperation,
  Receipt,
  Snapshot,
  Tone,
  TrackNo,
} from "@/domain/schemas";
import {
  CATALOG,
  EFFECTS,
  ORDER,
  effectOp,
  settingOp,
  type EffectChoice,
  type SettingChoice,
} from "@/engine/effects";
import { contractHash, digest } from "@/domain/hash";
import { huesFor, listed, type Hue } from "@/engine/names";
import { planPatch, type MonitorChoice, type Unresolved } from "@/engine/planner";
import { checkConfiguration, evaluateRoute, recordedTracks } from "@/engine/routes";
import { quietVoice, type LevelAdvice } from "@/engine/sound";
import { mixTrack, solos, wantOf, type Want } from "@/engine/wishes";
import type { Sample } from "./sample";

export interface Input {
  mode: Mode | null;
  connected: boolean;
  stale: boolean;
  snapshot: Snapshot | null;
  assertions: Assertion[];
  order: string[];
  showAll: boolean;
  receipts: Record<string, Receipt>;
  latestId: string | null;
  beforeId: string | null;
  voided: string | null;
  ab: "before" | "after";
}
export interface Fix {
  operations: PatchOperation[];
  choice: boolean;
  manual: Unresolved[];
}
export type Look = "lit" | "dark" | "set";
export type State = "off" | "pending" | "failed" | "unsure" | "met" | "free" | "past";
export interface Block {
  id: string;
  name: string;
  source: AudioSource;
  hue: Hue;
  want: Want;
  state: State;
  status: string;
  why: string | null;
  fix: Fix | null;
  looks: Partial<Record<TrackNo, Look>>;
  heard: Partial<Record<TrackNo, boolean>>;
  onMix: boolean;
  sound: "level" | "tone" | "filter" | null;
}
export interface View {
  mix: TrackNo;
  rows: TrackNo[];
  solo: { track: TrackNo; sourceId: string }[];
  blocks: Block[];
  hidden: number;
  latest: Receipt | null;
  before: Receipt | null;
  shown: Receipt | null;
  current: boolean;
  confirmed: boolean;
  /** The person has said something about this setup, rather than only looking at it. */ asked: boolean;
  proven: boolean;
  config: CheckResult[];
  off: Block[];
  pending: Block[];
  failed: Block[];
  unsure: Block[];
  quiet: LevelAdvice | null;
  soundChanged: boolean;
  canCheck: boolean;
}

export const toneKey = (t: Tone | null | undefined) => (t?.on ? `${t.low}/${t.mid}/${t.high}` : "none");
const filterKey = (s: AudioSource) =>
  digest(
    (s.effects ?? [])
      .filter((f) => f.on)
      .map((f) => ({ kind: f.kind, settings: f.settings }))
      .sort((x, y) => x.kind.localeCompare(y.kind)),
  );
const soundDiff = (a: AudioSource | undefined, b: AudioSource): "level" | "tone" | "filter" | null =>
  !a
    ? null
    : filterKey(a) !== filterKey(b) ||
        (a.balance ?? 0.5) !== (b.balance ?? 0.5) ||
        (a.sync ?? 0) !== (b.sync ?? 0)
      ? "filter"
      : toneKey(a.tone) !== toneKey(b.tone)
        ? "tone"
        : a.volumeDb !== null && b.volumeDb !== null && Math.abs(a.volumeDb - b.volumeDb) >= 0.1
          ? "level"
          : null;
export interface SoundChange {
  id: string;
  volumeDb?: number;
  tone?: Tone;
  effects?: EffectChoice[];
  settings?: SettingChoice[];
}
/** Sources one button can put right: there's something to write and nothing to ask first. */
export const fixable = (v: View) => v.off.filter((b) => b.fix?.choice || b.fix?.operations.length);
/** The one list of OBS changes a set of sliders means: what's shown before pressing is what gets written. */
export function soundOps(sources: AudioSource[], changes: SoundChange[]): PatchOperation[] {
  const ops = changes.flatMap(({ id, volumeDb, tone, effects = [], settings = [] }) => {
    const x = sources.find((y) => y.id === id);
    if (!x) return [];
    const out: PatchOperation[] = [];
    if (volumeDb !== undefined && x.volumeDb !== null && Math.abs(volumeDb - x.volumeDb) >= 0.1)
      out.push({
        field: "volume",
        sourceId: id,
        before: x.volumeDb,
        after: volumeDb,
        reason: `change ${x.name}'s level`,
      });
    if (tone && toneKey(tone) !== toneKey(x.tone))
      out.push({
        field: "tone",
        sourceId: id,
        before: x.tone ?? null,
        after: tone,
        reason: `change how ${x.name} sounds`,
      });
    return [
      ...out,
      ...effects.flatMap((c) => effectOp(x, c, sources) ?? []),
      ...settings.flatMap((c) => settingOp(x, c) ?? []),
    ];
  });
  // Filters are added one after another, so their order here is their order in OBS.
  const rank = (o: PatchOperation) => (o.field === "filter" ? ORDER.indexOf(o.kind) : -1);
  return ops.sort((a, b) => rank(a) - rank(b));
}
export const fixFor = (snap: Snapshot, assertions: Assertion[], id: string, choice?: MonitorChoice): Fix => {
  const p = planPatch(
    snap,
    assertions.filter((a) => a.sourceId === id),
    choice ? { [id]: choice } : {},
  );
  return { operations: p.operations, choice: p.choices.length > 0, manual: p.unresolved };
};
/** Sources worth a block: the ones with a wish, and everything live in the current scene. */
export const visible = (s: Pick<Input, "snapshot" | "assertions" | "order" | "showAll">) => {
  const all = s.snapshot?.sources ?? [];
  return s.order.length
    ? s.order.flatMap((id) => all.find((x) => x.id === id) ?? [])
    : all.filter((x) => s.showAll || x.active !== "no" || s.assertions.some((a) => a.sourceId === x.id));
};

export function buildView(s: Input): View | null {
  const snap = s.snapshot;
  if (!snap) return null;
  const a = s.assertions,
    mix = mixTrack(snap, a),
    solo = solos(a, mix),
    src = visible(s),
    hue = huesFor(src),
    config = checkConfiguration(snap, a);
  const latest = (s.latestId && s.receipts[s.latestId]) || null,
    before = (s.beforeId && s.receipts[s.beforeId]) || null,
    past = s.ab === "before" && !!before,
    shown = past ? before : latest;
  const confirmed = a.length > 0 && a.every((x) => x.confirmed);
  const current =
    !!latest &&
    !s.stale &&
    s.voided !== latest.id &&
    latest.configHash === snap.configHash &&
    latest.contractHash === contractHash(a) &&
    confirmed;
  const proven =
    current && latest!.checks.every((c) => c.verdict === "pass" || c.verdict === "not-applicable");
  const rows = [
    mix,
    ...recordedTracks(snap).filter((t) => t !== mix && (!solo.length || solo.some((x) => x.track === t))),
  ];
  const signal = (r: Receipt | null, id: string, t: TrackNo) =>
    r?.measurements.find((m) => m.sourceId === id && m.track === t)?.signal;
  const blocks = src.map((x): Block => {
    const mine = a.filter((y) => y.sourceId === x.id),
      bad = config.filter((c) => c.verdict === "fail" && mine.some((y) => y.id === c.assertionId)),
      want = wantOf(a, x.id, mix);
    const heard: Block["heard"] = {},
      looks: Block["looks"] = {};
    for (const t of rows) {
      const g = signal(shown, x.id, t);
      if (g === "present") heard[t] = true;
      else if (g === "absent" || g === "track-missing") heard[t] = false;
    }
    const sound = past
      ? null
      : soundDiff(
          latest?.snapshot.sources.find((y) => y.id === x.id),
          x,
        );
    const measured = (t: TrackNo) => signal(latest, x.id, t),
      route = (t: TrackNo) => evaluateRoute(snap, x.id, t).status;
    const moved =
      mine.some((y) => {
        const m = measured(y.track),
          r = route(y.track);
        return !m || m === "unknown"
          ? !current
          : (r === "yes" && m !== "present") || (r === "no" && m === "present");
      }) || !!sound;
    const checks = current ? latest!.checks.filter((c) => mine.some((y) => y.id === c.assertionId)) : [],
      fails = checks.filter((c) => c.verdict === "fail"),
      unknown = checks.filter((c) => c.verdict === "unknown");
    const state: State = past
      ? "past"
      : !mine.length
        ? "free"
        : bad.length
          ? "off"
          : fails.length
            ? "failed"
            : unknown.length
              ? "unsure"
              : moved && !current
                ? "pending"
                : "met";
    for (const t of rows) {
      const r = route(t),
        changed = state === "pending" || state === "off" || !latest;
      looks[t] =
        past || !changed
          ? heard[t]
            ? "lit"
            : "dark"
          : r === "no"
            ? heard[t] && state === "off" && latest?.configHash === snap.configHash
              ? "lit"
              : "dark"
            : heard[t]
              ? "lit"
              : r === "yes"
                ? "set"
                : "dark";
    }
    const onMix = heard[mix] ?? false,
      gain =
        sound === "level" &&
        x.volumeDb! > (latest!.snapshot.sources.find((y) => y.id === x.id)!.volumeDb ?? 0);
    const status = past
      ? onMix
        ? "On the recording"
        : "Not on the recording"
      : state === "off"
        ? want === "out"
          ? onMix
            ? "On the recording"
            : "Set to record"
          : bad.some((c) => c.assertionId === `${x.id}:t${mix}`)
            ? latest && !onMix
              ? "Not on the recording"
              : "Won’t be recorded"
            : "Not set up the way you want"
        : state === "failed"
          ? want === "out"
            ? "Still got in"
            : "Silent on the recording"
          : state === "unsure"
            ? "Couldn’t tell"
            : state === "pending"
              ? sound === "tone" || sound === "filter"
                ? "New sound, not checked yet"
                : sound === "level"
                  ? `${gain ? "Louder" : "Quieter"}, not checked yet`
                  : want === "out"
                    ? "Set to stay out"
                    : "Set to record"
              : proven
                ? want === "out"
                  ? "✓ Silent"
                  : "✓ Heard"
                : latest && heard[mix] !== undefined
                  ? onMix
                    ? "On the recording"
                    : "Not on the recording"
                  : route(mix) === "yes"
                    ? "Set to record"
                    : "Not set to record";
    const fix = state === "off" ? fixFor(snap, a, x.id) : null,
      why =
        state === "off"
          ? ((latest && latest.configHash === snap.configHash ? latest.checks : config).find((c) =>
              bad.some((b) => b.assertionId === c.assertionId),
            )?.explanation ?? null)
          : state === "failed"
            ? fails[0]!.explanation
            : state === "unsure"
              ? unknown[0]!.explanation
              : null;
    return {
      id: x.id,
      name: x.name,
      source: x,
      hue: hue[x.id]!,
      want,
      state,
      status,
      why,
      fix,
      looks,
      heard,
      onMix,
      sound,
    };
  });
  const is = (st: State) => blocks.filter((b) => b.state === st),
    soundChanged =
      !!latest &&
      !!before &&
      latest.snapshot.sources.some((x) =>
        soundDiff(
          before.snapshot.sources.find((y) => y.id === x.id),
          x,
        ),
      );
  return {
    mix,
    rows,
    solo,
    blocks,
    hidden: s.order.length ? 0 : snap.sources.length - src.length,
    latest,
    before,
    shown,
    current,
    confirmed,
    asked: a.some((x) => x.confirmed || x.origin !== "template"),
    proven,
    config,
    off: is("off"),
    pending: is("pending"),
    failed: is("failed"),
    unsure: is("unsure"),
    quiet: proven && !past ? quietVoice(latest, src, mix) : null,
    soundChanged,
    canCheck: a.length > 0 && !is("off").length,
  };
}

/** The one line that says where things stand. Only a recording can make it say something is there. */
export function headline(
  v: View,
  s: Pick<Input, "mode" | "stale" | "ab" | "snapshot">,
  sample: Sample | null,
): string {
  if (s.mode === "live-obs" && s.stale) return "OBS isn’t connected.";
  if (!v.blocks.length) return "No audio sources in this scene.";
  if (s.ab === "before" && v.before) return "This is how it was.";
  const missing = v.off.filter((b) => b.want === "in"),
    leak = v.off.filter((b) => b.want === "out");
  if (missing.length)
    return missing.length === 1 && missing[0]!.status === "Not set up the way you want"
      ? `${missing[0]!.name} needs a change.`
      : sample && v.latest
        ? sample.copy.missing
        : missing.length === 1
          ? `${missing[0]!.name} won’t be recorded.`
          : "Not everyone is being recorded.";
  if (leak.length)
    return sample && v.latest
      ? sample.copy.leak
      : leak.length === 1
        ? `${leak[0]!.name} is in the mix.`
        : leak.length > 3
          ? `${leak.length} sources you want out are in the mix.`
          : `${listed(leak.map((b) => b.name))} are in the mix.`;
  if (v.failed.length)
    return v.failed[0]!.want === "out"
      ? `${v.failed[0]!.name} still got in.`
      : `${v.failed[0]!.name} was silent.`;
  if (v.unsure.length) return `Couldn’t tell about ${v.unsure[0]!.name}.`;
  if (!v.proven)
    return v.latest && v.pending.length
      ? "Set. Now hear it for real."
      : !v.asked && !v.latest
        ? s.snapshot?.recording.selectedTracks
          ? "This is what OBS records now."
          : "This is how OBS is set up."
        : "Ready. Now hear it for real.";
  if (v.quiet) return `All there. But ${v.blocks.find((b) => b.id === v.quiet!.sourceId)!.name} is quiet.`;
  return v.soundChanged ? "Better? You decide." : "That’s everyone you asked for.";
}

const num = (n: number) => `${n < 0 ? "−" : ""}${Math.abs(Math.round(n * 10) / 10)}`;
export const signed = (n: number) => `${n > 0 ? "+" : ""}${num(n)} dB`;
export const dB = (n: number | null) => (n === null ? "silent" : `${num(n)} dB`);
const MONITOR = {
  off: "Monitor Off",
  only: "Monitor Only",
  both: "Monitor and Output",
  unknown: "unknown",
} as const;
/** What an operation will sound like, short enough to be read across the room on the block it changes. */
export function effectOf(op: PatchOperation, sources: AudioSource[]): string {
  if (op.field === "muted") return op.after ? "Goes silent" : "Sound comes back on";
  if (op.field === "volume") {
    const d = Math.round(op.after - op.before);
    return d ? `${Math.abs(d)} dB ${d < 0 ? "quieter" : "louder"}` : "Volume nudged";
  }
  if (op.field === "monitor")
    return op.after === "both"
      ? "In your headphones and the recording"
      : op.after === "only"
        ? "Only in your headphones"
        : "Out of your headphones";
  if (op.field === "balance") {
    const at = Math.round((op.after - 0.5) * 200);
    return at ? `${Math.abs(at)}% to the ${at < 0 ? "left" : "right"}` : "Back to the centre";
  }
  if (op.field === "sync")
    return op.after ? `${num(Math.abs(op.after))} ms ${op.after < 0 ? "earlier" : "later"}` : "No delay";
  if (op.field === "filter") {
    const under = op.after?.settings.sidechain_source ?? op.before?.settings.sidechain_source,
      ducks = op.kind === "compressor_filter" && typeof under === "string" && under !== "none",
      on = !!op.after?.on;
    if (ducks) {
      const who = sources.find((x) => (x.obsName ?? x.name) === under)?.name ?? under;
      return `${on ? "Drops" : "Stops dropping"} when ${who} talks`;
    }
    const [yes, no] = SOUNDS[op.kind] ?? ["Filter on", "Filter off"];
    return on ? yes : no;
  }
  if (op.field === "tone") return op.after ? toneOf(op.after) : "Back to the original tone";
  return "Tracks changed";
}
/** Says the two ends first: they are what people hear as warm, boomy, bright or harsh. */
const toneOf = ({ low, mid, high }: { low: number; mid: number; high: number }) => {
  const said = [
    low && `${low > 0 ? "fuller" : "less"} bass`,
    high && `${high > 0 ? "brighter" : "softer"} highs`,
    mid && `${mid > 0 ? "clearer" : "less"} middle`,
  ].filter((x): x is string => !!x);
  if (!said.length) return "Tone left as it is";
  const text = said.length > 2 ? `${said[0]}, ${said[1]}, ${said[2]}` : said.join(", ");
  return text[0]!.toUpperCase() + text.slice(1);
};
const SOUNDS: Partial<Record<FilterKind, [on: string, off: string]>> = {
  noise_suppress_filter: ["Background noise removed", "Background noise left in"],
  noise_suppress_filter_v2: ["Background noise removed", "Background noise left in"],
  noise_gate_filter: ["Silent between words", "No longer cut between words"],
  expander_filter: ["Quieter between words", "Gaps left as they are"],
  compressor_filter: ["Loud and quiet evened out", "Loud and quiet left as they are"],
  limiter_filter: ["Peaks held back", "Peaks left as they are"],
  gain_filter: ["Extra volume", "No extra volume"],
  upward_compressor_filter: ["Quiet parts brought up", "Quiet parts left as they are"],
  invert_polarity_filter: ["Polarity flipped", "Polarity back to normal"],
};
/** What an operation does in OBS, in OBS's own words, so the button next to it can be trusted. */
export function describe(op: PatchOperation, name: string): string {
  if (op.field === "muted") return op.after ? `Mutes ${name}` : `Unmutes ${name}`;
  if (op.field === "monitor") return `Switches ${name} from ${MONITOR[op.before]} to ${MONITOR[op.after]}`;
  if (op.field === "volume") return `Moves ${name}’s volume from ${num(op.before)} to ${num(op.after)} dB`;
  if (op.field === "filter") return describeFilter(op, name);
  if (op.field === "balance") {
    const at = Math.round((op.after - 0.5) * 200);
    return at
      ? `Moves ${name} ${Math.abs(at)}% to the ${at < 0 ? "left" : "right"}`
      : `Centres ${name} between left and right`;
  }
  if (op.field === "sync")
    return `Changes the sync offset on ${name} from ${num(op.before)} to ${num(op.after)} ms`;
  if (op.field === "tone")
    return op.after
      ? `${op.before ? "Changes the" : "Adds an"} equalizer on ${name}: low ${signed(op.after.low)}, mid ${signed(op.after.mid)}, high ${signed(op.after.high)}`
      : `Removes Cuegrade’s equalizer from ${name}`;
  const t = ([1, 2, 3, 4, 5, 6] as const).filter((x) => op.before[x] !== op.after[x]),
    on = t.filter((x) => op.after[x]),
    off = t.filter((x) => !op.after[x]),
    tr = (x: number[]) => `track${x.length > 1 ? "s" : ""} ${listed(x.map(String))}`;
  return [
    on.length && `Ticks ${tr(on)} for ${name}`,
    off.length && `${on.length ? "unticks" : "Unticks"} ${tr(off)}${on.length ? "" : ` for ${name}`}`,
  ]
    .filter(Boolean)
    .join(", ");
}
function describeFilter(op: Extract<PatchOperation, { field: "filter" }>, name: string) {
  const id = EFFECTS.find(
      (e) =>
        CATALOG[e].kind === op.kind &&
        (op.kind !== "compressor_filter" ||
          (e === "duck") ===
            (String((op.after ?? op.before)?.settings.sidechain_source ?? "none") !== "none")),
    ),
    spec = CATALOG[id ?? "noise"],
    // Say when it's the person's own filter being touched.
    what = op.name === spec.name ? `a ${spec.obs} filter` : `your “${op.name}” filter`;
  if (!op.after) return `Removes Cuegrade’s ${spec.obs} filter from ${name}`;
  if (!op.after.on) return `Switches off ${what.replace(/^a /, "the ")} on ${name}`;
  const level = (["light", "medium", "strong"] as const).find((k) =>
      Object.entries(spec.levels[k]).every(([key, v]) => op.after!.settings[key] === v),
    ),
    under = op.after.settings.sidechain_source,
    how = [level && id !== "flip" ? level : null, under && under !== "none" ? `lowered by ${under}` : null]
      .filter(Boolean)
      .join(", ");
  return `${op.before ? "Changes" : "Adds"} ${what} on ${name}${how ? ` (${how})` : ""}`;
}
/** The same change as an instruction, for setups a person has to fix in OBS themselves. */
export const instruct = (op: PatchOperation, name: string) =>
  describe(op, name)
    .replace(/^Switches off/, "Switch off")
    .replace(/^(Unmute|Mute|Switch|Move|Change|Add|Remove|Centre|Tick|Untick)(?:e?s)?\b/, "$1")
    .replace(/, unticks (?=tracks? \d)/, ", untick ");
export const sameOps = (a: PatchOperation[], b: PatchOperation[]) =>
  digest(a.map(({ reason: _, ...x }) => x)) === digest(b.map(({ reason: _, ...x }) => x));
/** What is different in OBS since a saved check last passed. */
export function drift(then: Snapshot, now: Snapshot): string[] {
  return now.sources
    .flatMap((n) => {
      const o = then.sources.find((x) => x.id === n.id);
      if (!o) return [`${n.name} is new`];
      const d: string[] = [];
      if (o.muted !== n.muted) d.push(n.muted ? "muted" : "unmuted");
      if (o.monitor !== n.monitor) d.push(`on ${MONITOR[n.monitor]}`);
      if (digest(o.tracks) !== digest(n.tracks)) d.push("on different tracks");
      if (o.active !== n.active) d.push(n.active === "no" ? "not in this scene" : "back in the scene");
      const x = soundDiff(o, n);
      if (x)
        d.push(
          x === "level"
            ? "at a different volume"
            : x === "tone"
              ? "with a different tone"
              : "with different filters",
        );
      return d.length ? [`${n.name} is now ${listed(d)}`] : [];
    })
    .concat(
      then.sources.filter((o) => !now.sources.some((n) => n.id === o.id)).map((o) => `${o.name} is gone`),
    );
}
/** The stretch of the recording that belongs to each source, meeting halfway between cues. */
export function spans(r: Receipt): Record<string, [number, number]> {
  const w = [...r.windows].sort((a, b) => a.startSec - b.startSec);
  return Object.fromEntries(
    w.map((x, i) => [
      x.sourceId,
      [
        i ? (w[i - 1]!.endSec + x.startSec) / 2 : Math.max(0, x.startSec - 0.5),
        w[i + 1] ? (x.endSec + w[i + 1]!.startSec) / 2 : Math.min(r.durationSec, x.endSec + 0.5),
      ] as [number, number],
    ]),
  );
}
