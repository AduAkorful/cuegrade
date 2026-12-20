import OBSWebSocket, { EventSubscription } from "obs-websocket-js";
import {
  LIMITS,
  TRACKS,
  FilterKind,
  type AudioSource,
  type FilterState,
  type SourceFilter,
  type MonitorMode,
  type PatchOperation,
  type Snapshot,
  type Tone,
  type TrackMap,
  type TrackNo,
  type Tri,
} from "@/domain/schemas";
import { configHash, digest } from "@/domain/hash";
import { AppError } from "@/domain/errors";
import { DESKTOP_KINDS, MEDIA_KINDS, sourceId } from "./common";

type Any = Record<string, any>; // obs-websocket payloads are validated field by field below
const MON: Record<string, MonitorMode> = {
  OBS_MONITORING_TYPE_NONE: "off",
  OBS_MONITORING_TYPE_MONITOR_ONLY: "only",
  OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT: "both",
};
const MON_OUT = {
  off: "OBS_MONITORING_TYPE_NONE",
  only: "OBS_MONITORING_TYPE_MONITOR_ONLY",
  both: "OBS_MONITORING_TYPE_MONITOR_AND_OUTPUT",
  unknown: "",
} as const;
const AUDIO_CAP = 1 << 1; // OBS_SOURCE_AUDIO
const TONE_FILTER = "Cuegrade tone",
  TONE_KIND = "basic_eq_filter";
const cents = (v: number) => Math.round(v * 100) / 100; // OBS stores volume as a multiplier, so decibels come back with float noise
const toneOf = (f: Any | undefined): Tone | null =>
  f
    ? {
        low: cents(Number(f.filterSettings?.low ?? 0)),
        mid: cents(Number(f.filterSettings?.mid ?? 0)),
        high: cents(Number(f.filterSettings?.high ?? 0)),
        on: f.filterEnabled === true,
      }
    : null;
const ours = (list: unknown) =>
  (list as Any[] | undefined)?.find((f) => f.filterName === TONE_FILTER && f.filterKind === TONE_KIND);
const stateOf = (f: Any): FilterState => ({
  on: f.filterEnabled === true,
  settings: Object.fromEntries(
    Object.entries((f.filterSettings ?? {}) as Record<string, unknown>).filter(([, v]) =>
      ["number", "string", "boolean"].includes(typeof v),
    ),
  ) as FilterState["settings"],
});
const effectsOf = (list: unknown): SourceFilter[] =>
  ((list as Any[] | undefined) ?? [])
    .flatMap((f) => {
      const kind = FilterKind.safeParse(f.filterKind);
      return kind.success ? [{ name: String(f.filterName), kind: kind.data, ...stateOf(f) }] : [];
    })
    .slice(0, 32);
const bool = (v: unknown) => (typeof v === "boolean" ? v : null);
const REQUIRED = [
  "GetInputList",
  "GetInputMute",
  "GetInputVolume",
  "GetInputAudioMonitorType",
  "GetInputAudioTracks",
  "GetSourceActive",
  "SetInputMute",
  "SetInputAudioMonitorType",
  "SetInputAudioTracks",
  "SetInputVolume",
  "GetSourceFilterList",
  "CreateSourceFilter",
  "SetSourceFilterSettings",
  "SetSourceFilterEnabled",
  "RemoveSourceFilter",
  "GetInputAudioBalance",
  "SetInputAudioBalance",
  "GetInputAudioSyncOffset",
  "SetInputAudioSyncOffset",
  "GetProfileParameter",
  "GetRecordStatus",
  "GetStreamStatus",
  "GetOutputList",
];

export function checkLoopback(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new AppError("BAD_URL", "That isn't a valid address. Try ws://127.0.0.1:4455.");
  }
  if (
    u.protocol !== "ws:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) ||
    u.username ||
    u.password ||
    (u.pathname !== "/" && u.pathname !== "") ||
    u.search
  )
    throw new AppError("NOT_LOCAL", "Cuegrade only connects to OBS on this computer.");
  return `ws://${u.hostname === "localhost" ? "127.0.0.1" : u.hostname}:${u.port || 4455}`;
}

const timeout = <T>(p: Promise<T>, ms = 5000): Promise<T> =>
  Promise.race([
    p,
    new Promise<T>((_, rej) =>
      setTimeout(
        () => rej(new AppError("OBS_TIMEOUT", "OBS didn't answer in time.", true, 504)),
        ms,
      ).unref?.(),
    ),
  ]);

