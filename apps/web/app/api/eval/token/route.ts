import { NextRequest } from "next/server";
import { apiFetch } from "../../_lib";

export async function POST(request: NextRequest) {
  return apiFetch("/api/eval/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: await request.text(),
    cache: "no-store"
  });
}
