import type { LiveObs } from "@/obs/live";
import type { Assertion, Receipt, Snapshot, TestWindow } from "@/domain/schemas";
import { analyzeRecording, type MediaKit } from "@/proof/analyze";
import { THRESHOLDS as T, db } from "@/proof/measure";
import { AppError } from "@/domain/errors";

export const PLAN = { baselineSec: 2, gapSec: 1, speakLeadSec: 3, speakSec: 5, mediaMaxSec: 10 } as const;
export type RunPhase =
  | "waiting-record"
  | "baseline"
  | "get-ready"
  | "cue"
  | "stopping"
  | "waiting-stop"
  | "need-file"
  | "analyzing"
  | "results"
  | "error"
  | "cancelled";
export interface RunState {
  id: string;
  phase: RunPhase;
  control: "cuegrade" | "manual";
  cues: { sourceId: string; name: string; method: "media" | "speak" }[];
  current: number;
  elapsedSec: number;
  phaseEndsInSec: number | null;
  levels: Record<string, number>; // live OBS input meter, dBFS
  error: { code: string; message: string; retriable: boolean } | null;
  receiptId: string | null;
  /** Set while the person has to open the finished recording themselves. */
  wantFile: { name: string; problem: string | null } | null;
}
/** Where the finished recording comes from. `ask` pauses the run until the person opens the file. */
export interface Locate {
  path: string;
  root: string | null;
  since: number;
  sleep: (sec: number) => Promise<void>;
  ask: (name: string, problem: string | null) => Promise<File>;
}
export interface RunKit<F> extends MediaKit<F> {
  locate(q: Locate): Promise<F>;
}
const round = (n: number) => Math.round(n * 1000) / 1000;
export const ACTIVE_PHASES: RunPhase[] = [
  "waiting-record",
  "baseline",
  "get-ready",
  "cue",
  "stopping",
  "waiting-stop",
  "need-file",
  "analyzing",
];

/** Assisted or hand-recorded rehearsal. Only stops a recording this instance started. */
export class Rehearsal<F = File> {
  state: RunState;
  /** Set once the recording has been measured. */
  receipt: Receipt | null = null;
  private abort = new AbortController();
  private startedAt: number | null = null;
  private stoppedPath: string | null = null;
  private stoppedAt: number | null = null;
  private stoppingAt: number | null = null;
  private owned = false;
  private meters: { at: number; peaks: Map<string, number> }[] = [];
  constructor(
    private obs: LiveObs,
    private snap: Snapshot,
    private assertions: Assertion[],
    private title: string,
    control: RunState["control"],
    private kit: RunKit<F>,
  ) {
    const ids = [...new Set(assertions.map((a) => a.sourceId))];
    this.state = {
      id: crypto.randomUUID(),
      phase: control === "manual" ? "waiting-record" : "baseline",
      control,
      cues: ids.map((id) => {
        const s = snap.sources.find((x) => x.id === id)!;
        return { sourceId: id, name: s.name, method: s.flags.includes("media") ? "media" : "speak" };
      }),
      current: -1,
      elapsedSec: 0,
      phaseEndsInSec: null,
      levels: {},
      error: null,
      receiptId: null,
      wantFile: null,
    };
  }
  get active() {
    return ACTIVE_PHASES.includes(this.state.phase);
  }
  private now = () => (this.startedAt === null ? 0 : (performance.now() - this.startedAt) / 1000);
  private set(phase: RunPhase, secs: number | null = null) {
    this.state.phase = phase;
    this.until = secs === null ? null : performance.now() + secs * 1000;
  }
  private until: number | null = null;
  view(): RunState {
    return {
      ...this.state,
      elapsedSec: round(this.now()),
      phaseEndsInSec:
        this.until === null ? null : Math.max(0, round((this.until - performance.now()) / 1000)),
    };
  }
  private sleep = (sec: number) =>
    new Promise<void>((res, rej) => {
      const s = this.abort.signal;
      if (s.aborted) return rej(new AppError("CANCELLED", "Cancelled."));
      const stop = () => {
        clearTimeout(t);
        rej(new AppError("CANCELLED", "Cancelled."));
      };
      const t = setTimeout(() => {
        s.removeEventListener("abort", stop);
        res();
      }, sec * 1000);
      s.addEventListener("abort", stop, { once: true });
    });
  private async waitFor(cond: () => boolean, sec: number, err: AppError) {
    const end = performance.now() + sec * 1000;
    while (!cond()) {
      if (performance.now() > end) throw err;
      if (!this.obs.connected)
        throw new AppError(
          "DISCONNECTED",
          "OBS disconnected during the check. If it's still recording, stop it in OBS.",
          true,
        );
      await this.sleep(0.05);
    }
  }