/** On a hosted page the browser asks before it lets the page reach this computer. Null where there is no such permission, or when running in Node. */
async function localPermission(): Promise<PermissionState | null> {
  if (typeof window === "undefined" || !navigator.permissions) return null;
  for (const name of ["loopback-network", "local-network-access"])
    try {
      return (await navigator.permissions.query({ name: name as PermissionName })).state;
    } catch {
      /* unknown name in this browser */
    }
  return null;
}
const CONNECT_MS = 6000,
  PROMPT_MS = 120_000;

export interface MeterSample {
  at: number;
  peaks: Map<string, number>;
}

export class LiveObs {
  readonly connectionId = crypto.randomUUID();
  private obs = new OBSWebSocket();
  connected = false;
  version = { obs: "", websocket: "", rpc: 0, platform: "" };
  /** Bumped whenever OBS reports a change that could alter the recording. */
  changes = 0;
  lastSnapshot: Snapshot | null = null;
  /** Adds the person's own labels to everything read from OBS. Never used for writing. */
  label: (s: Snapshot) => Snapshot = (s) => s;
  onMeters: ((m: MeterSample) => void) | null = null;
  /** Always on while connected, so the screen can show sound moving even when no check is running. */
  onLevels: ((m: MeterSample) => void) | null = null;
  onRecord: ((e: { state: string; path: string | null; at: number }) => void) | null = null;

  async connect(url: string, password: string) {
    const addr = checkLoopback(url);
    // While the browser's question is open the socket just waits, so give the person time to read it.
    const asked = (await localPermission()) === "prompt";
    try {
      const open = (ms: number) =>
        timeout(
          this.obs.connect(addr, password || undefined, {
            rpcVersion: 1,
            eventSubscriptions: EventSubscription.All | EventSubscription.InputVolumeMeters,
          }),
          ms,
        );
      // Chrome opens the socket before it asks, and it can be dead by the time the person clicks Allow. One fresh try then works.
      await open(asked ? PROMPT_MS : CONNECT_MS).catch(async (e) => {
        if (!asked || (e as { code?: number }).code! >= 4000 || (await localPermission()) !== "granted")
          throw e;
        await this.obs.disconnect().catch(() => {});
        await open(CONNECT_MS);
      });
    } catch (e) {
      const code = (e as { code?: number }).code;
      await this.obs.disconnect().catch(() => {});
      if (code === 4009 || code === 4008)
        throw new AppError(
          "AUTH_FAILED",
          password
            ? "OBS rejected that password. Copy it from Tools → WebSocket Server Settings → Show Connect Info."
            : "OBS asks for a password. Copy it from Tools → WebSocket Server Settings → Show Connect Info.",
          true,
          401,
        );
      if (code === 4010)
        throw new AppError(
          "VERSION",
          "This OBS uses an unsupported WebSocket version. Update to OBS 30 or later.",
          false,
        );
      const now = await localPermission();
      if (now === "denied")
        throw new AppError(
          "BROWSER_BLOCKED",
          "Your browser blocked Cuegrade from reaching OBS. Open the site settings beside the address, allow access to apps on this device, then connect again.",
          true,
          403,
        );
      if (asked && now === "prompt")
        throw new AppError(
          "UNREACHABLE",
          "Couldn't reach OBS. If your browser asked about other apps on this device, choose Allow. Otherwise check that OBS is open and its WebSocket server is enabled on this port.",
          true,
          502,
        );
      throw new AppError(
        "UNREACHABLE",
        "Couldn't reach OBS. Check that it's open and its WebSocket server is enabled on this port.",
        true,
        502,
      );
    }
    this.connected = true;
    const v = (await this.call("GetVersion")) as Any;
    this.version = {
      obs: String(v.obsVersion),
      websocket: String(v.obsWebSocketVersion),
      rpc: Number(v.rpcVersion),
      platform: String(v.platformDescription ?? ""),
    };
    const missing = REQUIRED.filter((r) => !(v.availableRequests as string[]).includes(r));
    if (missing.length) {
      await this.disconnect();
      throw new AppError(
        "VERSION",
        `This OBS is missing features Cuegrade needs (${missing.slice(0, 3).join(", ")}). Update to OBS 30 or later.`,
      );
    }
    const bump = () => {
      this.changes++;
    };
    for (const ev of [
      "InputMuteStateChanged",
      "InputVolumeChanged",
      "InputAudioTracksChanged",
      "InputAudioMonitorTypeChanged",
      "InputCreated",
      "InputRemoved",
      "InputNameChanged",
      "InputSettingsChanged",
      "CurrentProgramSceneChanged",
      "SceneItemEnableStateChanged",
      "CurrentProfileChanged",
      "CurrentSceneCollectionChanged",
      "SourceFilterEnableStateChanged",
      "SourceFilterCreated",
      "SourceFilterRemoved",
      "SourceFilterSettingsChanged",
      "StreamStateChanged",
    ] as const)
      this.obs.on(ev, bump);
    this.obs.on("RecordStateChanged", (e) => {
      bump();
      this.onRecord?.({ state: e.outputState, path: e.outputPath ?? null, at: performance.now() });
    });
    this.obs.on("InputVolumeMeters", (e) => {
      if (!this.onMeters && !this.onLevels) return;
      const peaks = new Map<string, number>();
      for (const i of e.inputs as Any[])
        peaks.set(
          String(i.inputUuid ?? i.inputName),
          Math.max(0, ...((i.inputLevelsMul ?? []) as number[][]).map((c) => c[1] ?? 0)),
        );
      const sample = { at: performance.now(), peaks };
      this.onMeters?.(sample);
      this.onLevels?.(sample);
    });
    this.obs.on("ConnectionClosed", () => {
      this.connected = false;
    });
  }
  async disconnect() {
    this.connected = false;
    await this.obs.disconnect().catch(() => {});
  }

