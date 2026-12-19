import { generateSystemPrompt } from "@openuidev/lang-core";
import { AppError } from "@/domain/errors";
import { DEMO } from "@/demo";
import { EXAMPLES, PREAMBLE, RULES } from "@/openui/prompt";
import spec from "@/openui/generated/spec.json";
import fullPrompt from "@/openui/generated/system-prompt.json";

const GATEWAY = "https://api.thesys.dev/v1";
export function provider() {
  // The public demo never calls a model, even if a key was set on it by mistake.
  if (DEMO) return null;
  const custom = process.env.CUEGRADE_BASE_URL,
    key = custom ? process.env.CUEGRADE_API_KEY : process.env.THESYS_API_KEY;
  if (!key) return null;
  return {
    base: (custom ?? GATEWAY).replace(/\/$/, ""),
    key,
    model: process.env.CUEGRADE_MODEL ?? "openai/gpt-6.2-sol",
    gateway: !custom,
  };
}
let gatewayPrompt: string | null = null;
const systemPrompt = (gateway: boolean) =>
  gateway
    ? (gatewayPrompt ??= generateSystemPrompt({
        cloud: true,
        library: spec as never,
        promptOptions: { preamble: PREAMBLE, examples: EXAMPLES, additionalRules: RULES },
      }))
    : fullPrompt.prompt;

const limited = () =>
  new AppError("PROVIDER_LIMIT", "The AI’s request limit was reached. Try again later.", true, 429);

/** Streams plain OpenUI Lang text. Aborts if the provider stalls or the client goes away. */
export async function streamProgram(
  message: string,
  signal: AbortSignal,
): Promise<{ stream: ReadableStream<Uint8Array>; model: string }> {
  const p = provider();
  if (!p)
    throw new AppError(
      "NO_PROVIDER",
      "Live generation isn't set up. Add an OpenUI key to generate new workspaces.",
      false,
      503,
    );
  const ac = new AbortController(),
    stop = () => ac.abort();
  signal.addEventListener("abort", stop, { once: true });
  let timer = setTimeout(stop, 45_000);
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(stop, 45_000);
  };
  const end = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  };
  let res: Response;
  try {
    res = await fetch(`${p.base}/chat/completions`, {
      method: "POST",
      redirect: "error",
      signal: ac.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.key}` },
      body: JSON.stringify({
        model: p.model,
        stream: true,
        // Left alone, some models think silently for 30 s or more over a few lines of OpenUI Lang.
        ...(p.gateway && { reasoning_effort: "low" }),
        messages: [
          { role: "system", content: systemPrompt(p.gateway) },
          { role: "user", content: message },
        ],
      }),
    });
  } catch {
    end();
    throw new AppError("PROVIDER", "The generation service didn't respond. Try again.", true, 502);
  }
  if (!res.ok || !res.body) {
    end();
    console.error("provider status", res.status);
    await res.body?.cancel();
    throw res.status === 401 || res.status === 403
      ? new AppError("PROVIDER_AUTH", "The OpenUI key was rejected. Check it in .env.local.", false, 502)
      : res.status === 429
        ? limited()
        : new AppError("PROVIDER", "The generation service had a problem. Try again.", true, 502);
  }
  const reader = res.body.getReader(),
    dec = new TextDecoder(),
    enc = new TextEncoder();
  let size = 0;
  async function* pieces() {
    let buf = "",
      finished = false;
    for (;;) {
      const { done, value } = await reader.read();
      touch();
      if (done) {
        if (finished) return;
        throw new Error("cut off");
      }
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop()!;
      let text = "";
      for (const l of lines) {
        if (!l.startsWith("data:")) continue;
        const d = l.slice(5).trim();
        if (d === "[DONE]") {
          finished = true;
          continue;
        }
        let j: {
          error?: { code?: unknown };
          choices?: { delta?: { content?: string }; finish_reason?: string | null }[];
        };
        try {
          j = JSON.parse(d);
        } catch {
          continue;
        }
        // The gateway reports a used-up allowance inside a successful response.
        if (j.error) throw String(j.error.code) === "429" ? limited() : new Error("provider error");
        text += j.choices?.[0]?.delta?.content ?? "";
        if (j.choices?.[0]?.finish_reason === "stop") finished = true;
      }
      if (text) {
        size += text.length;
        if (size > 24_000) throw new Error("too long");
        yield enc.encode(text);
      }
    }
  }
  const it = pieces(),
    fail = (e: unknown) => {
      end();
      ac.abort();
      return e;
    };
  // Waiting for the first piece lets an early error reach the person as what it is, not as a broken connection.
  let next: IteratorResult<Uint8Array> | null;
  try {
    next = await it.next();
  } catch (e) {
    throw fail(
      e instanceof AppError
        ? e
        : new AppError("PROVIDER", "The generation service had a problem. Try again.", true, 502),
    );
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const r = next ?? (await it.next());
        next = null;
        if (r.done) {
          end();
          c.close();
        } else c.enqueue(r.value);
      } catch (e) {
        c.error(fail(e));
      }
    },
    cancel() {
      fail(null);
    },
  });
  return { stream, model: p.model };
}
