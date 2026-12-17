/** Everything that can touch OBS, in the browser tab. One connection, one write at a time, and nothing is written without a one-use confirmation for that exact change. */
import { z } from "zod/v4";
import { AppError } from "@/domain/errors";
import {
  LIMITS,
  Assertion,
  Patch,
  PatchOperation,
  ProductionContract,
  Snapshot,
  StreamMapping,
  type CheckResult,
  type Receipt,
} from "@/domain/schemas";
import { configHash, digest } from "@/domain/hash";
import { planPatch, simulate, type MonitorChoice, type Plan, type TrackOverrides } from "@/engine/planner";
import { LiveObs, type MeterSample } from "@/obs/live";
import { analyzeRecording } from "@/proof/analyze";
import { Rehearsal, type RunKit, type RunState } from "./rehearsal";

interface Pending {
  patch: Patch;
  token: string;
  connectionId: string;
  expires: number;
}
export interface Review {
  patch: Patch;
  token: string;
  checks: CheckResult[];
  unresolved: Plan["unresolved"];
}
export interface RoutingChange {
  kind: "routing";
  assertions: Assertion[];
  baseHash: string;
  monitorChoice: Record<string, MonitorChoice>;
  overrides: TrackOverrides;
}
export interface SoundChange {
  kind: "sound";
  assertions: Assertion[];
  baseHash: string;
  operations: PatchOperation[];
}
/** Quieter than this reads as silence; louder than 0 dB is clipped by OBS anyway. */
const LEVEL_FLOOR_DB = 60,
  RECENT_MS = 4_000,
  LEVELS_STALE_MS = 1_500;
/** Each change is read back and can be undone, so one write stays small enough to check. */
const MAX_SOUND_CHANGES = 64;
const TTL = 5 * 60_000;
const Assertions = z.array(Assertion).max(LIMITS.assertions);
const checked = (a: Assertion[]) =>
  ProductionContract.parse({ id: "x", revision: 0, title: "x", assertions: Assertions.parse(a) }).assertions;
const confirmed = (a: Assertion[]) => {
  const c = checked(a);
  if (c.some((x) => !x.confirmed)) throw new AppError("NOT_CONFIRMED", "Confirm what you want first.", true);
  return c;
};
const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
/** What OBS holds now for the setting an operation would change. */
const current = (s: Snapshot, op: PatchOperation) => {
  const x = s.sources.find((y) => y.id === op.sourceId);
  if (!x) return undefined;
  if (op.field === "filter") {
    const f = x.effects?.find((e) => e.name === op.name && e.kind === op.kind);
    return f ? { on: f.on, settings: f.settings } : null;
  }
  return op.field === "volume" ? x.volumeDb : x[op.field];
};

export class Session<F = File> {
  obs: LiveObs | null = null;
  run: Rehearsal<F> | null = null;
  label: (s: Snapshot) => Snapshot = (s) => s;
  log: { at: string; event: string; detail: string }[] = [];
  private pending: Pending | null = null;
  private applied: Pending | null = null;
  private busy = false;
  constructor(
    private kit: RunKit<F>,
    private make: () => LiveObs = () => new LiveObs(),
  ) {}
  get connected() {
    return !!this.obs?.connected;
  }
  /** What OBS's own meters read for each source over the last few seconds. Real readings only; nothing is drawn when OBS sends none. */
  private recent = new Map<string, { at: number; peak: number }[]>();
  private lastLevel = 0;
  get levelsFlowing() {
    return this.connected && performance.now() - this.lastLevel < LEVELS_STALE_MS;
  }
  /** Loudest reading per slice, oldest first, as 0 to 1 on a decibel scale so a quieter filtered signal still shows. */
  levelTrace(uuid: string, seconds: number, bins: number): number[] {
    const out: number[] = Array(bins).fill(0),
      now = performance.now();
    for (const r of this.recent.get(uuid) ?? []) {
      const age = (now - r.at) / 1000;
      if (age > seconds) continue;
      const i = Math.min(bins - 1, Math.max(0, Math.floor((1 - age / seconds) * bins))),
        v = r.peak > 0 ? Math.max(0, (20 * Math.log10(r.peak) + LEVEL_FLOOR_DB) / LEVEL_FLOOR_DB) : 0;
      out[i] = Math.max(out[i]!, v);
    }
    return out;
  }
  private audit(event: string, detail: string) {
    this.log.push({ at: new Date().toISOString(), event, detail });
    if (this.log.length > 200) this.log.shift();
  }
  private live() {
    if (!this.obs?.connected) throw new AppError("DISCONNECTED", "OBS isn't connected.", true);
    return this.obs;
  }
  private idle() {
    if (this.run?.active) throw new AppError("RUN_ACTIVE", "A check is running. Stop it first.", true);
  }
  private async exclusive<T>(f: () => Promise<T>) {
    if (this.busy) throw new AppError("BUSY", "Another change is still being made.", true);
    this.busy = true;
    try {
      return await f();
    } finally {
      this.busy = false;
    }
  }
  private take(slot: "pending" | "applied", patchId: string, t: string): Pending {
    const p = this[slot];
    if (!p || p.patch.id !== patchId || p.token !== t)
      throw new AppError(
        "NOT_CONFIRMED",
        "This change wasn't confirmed, or was already used. Review it again.",
        true,
      );
    this[slot] = null; // one use, whatever happens next
    if (p.connectionId !== this.live().connectionId)
      throw new AppError("CONFLICT", "OBS reconnected since this was prepared. Review it again.", true);
    if (p.expires < Date.now()) throw new AppError("EXPIRED", "This review expired. Open it again.", true);
    return p;
  }

