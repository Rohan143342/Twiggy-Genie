import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

const apiUrl = process.env.API_URL?.trim().replace(/\/+$/, "")
  || (process.env.NODE_ENV === "production" ? null : "http://localhost:3001");

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (!apiUrl) {
    return NextResponse.json({
      code: "BACKEND_NOT_CONFIGURED",
      reason: "The web deployment is missing API_URL. Set it to the public HTTPS origin of the Twiggy API, then redeploy.",
      safeAlternatives: ["Configure API_URL in the Vercel project environment"]
    }, { status: 503 });
  }

  try {
    return await fetch(`${apiUrl}${path}`, init);
  } catch {
    return NextResponse.json({
      code: "BACKEND_UNAVAILABLE",
      reason: "The Twiggy API could not be reached. Check API_URL and the API service health endpoint.",
      safeAlternatives: ["Verify API_URL and the API /health endpoint"]
    }, { status: 503 });
  }
}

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
  const allowed = new Set([
    request.nextUrl.origin,
    ...(process.env.UI_ORIGIN ?? "http://localhost:3000").split(",").map((v) => v.trim()).filter(Boolean)
  ]);
  if (!allowed.has(origin)) return NextResponse.json({ code: "FORBIDDEN", reason: "Cross-origin request rejected" }, { status: 403 });
  return null;
}

export function sessionCookie(token: string) {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.NODE_ENV === "production";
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
