import { z } from "zod/v4";
import { LIMITS, Snapshot, TRACKS, type AudioSource, type TrackNo } from "@/domain/schemas";
import { configHash } from "@/domain/hash";
import { DESKTOP_KINDS, MEDIA_KINDS, sourceId } from "./common";

/** Runs in the browser: the raw files are read locally and only the fields below are ever kept. */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export class ImportError extends Error {}

const num = z.number().optional().catch(undefined),
  flag = z.boolean().optional().catch(undefined);
const RawSource = z.object({
  name: z.string(),
  uuid: z.string().optional(),
  id: z.string(),
  mixers: num,
  volume: num,
  muted: flag,
  monitoring_type: num,
  enabled: flag,
  "push-to-talk": flag,
  "push-to-mute": flag,
  filters: z
    .array(z.object({ enabled: flag }))
    .optional()
    .catch(undefined),
  settings: z
    .object({
      items: z
        .array(z.object({ name: z.string(), source_uuid: z.string().optional(), visible: flag }))
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
});
type RawSource = z.infer<typeof RawSource>;
const Collection = z.object({
  name: z.string().optional(),
  sources: z.array(z.unknown()),
  groups: z.array(z.unknown()).optional(),
  current_program_scene: z.string().optional(),
  current_scene: z.string().optional(),
  version: z.number().optional(),
});
const GLOBAL_KEYS = [
  "DesktopAudioDevice1",
  "DesktopAudioDevice2",
  "AuxAudioDevice1",
  "AuxAudioDevice2",
  "AuxAudioDevice3",
  "AuxAudioDevice4",
];
const SILENT_KINDS =
  /^(scene|group|image_source|color_source|slideshow|text_|xcomposite|xshm|monitor_capture|display_capture)/;

export function parseIni(text: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = Object.create(null);
  let cur: Record<string, string> | null = null;
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === ";" || line[0] === "#") continue;
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) {
      cur = out[sec[1]!] ??= Object.create(null) as Record<string, string>;
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 1 || !cur)
      throw new ImportError(
        "That profile file isn't valid. Choose the basic.ini from your OBS profile folder.",
      );
    cur[line.slice(0, eq)] = line.slice(eq + 1);
  }
  return out;
}
const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new ImportError(
      "That file isn't valid JSON. Choose the .json file OBS exports from Scene Collection → Export.",
    );
  }
};

