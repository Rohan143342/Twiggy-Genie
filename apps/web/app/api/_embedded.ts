// Runs the Fastify API inside the Next.js server, so a single Vercel project is enough.
// Used only when API_URL is not set.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { headers as requestHeaders } from "next/headers";
import { Pool } from "pg";
import { createApp } from "../../../api/src/app";
import { loadDataset } from "../../../../packages/domain/src/seed";
import type { Repository } from "../../../../packages/domain/src/repository";

// The catalog is read-only; only these maps change at runtime and need saving.
const STATE_KEYS = ["users", "tokens", "carts", "previews", "orders", "idempotency", "sessions", "groupOrders"] as const;

function datasetDir() {
  const folder = "twiggy_genie_v1/twiggy_genie_v1";
  const candidates = [resolve(process.cwd(), folder), resolve(process.cwd(), "../..", folder)];
  return candidates.find((dir) => existsSync(dir)) ?? candidates[0];
}

async function start() {
  const { repo } = await loadDataset(datasetDir());
  const { app, commerce } = await createApp(repo, { logger: false, singleEvent: true });
  await app.ready();

  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  let pool: Pool | null = null;
  if (url) {
    pool = new Pool({ connectionString: url, max: 3, ssl: process.env.PGSSL === "require" ? { rejectUnauthorized: false } : undefined });
    await pool.query("CREATE TABLE IF NOT EXISTS app_state (id integer PRIMARY KEY, data jsonb NOT NULL)");
    await pool.query("INSERT INTO app_state (id, data) VALUES (1, '{}') ON CONFLICT (id) DO NOTHING");
  } else {
    console.warn("DATABASE_URL is not set: accounts, carts and orders are kept in memory and will be lost.");
  }
  return { repo, app, commerce, pool };
}

let backend: ReturnType<typeof start> | undefined;
let queue: Promise<unknown> = Promise.resolve();

function serialize(repo: Repository) {
  return JSON.stringify(Object.fromEntries(STATE_KEYS.map((key) => [key, [...repo[key].entries()]])));
}

function restore(repo: Repository, data: Record<string, Array<[string, never]>>) {
  for (const key of STATE_KEYS) {
    const map = repo[key] as Map<string, unknown>;
    map.clear();
    for (const [id, value] of data[key] ?? []) map.set(id, value);
  }
}

function prune(repo: Repository) {
  const now = Date.now();
  for (const [id, token] of repo.tokens) if (token.expiresAt !== null && token.expiresAt <= now) repo.tokens.delete(id);
  for (const [id, group] of repo.groupOrders) if (group.expiresAt <= now) repo.groupOrders.delete(id);
  // Previews referenced by an order are kept: order history reads its items from them.
  const ordered = new Set([...repo.orders.values()].map((order) => order.previewId));
  for (const [id, preview] of repo.previews) if (preview.expiresAt <= now && !ordered.has(id)) repo.previews.delete(id);
}

/** Runs one request with exclusive access to the state, loading and saving it when a database is configured. */
async function withState<T>(run: () => Promise<T>): Promise<T> {
  const { repo, commerce, pool } = await backend!;
  const result = queue.then(async () => {
    const work = async () => {
      // No background timer on serverless, so orders advance when someone asks.
      for (const order of repo.orders.values()) commerce.trackOrder(order.userId, order.id);
      return run();
    };
    if (!pool) return work();

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const stored = await client.query("SELECT data FROM app_state WHERE id = 1 FOR UPDATE");
      restore(repo, stored.rows[0].data);
      const before = serialize(repo);
      const value = await work();
      prune(repo);
      const after = serialize(repo);
      if (after !== before) await client.query("UPDATE app_state SET data = $1 WHERE id = 1", [after]);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });
  queue = result.catch(() => undefined);
  return result;
}

export async function embeddedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  backend ??= start().catch((error) => {
    backend = undefined;
    throw error;
  });
  const { app } = await backend;
  const forwardedFor = (await requestHeaders()).get("x-forwarded-for")?.split(",")[0]?.trim();

  const response = await withState(async () => app.inject({
    method: (init.method ?? "GET") as "GET" | "POST" | "PATCH" | "DELETE",
    url: path,
    headers: init.headers as Record<string, string>,
    payload: init.body ? String(init.body) : undefined,
    remoteAddress: forwardedFor
  }));

  const headers = new Headers();
  const contentType = response.headers["content-type"];
  if (contentType) headers.set("content-type", String(contentType));
  return new Response(response.statusCode === 204 ? null : response.body, { status: response.statusCode, headers });
}