  /** Internal allowlist is the set of literal call sites in this file; nothing user- or model-supplied names a request. */
  private call(req: string, data?: Any): Promise<unknown> {
    if (!this.connected)
      return Promise.reject(new AppError("DISCONNECTED", "OBS is no longer connected.", true, 409));
    return timeout(this.obs.call(req as never, data as never));
  }
  private attempt = async (req: string, data?: Any): Promise<Any | null> => {
    try {
      return (await this.call(req, data)) as Any;
    } catch (e) {
      if (e instanceof AppError) throw e;
      return null;
    }
  };
  private param = async (c: string, n: string) => {
    const r = await this.attempt("GetProfileParameter", { parameterCategory: c, parameterName: n });
    return (r?.parameterValue ?? r?.defaultParameterValue ?? null) as string | null;
  };

  async snapshot(): Promise<Snapshot> {
    const before = this.changes;
    const [inputs, scene, profiles, specials, rec, stream] = await Promise.all([
      this.attempt("GetInputList"),
      this.attempt("GetCurrentProgramScene"),
      this.attempt("GetProfileList"),
      this.attempt("GetSpecialInputs"),
      this.attempt("GetRecordStatus"),
      this.attempt("GetStreamStatus"),
    ]);
    if (!inputs) throw new AppError("OBS_READ", "OBS didn't return its sources.", true);
    const warnings: string[] = [],
      coverage: string[] = [];
    const audio = (inputs.inputs as Any[]).filter(
      (i) => typeof i.inputKindCaps !== "number" || i.inputKindCaps & AUDIO_CAP,
    );
    if (audio.length > LIMITS.sources)
      warnings.push(`Only the first ${LIMITS.sources} audio sources are shown.`);
    const globals = new Set(Object.values(specials ?? {}).filter(Boolean));
    const sceneName = scene ? String(scene.sceneName ?? scene.currentProgramSceneName) : undefined;
    const sources: AudioSource[] = [];
    for (const i of audio.slice(0, LIMITS.sources)) {
      const at = { inputUuid: i.inputUuid };
      const [mute, vol, mon, trk, act, filters, balance, sync] = await Promise.all([
        this.attempt("GetInputMute", at),
        this.attempt("GetInputVolume", at),
        this.attempt("GetInputAudioMonitorType", at),
        this.attempt("GetInputAudioTracks", at),
        this.attempt("GetSourceActive", { sourceUuid: i.inputUuid }),
        this.attempt("GetSourceFilterList", { sourceUuid: i.inputUuid }),
        this.attempt("GetInputAudioBalance", at),
        this.attempt("GetInputAudioSyncOffset", at),
      ]);
      if (!mute && !vol && !trk) continue; // video-only input
      const flags: string[] = [];
      if (DESKTOP_KINDS.test(String(i.inputKind))) flags.push("desktop-capture");
      if ((filters?.filters as Any[] | undefined)?.some((f) => f.filterEnabled)) flags.push("filtered");
      if (globals.has(i.inputName)) flags.push("global-device");
      if (MEDIA_KINDS.test(String(i.inputKind))) flags.push("media");
      const active: Tri = act === null ? "unknown" : act.videoActive ? "yes" : "no";
      sources.push({
        id: sourceId(String(i.inputUuid)),
        obsUuid: String(i.inputUuid),
        name: String(i.inputName).slice(0, LIMITS.labelChars),
        inputKind: String(i.unversionedInputKind ?? i.inputKind),
        active,
        muted: bool(mute?.inputMuted),
        volumeDb: typeof vol?.inputVolumeDb === "number" ? Math.max(-100, cents(vol.inputVolumeDb)) : null,
        monitor: MON[String(mon?.monitorType)] ?? "unknown",
        tracks: Object.fromEntries(
          TRACKS.map((t) => [t, bool(trk?.inputAudioTracks?.[String(t)])]),
        ) as unknown as TrackMap,
        ...(filters ? { tone: toneOf(ours(filters.filters)), effects: effectsOf(filters.filters) } : {}),
        balance: typeof balance?.inputAudioBalance === "number" ? cents(balance.inputAudioBalance) : null,
        sync: typeof sync?.inputAudioSyncOffset === "number" ? sync.inputAudioSyncOffset : null,
        sceneMembership: active === "yes" && sceneName ? [sceneName] : [],
        flags,
      });
    }
    const [mode, recType, mask, fmt, streamTrack, ...names] = await Promise.all([
      this.param("Output", "Mode"),
      this.param("AdvOut", "RecType"),
      this.param("AdvOut", "RecTracks"),
      this.param("AdvOut", "RecFormat2"),
      this.param("AdvOut", "TrackIndex"),
      ...TRACKS.map((t) => this.param("AdvOut", `Track${t}Name`)),
    ]);
    const advanced = mode === "Advanced" && recType === "Standard";
    if (!advanced)
      warnings.push(
        mode === null
          ? "The recording mode couldn't be read."
          : "Recording isn't in Advanced output with Standard recording, so track routing can't be predicted.",
      );
    const m = mask === null ? NaN : Number(mask);
    const selected = advanced && Number.isInteger(m) ? TRACKS.filter((t) => m & (1 << (t - 1))) : null;
    if (sources.some((s) => s.flags.includes("filtered")))
      coverage.push("Filters can change or gate a signal. Only a recording shows their effect.");
    if (sources.some((s) => s.flags.includes("desktop-capture")))
      coverage.push("Desktop capture can pick up other sources indirectly.");
    const st = Number(streamTrack);
    const partial: Omit<Snapshot, "configHash"> = {
      schemaVersion: 1,
      id: crypto.randomUUID(),
      mode: "live-obs",
      capturedAt: new Date().toISOString(),
      obsVersion: this.version.obs,
      rpcVersion: this.version.rpc,
      profile: profiles?.currentProfileName,
      scene: sceneName,
      sources,
      recording: {
        active: rec ? (rec.outputActive ? "yes" : "no") : "unknown",
        mode: advanced ? "standard-advanced" : mode === null ? "unknown" : "other",
        selectedTracks: selected as TrackNo[] | null,
        trackNames: Object.fromEntries(names.flatMap((n, i) => (n ? [[String(i + 1), n]] : []))),
        container: fmt,
      },
      stream: {
        active: stream ? (stream.outputActive ? "yes" : "no") : "unknown",
        configuredTrack: st >= 1 && st <= 6 ? (st as TrackNo) : null,
      },
      warnings,
      coverage,
    };
    const snap = this.label({ ...partial, configHash: configHash(partial) });
    if (this.changes !== before && this.connected) return this.snapshot(); // settings moved while reading
    this.lastSnapshot = snap;
    return snap;
  }

