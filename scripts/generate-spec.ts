/** Writes the library spec and prompt that the server uses, so server code never imports React components. */
import { mkdirSync, writeFileSync } from "node:fs";
import { library } from "@/openui/library";
import { EXAMPLES, PREAMBLE, RULES } from "@/openui/prompt";
mkdirSync("src/openui/generated", { recursive: true });
const w = (f: string, v: unknown) =>
  writeFileSync(`src/openui/generated/${f}`, JSON.stringify(v, null, 1) + "\n");
w("spec.json", library.toSpec());
w("schema.json", library.toJSONSchema());
w("system-prompt.json", {
  prompt: library.prompt({ preamble: PREAMBLE, examples: EXAMPLES, additionalRules: RULES }),
});
console.log("components:", Object.keys(library.components).join(", "));
