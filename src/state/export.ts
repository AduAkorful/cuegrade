import type { Mode, Receipt, Verdict } from "@/domain/schemas";
import { dB } from "./view";
export const MODE: Record<Mode, string> = {
  "live-obs": "Live OBS",
  imported: "Imported setup",
  fixture: "Sample",
};
export const VERDICT: Record<Verdict, string> = {
  pass: "Pass",
  fail: "Fail",
  unknown: "Unknown",
  "not-applicable": "Not checked",
};
const save = (name: string, type: string, text: string) => {
  const u = URL.createObjectURL(new Blob([text], { type })),
    a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
};
const base = (r: Receipt) =>
  `cuegrade-${
    r.contractTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "receipt"
  }-${r.createdAt.slice(0, 10)}`;
const cell = (s: string) => s.replace(/[\\|`*_[\]<>]/g, "\\$&").replace(/\s+/g, " ");
export function receiptMarkdown(r: Receipt): string {
  const name = (id: string) => cell(r.snapshot.sources.find((s) => s.id === id)?.name ?? id);
  return [
    `# ${cell(r.contractTitle)}`,
    "",
    `${MODE[r.mode]} check, ${r.createdAt}. ${r.durationSec.toFixed(1)} seconds recorded.`,
    r.mode === "fixture"
      ? "\n> Sample data: a recording captured earlier from a real OBS test setup, not from your OBS.\n"
      : "",
    "| Source | Track | Wanted | Result | Cue level | What happened |",
    "| --- | --- | --- | --- | --- | --- |",
    ...r.assertions.map((a) => {
      const c = r.checks.find((x) => x.assertionId === a.id),
        m = r.measurements.find((x) => x.sourceId === a.sourceId && x.track === a.track);
      return `| ${name(a.sourceId)} | ${a.track} | ${a.expectation === "present" ? "Heard" : "Silent"} | ${c ? VERDICT[c.verdict] : "Unknown"} | ${m ? dB(m.peakDbfs) : "n/a"} | ${cell(c?.explanation ?? "")} |`;
    }),
    "",
    "## What this doesn't prove",
    "",
    ...r.limitations.map((l) => `- ${cell(l)}`),
    "",
    "## Fingerprints",
    "",
    `- Recording SHA-256: \`${r.recordingHash}\``,
    `- Settings: \`${r.configHash}\``,
    `- Requirements: \`${r.contractHash}\``,
    `- Analyzer: ${r.analyzerVersion}, ${r.thresholdVersion}`,
    "",
  ].join("\n");
}
export const exportMarkdown = (r: Receipt) => save(`${base(r)}.md`, "text/markdown", receiptMarkdown(r));
export const exportJson = (r: Receipt) =>
  save(`${base(r)}.json`, "application/json", JSON.stringify(r, null, 2));
