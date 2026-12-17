/** A mock provider on localhost. These prove our handling of a provider, not that live generation works. */
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { streamProgram } from "@/server/provider";
let srv: Server, reply: (r: ServerResponse) => void, seen: { auth?: string; body: string };
const delta = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`;
beforeAll(async () => {
  srv = createServer((q, r) => {
    let b = "";
    q.on("data", (d) => (b += d));
    q.on("end", () => {
      seen = { auth: q.headers.authorization, body: b };
      reply(r);
    });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  vi.stubEnv("CUEGRADE_BASE_URL", `http://127.0.0.1:${(srv.address() as AddressInfo).port}`);
  vi.stubEnv("CUEGRADE_API_KEY", "mock-key");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(() => {
  vi.unstubAllEnvs();
  srv.closeAllConnections();
  srv.close();
});
const run = async () =>
  new Response((await streamProgram("goal", new AbortController().signal)).stream).text();
describe("provider stream (mock)", () => {
  it("joins chunks split mid-line and mid-character", async () => {
    reply = (r) => {
      const b = Buffer.from(delta('root = "é"') + delta(" end") + "data: [DONE]\n\n"),
        i = b.indexOf(0xc3) + 1;
      r.write(b.subarray(0, i));
      setTimeout(() => r.end(b.subarray(i)), 30);
    };
    expect(await run()).toBe('root = "é" end');
    expect(seen.auth).toBe("Bearer mock-key");
    expect(seen.body).not.toContain("mock-key");
  });
  it("treats a stream that just ends as cut off", async () => {
    reply = (r) => r.end(delta("root = "));
    await expect(run()).rejects.toThrow();
  });
  it("reports a limit sent inside a successful response", async () => {
    reply = (r) => r.end(`data: ${JSON.stringify({ error: { message: "secret", code: "429" } })}\n\n`);
    const e = await run().then(
      () => null,
      (x) => x,
    );
    expect(e.code).toBe("PROVIDER_LIMIT");
    expect(e.message).not.toContain("secret");
  });
  it("stops runaway output", async () => {
    reply = (r) => r.end(delta("x".repeat(25_000)) + "data: [DONE]\n\n");
    await expect(run()).rejects.toThrow();
  });
  it.each([
    [401, "PROVIDER_AUTH"],
    [429, "PROVIDER_LIMIT"],
    [500, "PROVIDER"],
  ])("maps %i without leaking the response", async (code, want) => {
    reply = (r) => {
      r.statusCode = code;
      r.end("secret detail");
    };
    const e = await run().then(
      () => null,
      (x) => x,
    );
    expect(e.code).toBe(want);
    expect(e.message).not.toContain("secret");
  });
});