  private give: ((f: File) => void) | null = null;
  /** The person opened a file. Ignored unless this run asked for one. */
  provide(f: File) {
    this.give?.(f);
  }
  private ask = (name: string, problem: string | null) =>
    new Promise<File>((res, rej) => {
      const s = this.abort.signal;
      if (s.aborted) return rej(new AppError("CANCELLED", "Cancelled."));
      const done = () => {
          s.removeEventListener("abort", stop);
          this.give = null;
          this.state.wantFile = null;
        },
        stop = () => {
          done();
          rej(new AppError("CANCELLED", "Cancelled."));
        };
      this.state.wantFile = { name, problem };
      this.set("need-file");
      s.addEventListener("abort", stop, { once: true });
      this.give = (f) => {
        done();
        this.set("analyzing");
        res(f);
      };
    });
  /** Loudest input meter reading per slice over the last few seconds, oldest first, for drawing what OBS hears right now. */
  trace(sourceId: string, seconds: number, bins: number): number[] {
    const id = this.snap.sources.find((s) => s.id === sourceId)?.obsUuid,
      now = performance.now(),
      out: number[] = Array(bins).fill(0);
    if (!id) return out;
    for (let i = this.meters.length - 1; i >= 0; i--) {
      const age = (now - this.meters[i]!.at) / 1000;
      if (age > seconds) break;
      const b = Math.min(bins - 1, Math.max(0, Math.floor((1 - age / seconds) * bins)));
      out[b] = Math.max(out[b]!, this.meters[i]!.peaks.get(id) ?? 0);
    }
    return out;
  }

  cancel() {
    if (this.active) this.abort.abort();
  }

  async run() {
    const { obs } = this;
    obs.onRecord = (e) => {
      if (e.state === "OBS_WEBSOCKET_OUTPUT_STARTED") this.startedAt = e.at;
      // Audio ends when stopping begins; STOPPED only arrives after the muxer has flushed the file.
      if (e.state === "OBS_WEBSOCKET_OUTPUT_STOPPING") this.stoppingAt ??= e.at;
      if (e.state === "OBS_WEBSOCKET_OUTPUT_STOPPED") {
        this.stoppedPath = e.path;
        this.stoppedAt = e.at;
        this.owned = false;
      }
    };
    obs.onMeters = (m) => {
      this.meters.push(m);
      if (this.meters.length > 20_000) this.meters.shift();
      for (const s of this.snap.sources)
        this.state.levels[s.id] = Math.max(-90, round(db(m.peaks.get(s.obsUuid!) ?? 0)));
    };
    const since = Date.now();
    try {
      await obs.assertIdle();
      for (const c of this.state.cues) if (c.method === "media") await obs.media(c.sourceId, "STOP");
      if (this.state.control === "cuegrade") {
        await obs.startRecord();
        this.owned = true;
        await this.waitFor(
          () => this.startedAt !== null,
          8,
          new AppError(
            "RECORD_FAILED",
            "OBS didn't start recording. Check its recording folder and encoder settings.",
            true,
          ),
        );
      } else
        await this.waitFor(
          () => this.startedAt !== null,
          180,
          new AppError("RECORD_TIMEOUT", "No recording was started, so the check was closed.", true),
        );

      const windows: Omit<TestWindow, "exercise">[] = [];
      this.set("baseline", PLAN.baselineSec + 0.5);
      await this.sleep(0.5);
      const b0 = this.now();
      await this.sleep(PLAN.baselineSec - 0.2);
      const baseline = { startSec: round(b0), endSec: round(this.now()) };
      for (const [i, c] of this.state.cues.entries()) {
        this.state.current = i;
        const lead = c.method === "speak" ? PLAN.speakLeadSec : PLAN.gapSec;
        this.set("get-ready", lead);
        await this.sleep(lead);
        if (this.stoppedAt !== null)
          throw new AppError("RECORD_STOPPED", "The recording was stopped before every cue finished.", true);
        const start = this.now();
        if (c.method === "media") {
          await obs.media(c.sourceId, "RESTART");
          this.set("cue", ((await obs.mediaState(c.sourceId)).durationMs ?? 5000) / 1000);
          const limit = performance.now() + PLAN.mediaMaxSec * 1000;
          await this.sleep(0.6);
          while (
            performance.now() < limit &&
            /PLAYING|OPENING|BUFFERING/.test((await obs.mediaState(c.sourceId)).state)
          )
            await this.sleep(0.1);
          const end = this.now();
          await obs.media(c.sourceId, "STOP");
          windows.push({ id: `w${i}`, sourceId: c.sourceId, startSec: round(start), endSec: round(end) });
        } else {
          this.set("cue", PLAN.speakSec);
          await this.sleep(PLAN.speakSec);
          windows.push({
            id: `w${i}`,
            sourceId: c.sourceId,
            startSec: round(start),
            endSec: round(this.now()),
          });
        }
      }
      await this.sleep(0.8);
      let path: string;
      if (this.state.control === "cuegrade") {
        this.set("stopping");
        if (!this.owned)
          throw new AppError(
            "RECORD_STOPPED",
            "Someone else stopped this recording, so it wasn't used.",
            true,
          );
        path = await obs.stopRecord();
        await this.waitFor(
          () => this.stoppedAt !== null,
          10,
          new AppError("RECORD_FAILED", "OBS didn't confirm that the recording stopped.", true),
        );
      } else {
        this.set("waiting-stop");
        await this.waitFor(
          () => this.stoppedAt !== null,
          300,
          new AppError(
            "RECORD_TIMEOUT",
            "The recording is still running. Stop it in OBS and try again.",
            true,
          ),
        );
        path = this.stoppedPath ?? "";
      }
      const wallSec = ((this.stoppingAt ?? this.stoppedAt!) - this.startedAt!) / 1000;
      this.set("analyzing");
      const after = await obs.snapshot();
      if (after.configHash !== this.snap.configHash)
        throw new AppError(
          "CONFIG_CHANGED",
          "OBS settings changed during the check, so the result would be misleading. Check again.",
          true,
        );
      const file = await this.kit.locate({
        path,
        root: await obs.recordDirectory(),
        since,
        sleep: this.sleep,
        ask: this.ask,
      });
      const receipt = await analyzeRecording({
        file,
        snapshot: this.snap,
        assertions: this.assertions,
        title: this.title,
        baseline,
        windows: windows.map((w) => ({ ...w, exercise: this.exercise(w) })),
        wallSec,
        obsVersion: `${obs.version.obs} (obs-websocket ${obs.version.websocket})`,
        platform: obs.version.platform,
        provenance: "captured-obs",
        signal: this.abort.signal,
        kit: this.kit,
      });
      this.receipt = receipt;
      this.state.receiptId = receipt.id;
      this.set("results");
    } catch (e) {
      const cancelled = this.abort.signal.aborted;
      const stopped = await this.stopOwned();
      const err = !stopped
        ? new AppError(
            "STILL_RECORDING",
            "OBS didn't confirm that the recording stopped. Check OBS and stop it there.",
          )
        : e instanceof AppError
          ? e
          : new AppError("RUN_FAILED", "The check stopped unexpectedly.", true);
      this.state.error =
        cancelled && stopped ? null : { code: err.code, message: err.message, retriable: err.retriable };
      this.set(cancelled && stopped ? "cancelled" : "error");
    } finally {
      obs.onMeters = null;
      obs.onRecord = null;
    }
  }