export function importSetup(sceneText: string, profileText?: string | null): Snapshot {
  if (sceneText.length > IMPORT_MAX_BYTES || (profileText?.length ?? 0) > IMPORT_MAX_BYTES)
    throw new ImportError("That file is too large to be an OBS setup.");
  const data = json(sceneText);
  if (data && typeof data === "object" && "schemaVersion" in data) return importSnapshot(data);
  const parsed = Collection.safeParse(data);
  if (!parsed.success)
    throw new ImportError("That JSON isn't an OBS scene collection. In OBS, use Scene Collection → Export.");
  const col = parsed.data,
    root = data as Record<string, unknown>;
  const read = (v: unknown) => {
    const r = RawSource.safeParse(v);
    return r.success ? [r.data] : [];
  };
  const all = [...col.sources, ...(col.groups ?? [])].flatMap(read),
    globals = GLOBAL_KEYS.flatMap((k) => read(root[k]));
  const sceneName = col.current_program_scene ?? col.current_scene;
  const find = (i: { name: string; source_uuid?: string }) =>
    all.find((s) => (i.source_uuid ? s.uuid === i.source_uuid : s.name === i.name));

  // Walk the program scene, including nested scenes and groups.
  const live = new Set<RawSource>(),
    seen = new Set<RawSource>();
  const walk = (s: RawSource | undefined) => {
    if (!s || seen.has(s)) return;
    seen.add(s);
    for (const i of s.settings?.items ?? [])
      if (i.visible !== false) {
        const c = find(i);
        if (c) {
          live.add(c);
          walk(c);
        }
      }
  };
  const scene = all.find((s) => s.id === "scene" && s.name === sceneName);
  walk(scene);

  const warnings: string[] = [],
    coverage = ["Read from exported files. OBS may have changed since."];
  const audio = [...globals, ...all.filter((s) => !SILENT_KINDS.test(s.id) && s.mixers !== 0)];
  if (!audio.length) throw new ImportError("No audio sources were found in that scene collection.");
  if (audio.length > LIMITS.sources)
    warnings.push(`Only the first ${LIMITS.sources} audio sources are shown.`);
  const ids = new Set<string>();
  const sources = audio.slice(0, LIMITS.sources).flatMap((s, n): AudioSource[] => {
    const id = s.uuid ? sourceId(s.uuid) : `src_import_${n + 1}`;
    if (ids.has(id)) return [];
    ids.add(id);
    const isGlobal = globals.includes(s),
      flags: string[] = [];
    if (DESKTOP_KINDS.test(s.id)) flags.push("desktop-capture");
    if (s.filters?.some((f) => f.enabled !== false)) flags.push("filtered");
    if (isGlobal) flags.push("global-device");
    if (MEDIA_KINDS.test(s.id)) flags.push("media");
    const ptt = s["push-to-talk"] || s["push-to-mute"];
    if (ptt) flags.push("push-to-talk");
    return [
      {
        id,
        name: s.name.slice(0, LIMITS.labelChars),
        inputKind: s.id.slice(0, 80),
        active: isGlobal ? "yes" : scene ? (live.has(s) ? "yes" : "no") : "unknown",
        muted: ptt ? null : (s.muted ?? null),
        volumeDb:
          s.volume === undefined
            ? null
            : s.volume <= 0
              ? -100
              : Math.max(-100, Math.round(200 * Math.log10(s.volume)) / 10),
        monitor: ({ 0: "off", 1: "only", 2: "both" } as const)[s.monitoring_type ?? -1] ?? "unknown",
        tracks: Object.fromEntries(
          TRACKS.map((t) => [t, s.mixers === undefined ? null : !!(s.mixers & (1 << (t - 1)))]),
        ) as AudioSource["tracks"],
        sceneMembership: live.has(s) && sceneName ? [sceneName] : [],
        flags,
      },
    ];
  });

  let recording: Snapshot["recording"] = {
    active: "unknown",
    mode: "unknown",
    selectedTracks: null,
    container: null,
  };
  let streamTrack: TrackNo | null = null,
    profile: string | undefined;
  if (profileText) {
    const ini = parseIni(profileText),
      adv = ini.AdvOut ?? {};
    if (!ini.Output && !ini.AdvOut && !ini.SimpleOutput)
      throw new ImportError(
        "That file doesn't look like an OBS profile. Choose the basic.ini from your profile folder.",
      );
    profile = ini.General?.Name?.slice(0, 80);
    const mode = ini.Output?.Mode,
      type = adv.RecType,
      ok = mode === "Advanced" && (type === "Standard" || type === undefined);
    const mask = adv.RecTracks === undefined ? NaN : Number(adv.RecTracks),
      st = Number(adv.TrackIndex);
    recording = {
      active: "unknown",
      mode: ok ? "standard-advanced" : "other",
      selectedTracks: ok && Number.isInteger(mask) ? TRACKS.filter((t) => mask & (1 << (t - 1))) : null,
      trackNames: Object.fromEntries(
        TRACKS.flatMap((t) =>
          adv[`Track${t}Name`] ? [[String(t), adv[`Track${t}Name`]!.slice(0, 80)]] : [],
        ),
      ),
      container: adv.RecFormat2 ?? null,
    };
    if (!ok)
      warnings.push(
        "Recording isn't in Advanced output with Standard recording, so track routing can't be predicted.",
      );
    if (st >= 1 && st <= 6) streamTrack = st as TrackNo;
  } else
    warnings.push(
      "No profile was added, so Cuegrade can't tell which tracks are recorded. Add your profile's basic.ini to check them.",
    );
  return finish({
    schemaVersion: 1,
    id: crypto.randomUUID(),
    mode: "imported",
    capturedAt: new Date().toISOString(),
    profile,
    scene: sceneName?.slice(0, 80),
    sources,
    recording,
    stream: { active: "unknown", configuredTrack: streamTrack },
    warnings,
    coverage,
  });
}
function importSnapshot(data: unknown): Snapshot {
  if ((data as { schemaVersion: unknown }).schemaVersion !== 1)
    throw new ImportError("This snapshot was made by a different version of Cuegrade and can't be opened.");
  const r = Snapshot.safeParse(data);
  if (!r.success) throw new ImportError("This Cuegrade snapshot is incomplete or damaged.");
  return finish({
    ...r.data,
    id: crypto.randomUUID(),
    mode: "imported",
    recording: { ...r.data.recording, active: "unknown" },
    stream: { ...r.data.stream, active: "unknown" },
  });
}
const finish = (s: Omit<Snapshot, "configHash">): Snapshot =>
  Snapshot.parse({ ...s, configHash: configHash(s) });
