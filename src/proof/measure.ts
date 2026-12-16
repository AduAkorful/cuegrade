/** Pure signal measurement. Works on 10 ms energy blocks so long recordings never sit in memory as PCM. */
export const SAMPLE_RATE = 48_000;
export const BLOCK = 480;
export const BLOCK_SEC = BLOCK / SAMPLE_RATE;

/** Calibrated on the OBS 32.1.0 AAC fixtures in fixtures/captured. */
export const THRESHOLDS = {
  version: "cg-thresholds/1",
  presentRms: -45,
  presentOverBaseline: 12,
  absentRms: -55,
  absentPeak: -45,
  absentOverBaseline: 6,
  digitalFloor: -75,
  baselineMax: -45,
  exercisePeak: -40,
  isolationPeak: -50,
  guardSec: 0.25,
  minWindowSec: 0.5,
  alignmentSec: 0.5,
} as const;

export interface TrackBlocks {
  channels: number;
  samples: number;
  sumSq: number[][];
  peak: number[][];
  min: number[];
  max: number[];
}

/** Incremental interleaved-f32 reducer; channels are kept apart so out-of-phase stereo can't cancel to "silence". */
export class BlockReducer {
  readonly out: TrackBlocks;
  private n = 0;
  private sq: number[];
  private pk: number[];
  private lo = 0;
  private hi = 0;
  private block: number;
  /** A block is always 10 ms, so a 44.1 kHz recording needs no resampling. */
  constructor(channels: number, rate: number = SAMPLE_RATE) {
    this.block = Math.round(rate * BLOCK_SEC);
    this.out = {
      channels,
      samples: 0,
      sumSq: Array.from({ length: channels }, () => []),
      peak: Array.from({ length: channels }, () => []),
      min: [],
      max: [],
    };
    this.sq = Array(channels).fill(0);
    this.pk = Array(channels).fill(0);
  }
  push(x: Float32Array) {
    const c = this.out.channels;
    for (let i = 0; i + c <= x.length; i += c) {
      for (let k = 0; k < c; k++) {
        const v = x[i + k]!;
        this.sq[k]! += v * v;
        const a = Math.abs(v);
        if (a > this.pk[k]!) this.pk[k] = a;
        if (v < this.lo) this.lo = v;
        if (v > this.hi) this.hi = v;
      }
      this.out.samples++;
      if (++this.n === this.block) this.flush();
    }
  }
  private flush() {
    if (!this.n) return;
    for (let k = 0; k < this.out.channels; k++) {
      this.out.sumSq[k]!.push(this.sq[k]! / this.n);
      this.out.peak[k]!.push(this.pk[k]!);
      this.sq[k] = 0;
      this.pk[k] = 0;
    }
    this.out.min.push(this.lo);
    this.out.max.push(this.hi);
    this.lo = this.hi = 0;
    this.n = 0;
  }
  end() {
    this.flush();
    return this.out;
  }
}
export const reduce = (x: Float32Array, channels: number) => {
  const r = new BlockReducer(channels);
  r.push(x);
  return r.end();
};

export const db = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

export interface WindowStats {
  rmsDb: number;
  peakDb: number;
  clipped: boolean;
  truncated: boolean;
}
export function windowStats(t: TrackBlocks, startSec: number, endSec: number): WindowStats | null {
  const a = Math.ceil(startSec / BLOCK_SEC - 1e-6),
    wantB = Math.floor(endSec / BLOCK_SEC + 1e-6),
    total = t.min.length,
    b = Math.min(wantB, total);
  if (a < 0 || b <= a) return null;
  let rms = 0,
    peak = 0;
  for (let k = 0; k < t.channels; k++) {
    let s = 0;
    for (let i = a; i < b; i++) {
      s += t.sumSq[k]![i]!;
      if (t.peak[k]![i]! > peak) peak = t.peak[k]![i]!;
    }
    rms = Math.max(rms, Math.sqrt(s / (b - a))); // loudest channel decides presence
  }
  return { rmsDb: db(rms), peakDb: db(peak), clipped: peak >= 0.999, truncated: b < wantB };
}

export type Signal = "present" | "absent" | "unknown";
export function judge(cue: WindowStats, baseline: WindowStats | null): { signal: Signal; reason: string } {
  const T = THRESHOLDS;
  if (cue.truncated) return { signal: "unknown", reason: "The recording ended before this cue finished." };
  if (!baseline) return { signal: "unknown", reason: "There was no quiet baseline to compare against." };
  if (baseline.rmsDb > T.baselineMax)
    return { signal: "unknown", reason: "The quiet baseline wasn't quiet, so this track can't be judged." };
  const over = baseline.rmsDb === -Infinity ? Infinity : cue.rmsDb - baseline.rmsDb;
  if (cue.rmsDb > T.presentRms && over >= T.presentOverBaseline)
    return { signal: "present", reason: "Clear signal during the cue." };
  const floor = Math.max(baseline.rmsDb + T.absentOverBaseline, T.digitalFloor);
  if (cue.rmsDb < T.absentRms && cue.peakDb < T.absentPeak && cue.rmsDb <= floor)
    return {
      signal: "absent",
      reason:
        cue.rmsDb === -Infinity || cue.rmsDb < -85
          ? "Digital silence during the cue."
          : "Nothing above the noise floor during the cue.",
    };
  return { signal: "unknown", reason: "The level falls between clear signal and clear silence." };
}

export function waveform(t: TrackBlocks, bins: number): [number, number][] {
  const n = t.min.length,
    out: [number, number][] = [];
  for (let i = 0; i < bins; i++) {
    const a = Math.floor((i * n) / bins),
      b = Math.max(a + 1, Math.floor(((i + 1) * n) / bins));
    let lo = 0,
      hi = 0;
    for (let j = a; j < b && j < n; j++) {
      lo = Math.min(lo, t.min[j]!);
      hi = Math.max(hi, t.max[j]!);
    }
    out.push([Math.round(lo * 1000) / 1000, Math.round(hi * 1000) / 1000]);
  }
  return out;
}
