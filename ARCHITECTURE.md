# Twiggy architecture

## Diagram

```text
Next.js Genie
  -> MCP over Streamable HTTP (/mcp)
Fastify REST
  -> Typed CommerceService
Official MCP SDK
  -> Typed CommerceService
                 -> Pure domain + policy
                 -> In-memory repository (MVP) / Postgres schema
```

## Data model

Users, hashed opaque tokens, restaurants, dishes, carts/cart items, order previews, orders, order events, and idempotency keys. Money is integer paise. The migration is in `migrations/001_initial.sql`; Docker Compose supplies Postgres.

## Request flow

Auth resolves the bearer hash to a user. Search and menu are read-only. Add-to-cart snapshots the dish price and runs policy before mutation. Preview snapshots cart, fees, ETA and policy state. Place rechecks ownership, expiry, reuse, cart hash, price, restaurant status, policy, and idempotency inside the same logical transaction.

## Trade-offs

- `DATABASE_URL` enables the Postgres-backed schema, persisted carts, previews, orders, events, idempotency and sessions. The in-memory repository remains a local/test fallback.
- Bearer-token hashes and user profiles load from Postgres on startup. Group orders are currently held in the API process memory and expire after 24 hours; use one API instance for shared links.
- MCP transport is stateless per request. This works for external clients and retries.
- The deterministic MVP agent avoids trusting model output for policy decisions.
- Voice input and speech playback run in the browser with its Web Speech APIs. Meal prompts use the local time of day and do not make a weather request.

## Threat model

Untrusted restaurant/dish text is delimited and instruction-like text is stripped. Unknown allergen/diet facts refuse strict profiles. Tool input is strict Zod JSON schema and rejects extra fields. No tool accepts a user id. Confirmation ids are random and state-bound.

## Failure modes

Expired/reused/wrong-user previews fail closed. Price changes invalidate placing. Closed restaurants cannot place. Cart edits invalidate previews. Profile changes are rechecked. The simulator advances by timestamp and can be speeded up.
