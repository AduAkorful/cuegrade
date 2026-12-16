import { AppError } from "@/domain/errors";

/** The only thing worth protecting here is the model key, so other websites can't spend it through a visitor's browser. */
export function sameOrigin(req: Request) {
  const o = req.headers.get("origin"),
    site = req.headers.get("sec-fetch-site");
  let host: string | null = null;
  try {
    host = o && new URL(o).host;
  } catch {
    /* not a URL */
  }
  if (!host || host !== req.headers.get("host") || (site && site !== "same-origin"))
    throw new AppError("FORBIDDEN", "Cross-site requests aren't allowed.", false, 403);
}
export const fail = (e: unknown) => {
  if (e instanceof AppError)
    return Response.json({ code: e.code, message: e.message, retriable: e.retriable }, { status: e.status });
  if (e && typeof e === "object" && "issues" in e)
    return Response.json(
      { code: "INVALID", message: "That request wasn't valid.", retriable: false },
      { status: 400 },
    );
  console.error("unexpected", e instanceof Error ? e.message : "error");
  return Response.json(
    { code: "INTERNAL", message: "Something went wrong. Try again.", retriable: true },
    { status: 500 },
  );
};
