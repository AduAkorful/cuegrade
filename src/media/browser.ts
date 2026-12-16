/** Reads an OBS recording inside the browser. The file is opened from this computer and never uploaded. */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  AudioSampleSink,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  WavOutputFormat,
  type InputAudioTrack,
} from "mediabunny";
import { AppError } from "@/domain/errors";
import { LIMITS } from "@/domain/schemas";
import { BlockReducer, SAMPLE_RATE, type TrackBlocks } from "@/proof/measure";
import type { ProbedAudio } from "@/proof/mapping";

const unreadable = () =>
  new AppError("MEDIA_UNREADABLE", "This recording couldn't be read. It may be incomplete or damaged.");
/** One open file at a time: probe, decode and extract all read the same one. */
let open: { file: Blob; input: Input; tracks: InputAudioTrack[] } | null = null;
async function read(file: Blob) {
  if (open?.file === file) return open;
  closeFile();
  if (file.size > LIMITS.mediaBytes)
    throw new AppError("TOO_LARGE", "That recording is over 2 GB. Record a shorter check.");
  const input = new Input({ formats: [MATROSKA, MP4, QTFF], source: new BlobSource(file) });
  try {
    if (!(await input.canRead()))
      throw new AppError("MEDIA_UNSUPPORTED", "Use an OBS recording in MKV or MP4 format.");
    open = { file, input, tracks: await input.getAudioTracks() };
    return open;
  } catch (e) {
    input.dispose();
    throw e instanceof AppError ? e : unreadable();
  }
}
export function closeFile() {
  open?.input.dispose();
  open = null;
}

export async function probe(file: Blob): Promise<{ durationSec: number; audio: ProbedAudio[] }> {
  const { input, tracks } = await read(file);
  if (!tracks.length) throw new AppError("NO_AUDIO", "This recording has no audio tracks.");
  if (tracks.length > 6) throw new AppError("MEDIA_UNSUPPORTED", "This file has more than six audio tracks.");
  try {
    const audio = await Promise.all(
      tracks.map(async (t, i) => ({
        streamIndex: t.id - 1,
        audioOrdinal: i,
        codec: (await t.getCodec()) ?? "unknown",
        channels: await t.getNumberOfChannels(),
        sampleRate: await t.getSampleRate(),
        title: (await t.getName())?.slice(0, 80) || null,
      })),
    );
    return { durationSec: await input.computeDuration(), audio };
  } catch {
    throw unreadable();
  }
}
const find = async (file: Blob, s: ProbedAudio) => {
  const t = (await read(file)).tracks.find((x) => x.id - 1 === s.streamIndex);
  if (!t) throw unreadable();
  return t;
};
const halt = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new AppError("CANCELLED", "Cancelled.");
};

/** Small timestamp rounding is normal in MKV. Anything past this is a real gap or overlap. */
const JITTER_SEC = 0.005;
/** Feeds audio at its own timestamps, filling gaps with silence, so a sample's position always equals its time in the file. */
class Timeline {
  private r: BlockReducer | null = null;
  private pos = 0;
  private rate = SAMPLE_RATE;
  private ch = 1;
  push(data: Float32Array, frames: number, channels: number, rate: number, at: number) {
    if (!this.r) {
      this.r = new BlockReducer(channels, rate);
      this.rate = rate;
      this.ch = channels;
    }
    if (channels !== this.ch || rate !== this.rate)
      throw new AppError("MEDIA_UNSUPPORTED", "This recording changes its audio format partway through.");
    const start = Math.round(at * rate),
      drift = start - this.pos;
    let skip = 0;
    if (start < 0 && this.pos === 0)
      skip = Math.min(frames, -start); // encoder priming before time zero
    else if (Math.abs(drift) > JITTER_SEC * rate) {
      if (drift > 0) this.silence(Math.min(drift, LIMITS.mediaSeconds * 2 * rate));
      else skip = Math.min(frames, -drift);
    }
    if (skip < frames) {
      this.r.push(skip ? data.subarray(skip * channels) : data);
      this.pos += frames - skip;
    }
  }
  private silence(n: number) {
    const chunk = new Float32Array(4096 * this.ch);
    for (let left = n; left > 0; left -= 4096)
      this.r!.push(left >= 4096 ? chunk : chunk.subarray(0, left * this.ch));
    this.pos += n;
  }
  end(): { blocks: TrackBlocks; durationSec: number } {
    if (!this.r) throw unreadable();
    return { blocks: this.r.end(), durationSec: this.pos / this.rate };
  }
}

