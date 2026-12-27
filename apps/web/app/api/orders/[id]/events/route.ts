import { NextResponse } from "next/server";
import { API_URL, bearerHeaders } from "../../../_lib";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const upstream = await fetch(`${API_URL}/api/orders/${encodeURIComponent(id)}/events`, {
    headers: await bearerHeaders(),
    cache:"no-store"
  });
  if (!upstream.ok) return NextResponse.json(await upstream.json(), { status:upstream.status });
  return new NextResponse(upstream.body, {
    headers: { "content-type":"text/event-stream","cache-control":"no-cache,no-transform" }
  });
}
