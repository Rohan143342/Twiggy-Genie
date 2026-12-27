import { NextRequest } from "next/server";
import { apiFetch } from "../api/_lib";

export async function POST(request: NextRequest) {
  return apiFetch("/mcp", {
    method: "POST",
    headers: {
      authorization: request.headers.get("authorization") ?? "",
      accept: request.headers.get("accept") ?? "application/json, text/event-stream",
      "content-type": "application/json"
    },
    body: await request.text(),
    cache: "no-store"
  });
}
