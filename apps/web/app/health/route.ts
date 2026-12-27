import { apiFetch } from "../api/_lib";

export const dynamic = "force-dynamic";

export async function GET() {
  return apiFetch("/health", { cache: "no-store" });
}
