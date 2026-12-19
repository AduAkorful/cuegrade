/** The hosted demo must never reach a model, even when a key is set on it by mistake. */
import { afterEach, describe, expect, it, vi } from "vitest";

const load = async (demo: string | undefined) => {
  vi.resetModules();
  vi.stubEnv("THESYS_API_KEY", "a-key-that-must-not-be-used");
  if (demo !== undefined) vi.stubEnv("NEXT_PUBLIC_CUEGRADE_DEMO", demo);
  return {
    provider: await import("@/server/provider"),
    caps: await import("../../app/api/capabilities/route"),
  };
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("hosted demo", () => {
  it("says no model is set up, and refuses to generate without calling out", async () => {
    const m = await load("1"),
      out = vi.spyOn(globalThis, "fetch");
    expect(m.provider.provider()).toBeNull();
    expect(await (await m.caps.GET()).json()).toEqual({ model: null });
    await expect(
      m.provider.streamProgram("make it warmer", new AbortController().signal),
    ).rejects.toMatchObject({
      code: "NO_PROVIDER",
    });
    expect(out).not.toHaveBeenCalled();
  });
  it("changes nothing when it isn't switched on", async () => {
    expect((await load(undefined)).provider.provider()?.key).toBe("a-key-that-must-not-be-used");
    expect((await load("0")).provider.provider()).not.toBeNull();
  });
});
