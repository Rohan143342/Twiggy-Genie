import { NextResponse } from "next/server";
import { apiFetch, bearerHeaders } from "../../../_lib";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const response = await apiFetch(`/api/orders/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    headers: await bearerHeaders()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