  async connect(url: string, password: string) {
    this.idle();
    await this.obs?.disconnect();
    this.obs = null;
    this.pending = this.applied = null;
    const o = this.make();
    o.label = (s) => this.label(s);
    await o.connect(url, password);
    this.obs = o;
    this.recent.clear();
    o.onLevels = (m) => {
      for (const [uuid, peak] of m.peaks) {
        const a = this.recent.get(uuid) ?? [];
        a.push({ at: m.at, peak });
        while (a.length && m.at - a[0]!.at > RECENT_MS) a.shift();
        this.recent.set(uuid, a);
      }
      this.lastLevel = m.at;
    };
    this.audit("connect", o.version.obs);
    return { version: o.version, snapshot: await o.snapshot() };
  }
  async disconnect() {
    this.idle();
    await this.obs?.disconnect();
    this.obs = null;
    this.pending = this.applied = null;
  }
  snapshot = () => this.live().snapshot();
  /** Follows one source's input meter, 0 to 1, until the returned function is called. A check takes the meters over. */
  listen(uuid: string, on: (peak: number) => void): () => void {
    const o = this.obs;
    if (!o?.connected || this.run?.active) return () => {};
    const f = (m: MeterSample) => on(m.peaks.get(uuid) ?? 0);
    o.onMeters = f;
    return () => {
      if (o.onMeters === f) o.onMeters = null;
    };
  }

  /** Works out the exact change and hands back a token that allows it once. Nothing is written here. */
  async preview(c: RoutingChange | SoundChange): Promise<Review> {
    const o = this.live();
    this.idle();
    const a = confirmed(c.assertions),
      snap = await o.snapshot();
    if (snap.configHash !== c.baseHash)
      throw new AppError(
        "STALE",
        "Something changed in OBS since you last looked. This page has been updated, so check it and try again.",
        true,
      );
    let operations: PatchOperation[],
      unresolved: Plan["unresolved"] = [];
    if (c.kind === "routing") {
      const plan = planPatch(snap, a, c.monitorChoice, c.overrides);
      if (plan.choices.length)
        throw new AppError("CHOICE_NEEDED", "Choose what should happen in your headphones first.", true);
      operations = plan.operations;
      unresolved = plan.unresolved;
    } else {
      if (Array.isArray(c.operations) && c.operations.length > MAX_SOUND_CHANGES)
        throw new AppError(
          "INVALID",
          `That is ${c.operations.length} changes at once. Cuegrade writes up to ${MAX_SOUND_CHANGES} at a time, so ask for fewer sources.`,
        );
      operations = z.array(PatchOperation).parse(c.operations);
      if (operations.some((x) => x.field === "tracks"))
        throw new AppError("INVALID", "That isn't a sound change.");
      // A ducking filter names another source. It has to be one of these.
      const names = new Set(["none", ...snap.sources.map((x) => x.obsName ?? x.name)]);
      if (
        operations.some(
          (x) =>
            x.field === "filter" &&
            typeof x.after?.settings.sidechain_source === "string" &&
            !names.has(x.after.settings.sidechain_source),
        )
      )
        throw new AppError("STALE", "That source was renamed or removed in OBS. Try again.", true);
      if (operations.some((x) => digest(current(snap, x)) !== digest(x.before)))
        throw new AppError("STALE", "That setting changed in OBS since you last looked. Try again.", true);
    }
    if (!operations.length) throw new AppError("NOTHING_TO_DO", "There's nothing to change.");
    await o.assertIdle();
    const patch = Patch.parse({
      id: crypto.randomUUID(),
      baseHash: snap.configHash,
      operations,
      createdAt: new Date().toISOString(),
      state: "proposed",
    });
    this.pending = { patch, token: token(), connectionId: o.connectionId, expires: Date.now() + TTL };
    return {
      patch,
      token: this.pending.token,
      checks: simulate(snap, patch.operations, a).checks,
      unresolved,
    };
  }
  apply = (patchId: string, t: string) =>
    this.exclusive(async () => {
      this.idle();
      const p = this.take("pending", patchId, t),
        o = this.live();
      await o.assertIdle();
      if ((await o.snapshot()).configHash !== p.patch.baseHash)
        throw new AppError(
          "STALE",
          "Something changed in OBS since you reviewed this. Nothing was written.",
          true,
        );
      const r = await o.writeOperations(p.patch.operations, "apply");
      this.audit(
        "apply",
        `${p.patch.operations.length} change(s): ${r.ok ? "read back and matched" : "failed and rolled back"}`,
      );
      if (r.ok) this.applied = { ...p, token: token(), expires: Infinity };
      return { ...r, patchId: p.patch.id, undoToken: r.ok ? this.applied!.token : null };
    });
  undo = (patchId: string, t: string) =>
    this.exclusive(async () => {
      this.idle();
      const keep = this.applied,
        p = this.take("applied", patchId, t),
        o = this.live();
      try {
        await o.assertIdle();
        await o.snapshot();
        const r = await o.writeOperations(p.patch.operations, "undo");
        this.audit("undo", r.ok ? "read back and matched" : "failed");
        if (!r.ok) this.applied = keep;
        return r;
      } catch (e) {
        if (e instanceof AppError && e.code !== "CONFLICT") this.applied = keep;
        throw e;
      }
    });