  /** Throws unless OBS is verifiably idle: an unknown state blocks just like an active one. */
  async assertIdle() {
    const [rec, stream, outs] = await Promise.all([
      this.attempt("GetRecordStatus"),
      this.attempt("GetStreamStatus"),
      this.attempt("GetOutputList"),
    ]);
    if (!rec || !stream || !outs)
      throw new AppError(
        "OUTPUT_UNKNOWN",
        "OBS didn't confirm whether it's recording or streaming, so nothing was changed.",
        true,
        409,
      );
    if (stream.outputActive || stream.outputReconnecting)
      throw new AppError(
        "OUTPUT_ACTIVE",
        "OBS is streaming. Stop the stream before making changes.",
        true,
        409,
      );
    if (rec.outputActive || rec.outputPaused)
      throw new AppError(
        "OUTPUT_ACTIVE",
        "OBS is recording. Stop the recording before making changes.",
        true,
        409,
      );
    if ((outs.outputs as Any[]).some((o) => o.outputActive))
      throw new AppError(
        "OUTPUT_ACTIVE",
        "An OBS output is running. Stop it before making changes.",
        true,
        409,
      );
  }

  private uuidOf(snap: Snapshot, id: string) {
    const u = snap.sources.find((s) => s.id === id)?.obsUuid;
    if (!u)
      throw new AppError("SOURCE_MISSING", "A source in this change no longer exists in OBS.", false, 409);
    return u;
  }
  private async write(uuid: string, op: PatchOperation, to: "before" | "after") {
    if (op.field === "muted") await this.call("SetInputMute", { inputUuid: uuid, inputMuted: op[to] });
    else if (op.field === "monitor")
      await this.call("SetInputAudioMonitorType", { inputUuid: uuid, monitorType: MON_OUT[op[to]] });
    else if (op.field === "volume")
      await this.call("SetInputVolume", { inputUuid: uuid, inputVolumeDb: op[to] });
    else if (op.field === "tone") await this.writeTone(uuid, op[to]);
    else if (op.field === "filter") await this.writeFilter(uuid, op, op[to]);
    else if (op.field === "balance")
      await this.call("SetInputAudioBalance", { inputUuid: uuid, inputAudioBalance: op[to] });
    else if (op.field === "sync")
      await this.call("SetInputAudioSyncOffset", { inputUuid: uuid, inputAudioSyncOffset: op[to] });
    else
      await this.call("SetInputAudioTracks", {
        inputUuid: uuid,
        inputAudioTracks: Object.fromEntries(TRACKS.map((t) => [String(t), op[to][t] === true])),
      });
  }
  private async filter(uuid: string, name: string, kind: string): Promise<Any | undefined> {
    const list = ((await this.call("GetSourceFilterList", { sourceUuid: uuid })) as Any).filters as Any[];
    return list.find((f) => f.filterName === name && f.filterKind === kind);
  }
  private async writeFilter(uuid: string, op: { name: string; kind: string }, state: FilterState | null) {
    const at = { sourceUuid: uuid, filterName: op.name },
      have = await this.filter(uuid, op.name, op.kind);
    if (!state) {
      if (have) await this.call("RemoveSourceFilter", at);
      return;
    }
    if (have)
      await this.call("SetSourceFilterSettings", { ...at, filterSettings: state.settings, overlay: false });
    else
      await this.call("CreateSourceFilter", { ...at, filterKind: op.kind, filterSettings: state.settings });
    await this.call("SetSourceFilterEnabled", { ...at, filterEnabled: state.on });
  }
  private async writeTone(uuid: string, tone: Tone | null) {
    const at = { sourceUuid: uuid, filterName: TONE_FILTER },
      have = ours(((await this.call("GetSourceFilterList", { sourceUuid: uuid })) as Any).filters);
    if (!tone) {
      if (have) await this.call("RemoveSourceFilter", at);
      return;
    }
    const filterSettings = { low: tone.low, mid: tone.mid, high: tone.high };
    if (have) await this.call("SetSourceFilterSettings", { ...at, filterSettings, overlay: true });
    else await this.call("CreateSourceFilter", { ...at, filterKind: TONE_KIND, filterSettings });
    await this.call("SetSourceFilterEnabled", { ...at, filterEnabled: tone.on });
  }
  private async read(uuid: string, op: PatchOperation): Promise<unknown> {
    const field = op.field;
    if (op.field === "filter") {
      const f = await this.filter(uuid, op.name, op.kind);
      return f ? stateOf(f) : null;
    }
    if (field === "balance")
      return cents(((await this.call("GetInputAudioBalance", { inputUuid: uuid })) as Any).inputAudioBalance);
    if (field === "sync")
      return ((await this.call("GetInputAudioSyncOffset", { inputUuid: uuid })) as Any).inputAudioSyncOffset;
    if (field === "muted")
      return bool(((await this.call("GetInputMute", { inputUuid: uuid })) as Any).inputMuted);
    if (field === "monitor")
      return (
        MON[((await this.call("GetInputAudioMonitorType", { inputUuid: uuid })) as Any).monitorType] ??
        "unknown"
      );
    if (field === "volume")
      return cents(((await this.call("GetInputVolume", { inputUuid: uuid })) as Any).inputVolumeDb);
    if (field === "tone")
      return toneOf(ours(((await this.call("GetSourceFilterList", { sourceUuid: uuid })) as Any).filters));
    const t = ((await this.call("GetInputAudioTracks", { inputUuid: uuid })) as Any).inputAudioTracks as Any;
    return Object.fromEntries(TRACKS.map((n) => [n, bool(t?.[String(n)])]));
  }

