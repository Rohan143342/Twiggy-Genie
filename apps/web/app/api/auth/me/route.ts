import { NextResponse } from "next/server";
import { API_URL, bearerHeaders } from "../../_lib";

export async function GET() {
  const response = await fetch(`${API_URL}/api/auth/me`, { headers: await bearerHeaders(), cache: "no-store" });
  const data = await response.json();
  return NextResponse.json(data, { status: response.status });
}
