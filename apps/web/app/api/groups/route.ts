import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders, requireSession } from "../_lib";

export async function POST(request: NextRequest) {
  const rejected = requireSession(request);
  if (rejected) return rejected;
  const response = await fetch(`${API_URL}/api/groups`, { method: "POST", headers: await bearerHeaders() });
  return NextResponse.json(await response.json(), { status: response.status });
}
