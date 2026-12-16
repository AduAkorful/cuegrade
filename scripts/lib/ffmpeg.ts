import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { BlockReducer, SAMPLE_RATE, type TrackBlocks } from "@/proof/measure";
import type { ProbedAudio } from "@/proof/mapping";
import { LIMITS } from "@/domain/schemas";
import { AppError } from "@/domain/errors";

// Local files only: no network protocols, so a crafted container can't make FFmpeg fetch anything.
const INPUT = (f: string) => ["-protocol_whitelist", "file", "-i", `file:${f}`];

function run(
  cmd: "ffmpeg" | "ffprobe",
  args: string[],
  opts: { onData?: (b: Buffer) => void; timeoutMs?: number; signal?: AbortSignal; maxOut?: number } = {},
): Promise<string> {
  return new Promise((res, rej) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], signal: opts.signal });
    const out: Buffer[] = [];
    let size = 0,
      err = "";
    const t = setTimeout(() => p.kill("SIGKILL"), opts.timeoutMs ?? 60_000);
    p.stdout.on("data", (b: Buffer) => {
      if (opts.onData) return opts.onData(b);
      size += b.length;
      if (size > (opts.maxOut ?? 2_000_000)) p.kill("SIGKILL");
      else out.push(b);
    });
    p.stderr.on("data", (b: Buffer) => {
      if (err.length < 4000) err += b;
    });
    p.on("error", (e) => {
      clearTimeout(t);
      rej(
        (e as NodeJS.ErrnoException).code === "ENOENT"
          ? new AppError("FFMPEG_MISSING", `${cmd} isn't installed. Install FFmpeg, then try again.`, true)
          : e,
      );
    });
    p.on("close", (c) => {
      clearTimeout(t);
      if (c === 0) res(Buffer.concat(out).toString());
      else
        rej(
          new AppError(
            "MEDIA_UNREADABLE",
            "This recording couldn't be read. It may be incomplete or damaged.",
            false,
          ),
        );
    });
  });
}

export async function ffmpegVersion(): Promise<string | null> {
  try {
    return (await run("ffmpeg", ["-version"])).split("\n")[0]!.replace(/^ffmpeg version (\S+).*/, "$1");
  } catch {
    return null;
  }
}
export async function probe(
  file: string,
): Promise<{ durationSec: number; audio: ProbedAudio[]; format: string }> {
  const j = JSON.parse(
    await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", ...INPUT(file)], {
      timeoutMs: 15_000,
    }),
  ) as { streams?: Record<string, unknown>[]; format?: Record<string, unknown> };
  const format = String(j.format?.format_name ?? "");
  if (!/matroska|mp4|mov/.test(format))
    throw new AppError("MEDIA_UNSUPPORTED", "Use an OBS recording in MKV or MP4 format.", false);
  const audio = (j.streams ?? [])
    .filter((s) => s.codec_type === "audio")
    .map((s, i) => ({
      streamIndex: Number(s.index),
      audioOrdinal: i,
      codec: String(s.codec_name),
      channels: Number(s.channels) || 2,
      sampleRate: Number(s.sample_rate) || SAMPLE_RATE,
      title:
        (
          (s.tags as Record<string, string> | undefined)?.title ??
          (s.tags as Record<string, string> | undefined)?.handler_name ??
          null
        )?.slice(0, 80) ?? null,
    }));
  if (!audio.length) throw new AppError("NO_AUDIO", "This recording has no audio tracks.", false);
  if (audio.length > 6)
    throw new AppError("MEDIA_UNSUPPORTED", "This file has more than six audio tracks.", false);
  return { durationSec: Number(j.format?.duration) || 0, audio, format };
}

export async function decode(
  file: string,
  s: ProbedAudio,
  signal?: AbortSignal,
): Promise<{ blocks: TrackBlocks; durationSec: number }> {
  const channels = Math.min(s.channels, 8),
    r = new BlockReducer(channels),
    frame = 4 * channels;
  let rest = Buffer.alloc(0),
    bytes = 0;
  const cap = LIMITS.mediaSeconds * 2 * SAMPLE_RATE * frame;
  // aresample async fills timestamp gaps with silence, keeping sample position equal to media time.
  await run(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      ...INPUT(file),
      "-map",
      `0:${s.streamIndex}`,
      "-vn",
      "-sn",
      "-dn",
      "-af",
      "aresample=async=1:first_pts=0",
      "-ar",
      String(SAMPLE_RATE),
      "-ac",
      String(channels),
      "-t",
      String(LIMITS.mediaSeconds * 2),
      "-c:a",
      "pcm_f32le",
      "-f",
      "f32le",
      "pipe:1",
    ],
    {
      signal,
      timeoutMs: 120_000,
      onData: (b) => {
        bytes += b.length;
        if (bytes > cap) return;
        const buf = rest.length ? Buffer.concat([rest, b]) : b,
          n = buf.length - (buf.length % frame);
        const copy = new Uint8Array(n);
        copy.set(buf.subarray(0, n));
        r.push(new Float32Array(copy.buffer));
        rest = Buffer.from(buf.subarray(n));
      },
    },
  );
  const blocks = r.end();
  return { blocks, durationSec: blocks.samples / SAMPLE_RATE };
}

/** Per-track listening copy. AAC from OBS is stream-copied, so what you hear is bit-for-bit what was recorded. */
export const extractTrack = (file: string, s: ProbedAudio, out: string, signal?: AbortSignal) =>
  run(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      ...INPUT(file),
      "-map",
      `0:${s.streamIndex}`,
      "-vn",
      "-map_metadata",
      "-1",
      ...(s.codec === "aac" ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "160k"]),
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      out,
    ],
    { signal },
  );

export const hashFile = (file: string) =>
  new Promise<string>((res, rej) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (d) => h.update(d))
      .on("end", () => res(h.digest("hex")))
      .on("error", rej);
  });
