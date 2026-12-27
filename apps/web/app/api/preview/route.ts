import { NextRequest, NextResponse } from "next/server";
import { apiFetch, bearerHeaders } from "../_lib";

export async function POST(request: NextRequest) {
  const response = await apiFetch(`/api/orders/preview`, {
    method: "POST",
    headers: await bearerHeaders(),
    body: await request.text()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
