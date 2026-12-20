/** Level advice from a real recording. It compares sources on the same track; it never judges whether something sounds good. */
import { VOLUME_MAX_DB, type AudioSource, type Receipt, type TrackNo } from "@/domain/schemas";
export const QUIET_GAP_DB = 6,
  HEADROOM_DB = -1,
  GAIN_MAX = 18;
const VOICE_KIND = /^(wasapi_input|coreaudio_input|pulse_input|alsa_input|jack_input)/,
  VOICE_NAME = /\b(mic|microphone|voice|host|guest|caller|me|headset|narrat\w*|commentary)\b/i;
export const isVoice = (s: Pick<AudioSource, "inputKind" | "name" | "kind">) =>
  s.kind ? s.kind === "voice" || s.kind === "guest" : VOICE_KIND.test(s.inputKind) || VOICE_NAME.test(s.name);
export interface Level {
  rms: number;
  peak: number;
}
export const levelOf = (r: Receipt | null, sourceId: string, track: TrackNo): Level | null => {
  const m = r?.measurements.find(
    (x) => x.sourceId === sourceId && x.track === track && x.signal === "present",
  );
  return m && m.rmsDbfs !== null && m.peakDbfs !== null ? { rms: m.rmsDbfs, peak: m.peakDbfs } : null;
};
export interface LevelAdvice {
  sourceId: string;
  otherId: string;
  gapDb: number;
  gainDb: number;
  limited: boolean;
}
/** How far a source can go up: OBS's range we allow, and the room left before its loudest moment would clip. */
export const gainRoom = (s: AudioSource, l: Level) =>
  Math.max(0, Math.floor(Math.min(GAIN_MAX, VOLUME_MAX_DB - (s.volumeDb ?? 0), HEADROOM_DB - l.peak)));
export function compareLevel(
  r: Receipt | null,
  s: AudioSource,
  sources: AudioSource[],
  track: TrackNo,
): LevelAdvice | null {
  const me = levelOf(r, s.id, track);
  if (!me || s.volumeDb === null) return null;
  const other = sources
    .flatMap((x) => {
      const l = x.id === s.id ? null : levelOf(r, x.id, track);
      return l ? [{ id: x.id, l }] : [];
    })
    .sort((a, b) => b.l.rms - a.l.rms)[0];
  if (!other) return null;
  const gapDb = other.l.rms - me.rms,
    want = Math.round(gapDb),
    room = gainRoom(s, me);
  return {
    sourceId: s.id,
    otherId: other.id,
    gapDb,
    gainDb: Math.max(0, Math.min(want, room)),
    limited: want > room,
  };
}
/** The quietest voice that is clearly under something else, if there is one. */
export const quietVoice = (r: Receipt | null, sources: AudioSource[], track: TrackNo) =>
  sources
    .filter(isVoice)
    .flatMap((s) => compareLevel(r, s, sources, track) ?? [])
    .filter((a) => a.gapDb >= QUIET_GAP_DB && a.gainDb >= 1)
    .sort((a, b) => b.gapDb - a.gapDb)[0] ?? null;
/** Which way a request asks a level to go, if it says. "Game drowns out Mic" names no direction for the source it starts with, so it doesn't count. */
export function aimOf(request: string): "up" | "down" | null {
  const t = request.toLowerCase(),
    sign = /(^|[\s(])([-+−])\s*\d+(?:\.\d+)?\s*(?:db|decibels?)\b/.exec(t);
  // "to −20 dB" is where to end up, not which way; a sign alone says which way.
  if (sign && !/\bto\s*[-+−]/.test(t)) return sign[2] === "+" ? "up" : "down";
  if (
    /\b((too|so|very|really) (loud|hot)|too much|turn (\w+ ){0,2}down|down by|quieter|softer|lower|less loud|reduce|clipping|distort\w*)\b/.test(
      t,
    )
  )
    return "down";
  if (
    /\b((too|so|very|really) (quiet|low|soft)|turn (\w+ ){0,2}up|up by|louder|boost|raise|can'?t hear|barely hear)\b/.test(
      t,
    )
  )
    return "up";
  return null;
}
/** A size in dB the request names, such as "down 6 dB". */
export function amountOf(request: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*(?:db|decibels?)\b/i.exec(request);
  return m ? Number(m[1]) : null;
}
/** Where a level control starts: the size asked for, or what was asked for, or else bringing a quiet source up to the other. */
export function startGain(
  a: LevelAdvice,
  aim: "up" | "down" | null,
  room: number,
  amount: number | null = null,
): number {
  const match = Math.round(a.gapDb);
  if (amount !== null && aim)
    return aim === "down" ? -Math.min(12, amount) : Math.max(0, Math.min(amount, room));
  if (aim === "down") return Math.max(-12, match <= -1 ? match : -3);
  if (aim === "up") return match >= 1 ? a.gainDb : Math.max(0, Math.min(3, Math.floor(room)));
  return a.gainDb;
}
