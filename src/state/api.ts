export interface Capabilities {
  model: { id: string; via: string } | null;
}
export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public retriable: boolean,
  ) {
    super(message);
  }
}
async function send(path: string, init?: RequestInit) {
  let r: Response;
  try {
    r = await fetch(path, init);
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("NETWORK", "Cuegrade’s server didn’t respond. Check your connection.", true);
  }
  if (r.ok) return r;
  let e = { code: "NETWORK", message: "Cuegrade’s server had a problem. Try again.", retriable: true };
  try {
    e = { ...e, ...(await r.json()) };
  } catch {
    /* keep the default */
  }
  throw new ApiError(e.code, e.message, e.retriable);
}
export const capabilities = async (): Promise<Capabilities> => (await send("/api/capabilities")).json();
export const generate = (body: unknown, signal: AbortSignal) =>
  send("/api/generate", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
