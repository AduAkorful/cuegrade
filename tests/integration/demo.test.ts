/** The hosted demo answers with the AI like any other copy: the flag only changes wording. */
import { afterEach, describe, expect, it, vi } from "vitest";

const load = async (demo: string | undefined) => {
  vi.resetModules();
  vi.stubEnv("THESYS_API_KEY", "a-key");
  if (demo !== undefined) vi.stubEnv("NEXT_PUBLIC_CUEGRADE_DEMO", demo);
  return await import("@/server/provider");
};
afterEach(() => vi.unstubAllEnvs());

describe("hosted demo", () => {
  it("uses the key it was given, switched on or not", async () => {
    for (const d of ["1", "0", undefined]) expect((await load(d)).provider()?.key).toBe("a-key");
  });
  it("uses the model it was told to", async () => {
    vi.stubEnv("CUEGRADE_MODEL", "openai/gpt-6-luna");
    expect((await load("1")).provider()?.model).toBe("openai/gpt-6-luna");
  });
});
