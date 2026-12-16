import type { Snapshot, StreamMapping, TrackNo } from "@/domain/schemas";
export interface ProbedAudio {
  streamIndex: number;
  audioOrdinal: number;
  codec: string;
  channels: number;
  sampleRate: number;
  title: string | null;
}
/**
 * OBS writes each track's name as the stream title ("Track3" unless renamed). Position is never used:
 * with tracks 1, 3 and 6 enabled, the second audio stream is track 3.
 */
export function mapFromMetadata(
  streams: ProbedAudio[],
  snap: Pick<Snapshot, "recording"> | null,
): StreamMapping[] {
  const names = snap?.recording.trackNames ?? {};
  const byTitle = new Map<string, TrackNo[]>();
  for (const t of [1, 2, 3, 4, 5, 6] as const)
    for (const n of new Set([names[t] || `Track${t}`])) byTitle.set(n, [...(byTitle.get(n) ?? []), t]);
  const out: StreamMapping[] = [];
  for (const s of streams) {
    const hit = s.title ? byTitle.get(s.title) : undefined;
    if (hit?.length === 1 && !out.some((m) => m.obsTrack === hit[0]))
      out.push({
        obsTrack: hit[0]!,
        streamIndex: s.streamIndex,
        audioOrdinal: s.audioOrdinal,
        basis: "verified-metadata",
      });
  }
  return out;
}
