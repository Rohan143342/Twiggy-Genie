import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders } from "../_lib";

export async function POST(request: NextRequest) {
  const response = await fetch(`${API_URL}/api/orders/preview`, {
    method: "POST",
    headers: await bearerHeaders(),
    body: await request.text()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
