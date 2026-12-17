import { z } from "zod/v4";
import {
  LIMITS,
  SourceKind,
  TRACKS,
  TrackNo,
  type Assertion,
  type CheckResult,
  type Receipt,
  type Snapshot,
} from "@/domain/schemas";
import { EFFECTS, STRENGTHS, settingOf, strengthOf } from "@/engine/effects";
import { clearKind, mentions } from "@/engine/names";
import { recordedTracks } from "@/engine/routes";
import { mixTrack, observed } from "@/engine/wishes";

/** The complete list of facts the model may see. Anything not named here is stripped by the server. */
const Id = z.string().regex(/^[\w-]{1,64}$/);
export const GenContext = z.object({
  mode: z.enum(["live-obs", "imported", "fixture"]),
  sources: z
    .array(
      z.object({
        id: Id,
        label: z.string().max(LIMITS.labelChars),
        kind: SourceKind.nullable(),
        active: z.enum(["yes", "no", "unknown"]),
        muted: z.boolean().nullable(),
        monitoring: z.enum(["off", "only", "both", "unknown"]),
        assignedTracks: z.array(TrackNo),
        desktopCapture: z.boolean(),
        filtered: z.boolean(),
        volumeDb: z.number().nullable(),
        tone: z.object({ low: z.number(), mid: z.number(), high: z.number() }).nullable(),
        heardAtDb: z.number().nullable(),
        effects: z.array(z.object({ effect: z.enum(EFFECTS), strength: z.enum([...STRENGTHS, "custom"]) })),
        balance: z.number().nullable(),
        delayMs: z.number().nullable(),
      }),
    )
    .min(1)
    .max(LIMITS.sources),
  recordedTracks: z.array(TrackNo).nullable(),
  mixTrack: TrackNo,
  /** The request before this one, so "it" and "bring that back" mean something. */
  previous: z.string().max(LIMITS.intentChars).nullable(),
  requirements: z
    .array(z.object({ sourceId: Id, track: TrackNo, expectation: z.enum(["present", "absent"]) }))
    .max(LIMITS.assertions),
  configurationIssues: z
    .array(
      z.object({
        sourceId: Id,
        track: TrackNo,
        verdict: z.enum(["fail", "unknown"]),
        code: z.string().regex(/^[A-Z_]{1,40}$/),
      }),
    )
    .max(LIMITS.assertions),
  recording: z.object({
    latest: z
      .object({
        current: z.boolean(),
        passed: z.number().int(),
        failed: z.array(z.object({ sourceId: Id, track: TrackNo, code: z.string().regex(/^[A-Z_]{1,40}$/) })),
        unknown: z.number().int(),
      })
      .nullable(),
    hasBefore: z.boolean(),
  }),
});
export type GenContext = z.infer<typeof GenContext>;
export const GenRequest = z.object({
  intent: z.string().trim().min(1).max(LIMITS.intentChars),
  context: GenContext,
  repair: z
    .object({ program: z.string().max(20_000), problems: z.array(z.string().max(300)).max(12) })
    .optional(),
});
export type GenRequest = z.infer<typeof GenRequest>;

const split = (id: string) => {
  const i = id.lastIndexOf(":t");
  return { sourceId: id.slice(0, i), track: Number(id.slice(i + 2)) as TrackNo };
};
export interface ContextInput {
  snapshot: Snapshot;
  assertions: Assertion[];
  config: CheckResult[];
  latest: (Pick<Receipt, "checks" | "measurements"> & { current: boolean }) | null;
  hasBefore: boolean;
  aliases: boolean;
  previous?: string | null;
}

