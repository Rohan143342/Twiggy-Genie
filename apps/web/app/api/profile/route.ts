import { NextRequest, NextResponse } from "next/server";
import { apiFetch, bearerHeaders } from "../_lib";

export async function PATCH(request: NextRequest) {
  const response = await apiFetch(`/api/auth/profile`, {
    method: "PATCH",
    headers: await bearerHeaders(),
    body: await request.text()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
