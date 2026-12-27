import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders } from "../_lib";

export async function GET(request: NextRequest) {
  const response = await fetch(`${API_URL}/api/restaurants${request.nextUrl.search}`, {
    headers: await bearerHeaders(),
    cache: "no-store"
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