  /**
   * Stops the recording this run started, and only that one: `owned` drops as soon as OBS reports it stopped.
   * Returns false unless OBS confirmed the stop, so the interface never claims more than it knows.
   */
  private async stopOwned(): Promise<boolean> {
    for (const c of this.state.cues)
      if (c.method === "media") await this.obs.media(c.sourceId, "STOP").catch(() => {});
    if (!this.owned) return true;
    this.set("stopping");
    for (let i = 0; this.owned && i < 100; i++) {
      // A stop sent while OBS is still starting is refused, so ask again every second until it is accepted.
      if (this.stoppingAt === null && i % 10 === 0) await this.obs.stopRecord().catch(() => {});
      if (this.owned) await new Promise((r) => setTimeout(r, 100));
    }
    return !this.owned;
  }

  /** Independent proof that the source sounded: OBS's own input meter, which is read before track routing. */
  private exercise(w: { sourceId: string; startSec: number; endSec: number }): TestWindow["exercise"] {
    const lo = this.startedAt! + (w.startSec + T.guardSec) * 1000,
      hi = this.startedAt! + (w.endSec - T.guardSec) * 1000;
    const inside = this.meters.filter((m) => m.at >= lo && m.at <= hi);
    if (inside.length < 5) return { basis: "none", peakDbfs: null, othersPeakDbfs: null };
    const me = this.snap.sources.find((s) => s.id === w.sourceId)!.obsUuid!;
    let mine = 0,
      others = 0;
    for (const m of inside)
      for (const [id, p] of m.peaks) {
        if (id === me) mine = Math.max(mine, p);
        else others = Math.max(others, p);
      }
    const f = (v: number) => (v > 0 ? Math.round(db(v) * 10) / 10 : -120);
    return { basis: "obs-input-meter", peakDbfs: f(mine), othersPeakDbfs: f(others) };
  }
}