/**
 * Where audio resumes after missing packets. Empty unless the encoder stalled.
 * Judged by the spacing between packets: in MKV a packet's own length is stretched to reach the next one, which hides the gap.
 */
async function resumes(track: InputAudioTrack): Promise<Set<number>> {
  const at: number[] = [];
  for await (const p of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true }))
    at.push(p.timestamp);
  const steps = at.slice(1).map((t, i) => t - at[i]!),
    usual = [...steps].sort((a, b) => a - b)[steps.length >> 1] ?? 0;
  return new Set(at.slice(1).filter((_, i) => steps[i]! > usual * 1.6 + JITTER_SEC));
}
/**
 * Decoders count samples and ignore later timestamps, so audio after a gap would land too early.
 * A fresh decoder for each unbroken stretch keeps its real start time.
 */
async function decodeParts(
  track: InputAudioTrack,
  config: AudioDecoderConfig,
  after: Set<number>,
  line: Timeline,
  cap: number,
  signal?: AbortSignal,
) {
  let failed: unknown = null,
    dec: AudioDecoder | null = null;
  const fresh = () => {
    const d = new AudioDecoder({
      error: (e) => {
        failed ??= e;
      },
      output: (x) => {
        try {
          const n = x.numberOfFrames,
            c = x.numberOfChannels,
            out = new Float32Array(n * c),
            planar = x.format?.endsWith("planar");
          if (planar) {
            const one = new Float32Array(n);
            for (let k = 0; k < c; k++) {
              x.copyTo(one, { planeIndex: k, format: "f32-planar" });
              for (let i = 0; i < n; i++) out[i * c + k] = one[i]!;
            }
          } else x.copyTo(out, { planeIndex: 0, format: "f32" });
          line.push(out, n, c, x.sampleRate, x.timestamp / 1e6);
        } catch (e) {
          failed ??= e;
        } finally {
          x.close();
        }
      },
    });
    d.configure(config);
    return d;
  };
  try {
    for await (const p of new EncodedPacketSink(track).packets()) {
      halt(signal);
      if (failed) throw failed;
      if (p.timestamp > cap) break;
      if (!dec || after.has(p.timestamp)) {
        await dec?.flush();
        dec?.close();
        dec = fresh();
      }
      dec.decode(p.toEncodedAudioChunk());
      if (dec.decodeQueueSize > 64) await dec.flush();
    }
    await dec?.flush();
    if (failed) throw failed;
  } finally {
    if (dec && dec.state !== "closed") dec.close();
  }
}

