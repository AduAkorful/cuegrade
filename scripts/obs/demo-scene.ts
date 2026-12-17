import OBSWebSocket from "obs-websocket-js";
import { SANDBOX_URL, sandboxPassword, setupScene } from "./setup-scene";

/** The broken interview, with every test sound looping so the level bars move while you record the demo. */
async function main() {
  const obs = new OBSWebSocket();
  await obs.connect(SANDBOX_URL, sandboxPassword());
  await setupScene(obs);
  for (const inputName of ["Host", "Guest", "Music", "Talkback"]) {
    await obs.call("SetInputSettings", { inputName, inputSettings: { looping: true }, overlay: true });
    await obs.call("TriggerMediaInputAction", {
      inputName,
      mediaAction: "OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART",
    });
  }
  console.log("Demo scene ready on", SANDBOX_URL);
  await obs.disconnect();
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
