/** Puts the sandbox in its broken state, makes OBS write its files, then stores sanitised copies as import fixtures. */
import { readFileSync, writeFileSync } from "node:fs";
import OBSWebSocket from "obs-websocket-js";
import { SANDBOX_URL, sandboxPassword, setupScene } from "./setup-scene";
const base = ".obs-sandbox/home/.config/obs-studio/basic";
async function main() {
  const o = new OBSWebSocket();
  await o.connect(SANDBOX_URL, sandboxPassword());
  await setupScene(o);
  await o.call("CreateScene", { sceneName: "tmp-save" });
  await new Promise((r) => setTimeout(r, 500));
  await o.call("RemoveScene", { sceneName: "tmp-save" });
  await new Promise((r) => setTimeout(r, 1500));
  await o.disconnect();
  const j = JSON.parse(readFileSync(`${base}/scenes/Cuegrade_Test.json`, "utf8"));
  for (const s of j.sources)
    if (s.settings?.local_file) s.settings.local_file = `/media/${s.settings.local_file.split("/").pop()}`;
  writeFileSync("fixtures/obs/scene-collection.json", JSON.stringify(j, null, 1));
  writeFileSync(
    "fixtures/obs/basic.ini",
    readFileSync(`${base}/profiles/Cuegrade_Test/basic.ini`, "utf8")
      .replace(/^(RecFilePath|FFFilePath|FilePath)=.*$/gm, "$1=/recordings")
      .replace(/^CookieId=.*$/m, "CookieId=0"),
  );
  console.log(
    j.sources
      .map(
        (s: { name: string; mixers: number; monitoring_type: number }) =>
          `${s.name} mixers=${s.mixers} mon=${s.monitoring_type}`,
      )
      .join("\n"),
  );
}
main().then(() => process.exit(0));
