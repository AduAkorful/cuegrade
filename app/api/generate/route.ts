import { GenRequest } from "@/openui/context";
import { userMessage } from "@/openui/prompt";
import { AppError } from "@/domain/errors";
import { fail, sameOrigin } from "@/server/gate";
import { streamProgram } from "@/server/provider";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

// Per-instance limiter: enough to stop one visitor draining the key; hosted deployments should also set a provider budget.
const hits = new Map<string, number[]>();
let total: number[] = [];
function limit(req: Request) {
  const now = Date.now(),
    ip =
      req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const mine = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  total = total.filter((t) => now - t < 60_000);
  if (mine.length >= 12 || total.length >= 60)
    throw new AppError("RATE_LIMIT", "That’s a lot of requests. Wait a minute, then try again.", true, 429);
  mine.push(now);
  total.push(now);
  hits.set(ip, mine);
  if (hits.size > 5000) hits.clear();
}
export async function POST(req: Request) {
  try {
    sameOrigin(req);
    const text = await req.text();
    if (text.length > 80_000)
      throw new AppError("TOO_LARGE", "That setup is too large to generate from.", false, 413);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new AppError("INVALID", "That request wasn't valid.");
    }
    const b = GenRequest.parse(raw);
    limit(req); // parse() also strips every field that isn't on the allowlist
    const { stream, model } = await streamProgram(userMessage(b.intent, b.context, b.repair), req.signal);
    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
        "X-Cuegrade-Model": model,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
