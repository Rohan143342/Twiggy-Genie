import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders, requireSession } from "../_lib";

export async function POST(request: NextRequest) {
  const rejected = requireSession(request);
  if (rejected) return rejected;
  const body = await request.json();
  const upstream = await fetch(`${API_URL}/api/agent/chat/stream`, {
    method: "POST",
    headers: await bearerHeaders(),
    body: JSON.stringify(body),
    cache: "no-store"
  });
  if (!upstream.ok) {
    const data = await upstream.json().catch(() => ({ code: "NETWORK_ERROR", reason: "The agent is unavailable.", safeAlternatives: ["Retry"] }));
    return NextResponse.json(data, { status: upstream.status });
  }
  return new NextResponse(upstream.body, {
    status: 200,
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      "x-content-type-options": "nosniff"
    }
  });
}
