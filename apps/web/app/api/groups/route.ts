import { NextRequest, NextResponse } from "next/server";
import { apiFetch, bearerHeaders, requireSession } from "../_lib";

export async function POST(request: NextRequest) {
  const rejected = requireSession(request);
  if (rejected) return rejected;
  const response = await apiFetch(`/api/groups`, { method: "POST", headers: await bearerHeaders() });
  return NextResponse.json(await response.json(), { status: response.status });
}
