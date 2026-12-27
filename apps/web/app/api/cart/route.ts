import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders } from "../_lib";

export async function GET() {
  const response = await fetch(`${API_URL}/api/cart`, { headers: await bearerHeaders(), cache: "no-store" });
  return NextResponse.json(await response.json(), { status: response.status });
}

export async function POST(request: NextRequest) {
  const response = await fetch(`${API_URL}/api/cart/items`, {
    method: "POST",
    headers: await bearerHeaders(),
    body: await request.text()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}

export async function DELETE() {
  const response = await fetch(`${API_URL}/api/cart`, { method: "DELETE", headers: await bearerHeaders() });
  return NextResponse.json(await response.json(), { status: response.status });
}