/** Turns stand-ins back into names, including "Sources 1, 2 and 3" and "Sources 2–5". */
export function unalias(text: string, nameOf: (n: number) => string | null): string {
  const listed = text.replace(/\bSources (\d+(?:\s*(?:,|and|&|to|-|–)\s*\d+)+)/g, (_, list: string) =>
    list
      .replace(/(\d+)\s*(?:to|-|–)\s*(\d+)/g, (m, a: string, b: string) => {
        const from = Number(a),
          to = Number(b);
        return to > from && to - from < LIMITS.sources
          ? Array.from({ length: to - from + 1 }, (_, i) => from + i).join(", ")
          : m;
      })
      .replace(/\d+/g, "Source $&"),
  );
  return listed.replace(/\bSource (\d+)\b/g, (m, n: string) => nameOf(Number(n)) ?? m);
}
export const aliasFor = (snap: Snapshot, id: string) =>
  `Source ${snap.sources.findIndex((s) => s.id === id) + 1}`;
/** Stand-ins replace every name when the person wants that, and always replace a name they typed here. */
const hidden = (s: Snapshot["sources"][number], aliases: boolean) => aliases || !!s.typed;
export function buildContext(i: ContextInput): GenContext {
  const mix = mixTrack(i.snapshot, i.assertions),
    heard = (id: string) =>
      i.latest?.measurements.find((m) => m.sourceId === id && m.track === mix && m.signal === "present")
        ?.rmsDbfs ?? null;
  return {
    mode: i.snapshot.mode,
    sources: i.snapshot.sources.map((s) => ({
      id: s.id,
      label: hidden(s, i.aliases) ? aliasFor(i.snapshot, s.id) : s.name,
      kind: clearKind(s)?.key ?? null,
      active: s.active,
      muted: s.muted,
      monitoring: s.monitor,
      assignedTracks: TRACKS.filter((t) => s.tracks[t]),
      desktopCapture: s.flags.includes("desktop-capture"),
      filtered: s.flags.includes("filtered"),
      volumeDb: s.volumeDb,
      tone: s.tone?.on ? { low: s.tone.low, mid: s.tone.mid, high: s.tone.high } : null,
      heardAtDb: heard(s.id),
      effects: EFFECTS.flatMap((effect) => {
        const strength = strengthOf(s, effect);
        return strength === "off" ? [] : [{ effect, strength }];
      }),
      balance: settingOf(s, "balance"),
      delayMs: settingOf(s, "delay"),
    })),
    recordedTracks: i.snapshot.recording.selectedTracks ? recordedTracks(i.snapshot) : null,
    mixTrack: mix,
    previous: i.previous || null,
    // What OBS merely happens to do isn't the person's wish: a guest left off by mistake must not read as private.
    // A producer or call channel that is already kept off stays protected.
    requirements: i.assertions
      .filter((a) => {
        if (!observed(a)) return true;
        const x = i.snapshot.sources.find((s) => s.id === a.sourceId);
        return a.expectation === "absent" && ["crew", "call"].includes((x && clearKind(x)?.key) || "");
      })
      .map(({ sourceId, track, expectation }) => ({ sourceId, track, expectation })),
    configurationIssues: i.config
      .filter((c) => c.verdict === "fail" || c.verdict === "unknown")
      .map((c) => ({
        ...split(c.assertionId),
        verdict: c.verdict as "fail" | "unknown",
        code: c.reasonCode,
      })),
    recording: {
      latest: i.latest && {
        current: i.latest.current,
        passed: i.latest.checks.filter((c) => c.verdict === "pass").length,
        failed: i.latest.checks
          .filter((c) => c.verdict === "fail")
          .map((c) => ({ ...split(c.assertionId), code: c.reasonCode })),
        unknown: i.latest.checks.filter((c) => c.verdict === "unknown").length,
      },
      hasBefore: i.hasBefore,
    },
  };
}
/** Names the person wrote, in full or in part, are swapped for the same stand-ins before anything leaves the machine. */
export function aliasIntent(intent: string, snap: Snapshot, aliases = true): string {
  const by = new Map(snap.sources.map((s) => [s.id, s]));
  return mentions(intent, snap.sources)
    .filter((m) => m.byName && hidden(by.get(m.ids[0]!)!, aliases))
    .reduceRight((t, m) => t.slice(0, m.start) + aliasFor(snap, m.ids[0]!) + t.slice(m.end), intent);
}