  /** Starts a short recording. `consent` is the person's click on a button that says it will record. */
  start = (b: {
    assertions: Assertion[];
    title: string;
    control: RunState["control"];
    baseHash: string;
    consent: true;
  }) =>
    this.exclusive(async () => {
      const o = this.live();
      this.idle();
      if (b.consent !== true) throw new AppError("NOT_CONFIRMED", "Confirm the recording first.", true);
      const a = confirmed(b.assertions);
      if (!a.length) throw new AppError("NOTHING_TO_DO", "Say what you want on the recording first.", true);
      const snap = await o.snapshot();
      if (snap.configHash !== b.baseHash)
        throw new AppError(
          "STALE",
          "Something changed in OBS. This page has been updated, so check it and start again.",
          true,
        );
      if (a.some((x) => !snap.sources.some((s) => s.id === x.sourceId)))
        throw new AppError("SOURCE_MISSING", "One of these sources isn't in OBS any more.");
      if (snap.recording.mode !== "standard-advanced")
        throw new AppError(
          "OUTPUT_UNSUPPORTED",
          "In OBS, open Settings, then Output, and set Output Mode to Advanced with the Standard recording type. Then try again.",
          true,
        );
      await o.assertIdle();
      this.run = new Rehearsal<F>(o, snap, a, b.title.slice(0, 120), b.control, this.kit);
      this.audit("check", b.control);
      void this.run.run();
      return this.run.view();
    });
  cancel() {
    this.run?.cancel();
  }

  /** Judges a recording made by hand. Windows and track matches come from the person, so they are validated here. */
  async analyzeFile(b: {
    file: F;
    assertions: Assertion[];
    title: string;
    snapshot: Snapshot;
    mappings: StreamMapping[];
    baseline: { startSec: number; endSec: number };
    windows: { sourceId: string; startSec: number; endSec: number }[];
  }): Promise<Receipt> {
    const a = confirmed(b.assertions),
      mappings = z.array(StreamMapping).min(1).max(6).parse(b.mappings);
    if (
      new Set(mappings.map((m) => m.obsTrack)).size !== mappings.length ||
      new Set(mappings.map((m) => m.streamIndex)).size !== mappings.length
    )
      throw new AppError("BAD_MAPPING", "Match each track to a different stream.");
    if (new Set(b.windows.map((w) => w.sourceId)).size !== b.windows.length)
      throw new AppError("BAD_WINDOWS", "Give each source one part of the recording.");
    if (b.windows.some((w) => w.startSec < b.baseline.endSec && w.endSec > b.baseline.startSec))
      throw new AppError("BAD_WINDOWS", "The quiet part overlaps a source's part.");
    const snapshot = { ...Snapshot.parse(b.snapshot), configHash: configHash(b.snapshot) };
    return analyzeRecording({
      file: b.file,
      kit: this.kit,
      snapshot,
      assertions: a,
      title: b.title.slice(0, 120),
      baseline: b.baseline,
      windows: b.windows.map((w, i) => ({
        id: `w${i}`,
        ...w,
        exercise: { basis: "none" as const, peakDbfs: null, othersPeakDbfs: null },
      })),
      wallSec: null,
      provenance: "user-file",
      mappings: mappings.map((m) => ({ ...m, basis: "confirmed-user" as const })),
    });
  }
}
