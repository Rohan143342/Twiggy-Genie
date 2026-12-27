import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

export const API_URL = process.env.API_URL ?? "http://localhost:3001";

export async function bearerHeaders(): Promise<Record<string, string>> {
  const store = await cookies();
  const token = store.get("twiggy_session")?.value;
  return token
    ? { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", "content-type": "application/json" }
    : { "content-type": "application/json" };
}

export function requireSession(request: NextRequest): NextResponse | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;
  const allowed = (process.env.UI_ORIGIN ?? "http://localhost:3000").split(",").map((v) => v.trim());
  if (!allowed.includes(origin)) return NextResponse.json({ code: "FORBIDDEN", reason: "Cross-origin request rejected" }, { status: 403 });
  return null;
}

export function sessionCookie(token: string) {
  const secure = process.env.COOKIE_SECURE === "true";
  return {
    name: "twiggy_session",
    value: token,
    httpOnly: true,
    secure,
    sameSite: "strict" as const,
    path: "/",
    maxAge: 24 * 60 * 60
  };
}
