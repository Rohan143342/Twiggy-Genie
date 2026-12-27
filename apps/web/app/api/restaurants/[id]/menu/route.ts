import { NextRequest, NextResponse } from "next/server";
import { apiFetch, bearerHeaders } from "../../../_lib";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const response = await apiFetch(`/api/restaurants/${id}/menu${request.nextUrl.search}`, {
    headers: await bearerHeaders(),
    cache: "no-store"
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