export async function decode(
  file: Blob,
  s: ProbedAudio,
  signal?: AbortSignal,
): Promise<{ blocks: TrackBlocks; durationSec: number }> {
  const track = await find(file, s),
    line = new Timeline(),
    cap = LIMITS.mediaSeconds * 2;
  if (!(await track.canDecode())) return decodeWhole(file, s, signal);
  try {
    const after = await resumes(track),
      config = await track.getDecoderConfig();
    if (after.size && config && !s.codec.startsWith("pcm")) {
      await decodeParts(track, config, after, line, cap, signal);
      return line.end();
    }
    let buf = new Float32Array(0);
    for await (const x of new AudioSampleSink(track).samples()) {
      try {
        halt(signal);
        if (x.timestamp > cap) break;
        const n = x.numberOfFrames * x.numberOfChannels;
        if (buf.length < n) buf = new Float32Array(n);
        x.copyTo(buf, { planeIndex: 0, format: "f32" });
        line.push(buf.subarray(0, n), x.numberOfFrames, x.numberOfChannels, x.sampleRate, x.timestamp);
      } finally {
        x.close();
      }
    }
    return line.end();
  } catch (e) {
    throw e instanceof AppError ? e : unreadable();
  }
}
/** For browsers without a streaming decoder for this codec: let Web Audio decode the copied track in one go. */
async function decodeWhole(file: Blob, s: ProbedAudio, signal?: AbortSignal) {
  const { blob, startSec } = await extract(file, s, signal);
  if ((await resumes(await find(file, s))).size) throw unreadable();
  let a: AudioBuffer;
  try {
    a = await new OfflineAudioContext(Math.min(2, s.channels) || 1, 1, s.sampleRate).decodeAudioData(
      await blob.arrayBuffer(),
    );
  } catch {
    throw new AppError(
      "MEDIA_UNSUPPORTED",
      `This browser can't decode ${s.codec.toUpperCase()} audio. Try Chrome, Edge or Firefox.`,
    );
  }
  halt(signal);
  const line = new Timeline(),
    ch = Array.from({ length: a.numberOfChannels }, (_, i) => a.getChannelData(i)),
    STEP = 48_000;
  for (let i = 0; i < a.length; i += STEP) {
    const n = Math.min(STEP, a.length - i),
      out = new Float32Array(n * ch.length);
    for (let k = 0; k < ch.length; k++) for (let j = 0; j < n; j++) out[j * ch.length + k] = ch[k]![i + j]!;
    line.push(out, n, ch.length, a.sampleRate, startSec + i / a.sampleRate);
  }
  return line.end();
}

/** Copies one track into its own small file without re-encoding, so what you hear is exactly what was recorded. */
export async function extract(
  file: Blob,
  s: ProbedAudio,
  signal?: AbortSignal,
): Promise<{ blob: Blob; startSec: number }> {
  const track = await find(file, s),
    codec = await track.getCodec();
  if (!codec)
    throw new AppError(
      "MEDIA_UNSUPPORTED",
      "This recording uses an audio format browsers can't read. Set OBS to AAC or Opus.",
    );
  const pcm = codec.startsWith("pcm"),
    target = new BufferTarget(),
    out = new Output({
      format: pcm ? new WavOutputFormat() : new Mp4OutputFormat({ fastStart: "in-memory" }),
      target,
    }),
    source = new EncodedAudioPacketSource(codec);
  try {
    out.addAudioTrack(source);
    await out.start();
    const config = await track.getDecoderConfig();
    let startSec = 0,
      first = true;
    for await (const p of new EncodedPacketSink(track).packets()) {
      halt(signal);
      if (first) startSec = p.timestamp;
      await source.add(p, first ? { decoderConfig: config ?? undefined } : undefined);
      first = false;
    }
    await out.finalize();
    return { blob: new Blob([target.buffer!], { type: pcm ? "audio/wav" : "audio/mp4" }), startSec };
  } catch (e) {
    await out.cancel().catch(() => {});
    throw e instanceof AppError ? e : unreadable();
  }
}

export async function hash(file: Blob, signal?: AbortSignal): Promise<string> {
  const h = sha256.create(),
    r = file.stream().getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) return bytesToHex(h.digest());
    halt(signal);
    h.update(value);
  }
}
export const versions = async () => ({
  decoder: "mediabunny 1.66.8 + WebCodecs",
  browser:
    /(Firefox|Edg|OPR|Chrome|Version)\/(\d+)/
      .exec(navigator.userAgent)
      ?.slice(1)
      .join(" ")
      .replace("Edg ", "Edge ")
      .replace("Version", "Safari") ?? "unknown",
});
