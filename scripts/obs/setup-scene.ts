/** Builds the disposable Cuegrade test scene in the sandbox OBS. Refuses any other collection. */
import OBSWebSocket from "obs-websocket-js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
export const SANDBOX_URL = `ws://127.0.0.1:${process.env.OBS_PORT ?? 4466}`;
export const sandboxPassword = () => readFileSync(".obs-sandbox/password", "utf8").trim();
const T = (...on: number[]) => Object.fromEntries([1, 2, 3, 4, 5, 6].map((t) => [String(t), on.includes(t)]));
/** Scenario A+C: guest is monitor-only and missing from its ISO track; talkback leaks into the mix. */
export const BROKEN = {
  Host: { tracks: T(1, 2), monitor: "OBS_MONITORING_TYPE_NONE" },
  Guest: { tracks: T(1), monitor: "OBS_MONITORING_TYPE_MONITOR_ONLY" },
  Music: { tracks: T(1), monitor: "OBS_MONITORING_TYPE_NONE" },
  Talkback: { tracks: T(1), monitor: "OBS_MONITORING_TYPE_NONE" },
} as const;
export async function setupScene(obs: OBSWebSocket) {
  const { currentSceneCollectionName } = await obs.call("GetSceneCollectionList");
  if (currentSceneCollectionName !== "Cuegrade Test")
    throw new Error(`Refusing to touch collection "${currentSceneCollectionName}"`);
  const { scenes } = await obs.call("GetSceneList");
  const sceneName = "Interview";
  if (!scenes.some((s) => s.sceneName === sceneName)) await obs.call("CreateScene", { sceneName });
  await obs.call("SetCurrentProgramScene", { sceneName });
  const { inputs } = await obs.call("GetInputList");
  for (const [name, cfg] of Object.entries(BROKEN)) {
    const local_file = resolve(`fixtures/cues/${name.toLowerCase()}.wav`);
    if (inputs.some((i) => i.inputName === name))
      await obs.call("SetInputSettings", { inputName: name, inputSettings: { local_file }, overlay: true });
    else
      await obs.call("CreateInput", {
        sceneName,
        inputName: name,
        inputKind: "ffmpeg_source",
        sceneItemEnabled: true,
        inputSettings: {
          local_file,
          is_local_file: true,
          looping: false,
          restart_on_activate: false,
          close_when_inactive: false,
          hw_decode: false,
        },
      });
    for (const f of (await obs.call("GetSourceFilterList", { sourceName: name })).filters)
      await obs.call("RemoveSourceFilter", { sourceName: name, filterName: String(f.filterName) });
    await obs.call("SetInputAudioBalance", { inputName: name, inputAudioBalance: 0.5 });
    await obs.call("SetInputAudioSyncOffset", { inputName: name, inputAudioSyncOffset: 0 });
    await obs.call("SetInputMute", { inputName: name, inputMuted: false });
    await obs.call("SetInputVolume", { inputName: name, inputVolumeDb: 0 });
    await obs.call("SetInputAudioMonitorType", { inputName: name, monitorType: cfg.monitor });
    await obs.call("SetInputAudioTracks", { inputName: name, inputAudioTracks: cfg.tracks });
  }
}
if (process.argv[1]?.endsWith("setup-scene.ts")) {
  const obs = new OBSWebSocket();
  obs
    .connect(SANDBOX_URL, sandboxPassword())
    .then(() => setupScene(obs))
    .then(async () => {
      console.log("Test scene ready on", SANDBOX_URL);
      await obs.disconnect();
    })
    .catch((e) => {
      console.error(e.message);
      process.exit(1);
    });
}