  /**
   * Writes `to` values one at a time with readback. On any failure, restores what this call wrote,
   * but only where OBS still holds our value, so someone else's change is never overwritten.
   */
  async writeOperations(ops: PatchOperation[], direction: "apply" | "undo") {
    const snap = this.lastSnapshot;
    if (!snap) throw new AppError("NO_SNAPSHOT", "Refresh the OBS settings first.", true, 409);
    const to = direction === "apply" ? "after" : "before",
      from = direction === "apply" ? "before" : "after";
    const list = direction === "apply" ? ops : [...ops].reverse();
    for (const op of list)
      if (digest(await this.read(this.uuidOf(snap, op.sourceId), op)) !== digest(op[from]))
        throw new AppError(
          "CONFLICT",
          "A setting changed in OBS since this was prepared. Nothing was written. Refresh and review again.",
          true,
          409,
        );
    const done: PatchOperation[] = [],
      results: { sourceId: string; field: string; ok: boolean; restored?: boolean }[] = [],
      tried: PatchOperation[] = [];
    for (const op of list) {
      const uuid = this.uuidOf(snap, op.sourceId);
      let ok = false;
      try {
        await this.assertIdle();
        await this.write(uuid, op, to);
        ok = digest(await this.read(uuid, op)) === digest(op[to]);
      } catch {
        ok = false;
      }
      results.push({ sourceId: op.sourceId, field: op.field, ok });
      tried.push(op);
      if (ok) {
        done.push(op);
        continue;
      }
      for (const d of [...done, op].reverse()) {
        const r = results[tried.indexOf(d)]!;
        try {
          await this.assertIdle();
          const u = this.uuidOf(snap, d.sourceId),
            now = digest(await this.read(u, d));
          if (now === digest(d[to])) await this.write(u, d, from);
          r.restored = digest(await this.read(u, d)) === digest(d[from]);
        } catch {
          r.restored = false;
        }
      }
      return { ok: false, results, snapshot: await this.snapshot().catch(() => null) };
    }
    return { ok: true, results, snapshot: await this.snapshot() };
  }

  // ── Rehearsal primitives ─────────────────────────────────────────────
  startRecord = () => this.call("StartRecord");
  stopRecord = async () => String(((await this.call("StopRecord")) as Any).outputPath);
  recordActive = async () => (await this.attempt("GetRecordStatus"))?.outputActive as boolean | undefined;
  recordDirectory = async () =>
    ((await this.attempt("GetRecordDirectory"))?.recordDirectory ?? null) as string | null;
  async media(id: string, action: "RESTART" | "STOP") {
    await this.call("TriggerMediaInputAction", {
      inputUuid: this.uuidOf(this.lastSnapshot!, id),
      mediaAction: `OBS_WEBSOCKET_MEDIA_INPUT_ACTION_${action}`,
    });
  }
  async mediaState(id: string) {
    const r = await this.attempt("GetMediaInputStatus", { inputUuid: this.uuidOf(this.lastSnapshot!, id) });
    return {
      state: String(r?.mediaState ?? ""),
      durationMs: typeof r?.mediaDuration === "number" ? (r.mediaDuration as number) : null,
    };
  }
}
