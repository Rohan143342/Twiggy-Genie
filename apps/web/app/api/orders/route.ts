import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders } from "../_lib";

export async function GET() {
  const response = await fetch(`${API_URL}/api/orders`, { headers: await bearerHeaders(), cache: "no-store" });
  return NextResponse.json(await response.json(), { status: response.status });
}

export async function POST(request: NextRequest) {
  const response = await fetch(`${API_URL}/api/orders`, {
    method: "POST",
    headers: await bearerHeaders(),
    body: await request.text()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
