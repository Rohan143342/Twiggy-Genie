import { NextRequest, NextResponse } from "next/server";
import { apiFetch, bearerHeaders, requireSession } from "../../_lib";

export async function GET(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const rejected = requireSession(request);
  if (rejected) return rejected;
  const { token } = await context.params;
  const response = await apiFetch(`/api/groups/${encodeURIComponent(token)}`, { headers: await bearerHeaders(), cache: "no-store" });
  return NextResponse.json(await response.json(), { status: response.status });
}
