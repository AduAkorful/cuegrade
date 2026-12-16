import { provider } from "@/server/provider";
export const dynamic = "force-dynamic";
/** Only says whether a model is set up. OBS never goes through this server. */
export async function GET() {
  const p = provider();
  return Response.json(
    { model: p ? { id: p.model, via: p.gateway ? "OpenUI Gateway" : "custom endpoint" } : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
