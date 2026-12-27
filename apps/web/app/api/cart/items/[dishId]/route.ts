import { NextRequest, NextResponse } from "next/server";
import { API_URL, bearerHeaders, requireSession } from "../../../_lib";

export async function PATCH(request: NextRequest, context: { params: Promise<{ dishId: string }> }) {
  const rejected = requireSession(request);
  if (rejected) return rejected;
  const { dishId } = await context.params;
  const response = await fetch(`${API_URL}/api/cart/items/${encodeURIComponent(dishId)}`, {
    method: "PATCH",
    headers: await bearerHeaders(),
    body: await request.text()
  });
  return NextResponse.json(await response.json(), { status: response.status });
}
