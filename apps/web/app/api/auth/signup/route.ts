import { NextRequest, NextResponse } from "next/server";
import { API_URL, requireSession, sessionCookie } from "../../_lib";

export async function POST(request: NextRequest) {
  const rejected = requireSession(request);
  if (rejected) return rejected;
  const body = await request.json();
  const response = await fetch(`${API_URL}/api/auth/signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) return NextResponse.json(data, { status: response.status });
  const next = NextResponse.json({ authenticated: true });
  next.cookies.set(sessionCookie(data.token));
  return next;
}
