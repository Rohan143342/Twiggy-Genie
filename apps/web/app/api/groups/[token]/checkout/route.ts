import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders, requireSession } from "../../../_lib";

export async function POST(request: NextRequest, context: { params: Promise<{ token: string }> }) {
  const rejected = requireSession(request);
  if (rejected) return rejected;
  const { token } = await context.params;
  const response = await fetch(`${API_URL}/api/groups/${encodeURIComponent(token)}/checkout`, { method: "POST", headers: await bearerHeaders() });
  return NextResponse.json(await response.json(), { status: response.status });
}
