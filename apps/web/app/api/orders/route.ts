import { NextRequest, NextResponse } from "next/server";
import { apiFetch, bearerHeaders } from "../_lib";

export async function GET() {
  const response = await apiFetch(`/api/orders`, { headers: await bearerHeaders(), cache: "no-store" });
  return NextResponse.json(await response.json(), { status: response.status });
}

export async function POST(request: NextRequest) {
  const response = await apiFetch(`/api/orders`, {
    method: "POST",
    headers: await bearerHeaders(),
    body: await request.text()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
