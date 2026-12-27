import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders } from "../../_lib";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const response = await fetch(`${API_URL}/api/orders/${encodeURIComponent(id)}`, { headers: await bearerHeaders(), cache:"no-store" });
  return NextResponse.json(await response.json(), { status: response.status });
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (request.nextUrl.pathname.endsWith("/cancel")) {
    const response = await fetch(`${API_URL}/api/orders/${encodeURIComponent(id)}/cancel`, { method:"POST", headers: await bearerHeaders() });
    return NextResponse.json(await response.json(), { status: response.status });
  }
  return NextResponse.json({ code:"INVALID_REQUEST",reason:"Unknown order action",safeAlternatives:[] }, { status:400 });
}
