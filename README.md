# Twiggy Genie

Twiggy is a safety-first food commerce API, remote MCP server, and chat UI. It serves 120 restaurants and 3,000 dishes across six Indian cities.

## Quick start

```bash
npm install
docker compose up -d postgres
npm run start
```

The API is at `http://localhost:3001`, health at `/health`, MCP at `/mcp`, and Next UI with `cd apps/web && npm install && npm run dev`.

## Get a test token

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use the returned token:

```bash
curl -X POST http://localhost:3001/mcp \
  -H 'authorization: Bearer YOUR_TOKEN' \
  -H 'accept: application/json, text/event-stream' \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## MCP client setup

Claude Desktop / Cursor should use Streamable HTTP:

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "streamable-http",
      "url": "http://localhost:3001/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_TOKEN"
      }
    }
  }
}
```

In MCP Inspector, enter `http://localhost:3001/mcp`, transport `Streamable HTTP`, then set `Authorization: Bearer YOUR_TOKEN`.

## Vercel web deployment

Import the repository with the **repository root** as the Vercel project root. The root `vercel.json` selects the Next.js framework, builds the `@twiggy/web` workspace, and points Vercel at `apps/web/.next`. Set `API_URL` to the deployed Fastify API origin, `UI_ORIGIN` to the web origin, and `COOKIE_SECURE=true`. The API is deployed separately (the included Render config deploys it).

## Dataset

Dataset files are in `twiggy_genie_v1/twiggy_genie_v1`. Run the seed validation:

```bash
npm run seed
npm test
npm run lint
```

## ETA

ETA is `dish prep_minutes + ceil(haversine_km / 30 kmh * 60)`. The city profile and restaurant coordinates are used for deterministic travel distance. For a missing address, use a fixed 3 km fallback.

## Confirmation

Every order needs `preview_order` to produce a confirmation id before `place_order`. The id is cryptographically random, expires after five minutes, is single-use, bound to the user and cart hash, and invalidated by a cart edit. Carts above Rs 2,000 can be previewed, but placing them requires an additional explicit confirmation.

## Genie behavior

Genie asks one targeted question for requests like “something nice” and uses the follow-up in that conversation. It can change quantities, swap to a milder dish, and load a previous order by restaurant after checking current profile policies. The chat streams a readable tool trace; active order state is pushed over SSE. All new or edited carts get a fresh preview, and chat placement waits for an affirmative “yes” (orders above Rs 2,000 also require the explicit extra confirmation).

Voice input/output uses browser speech APIs with an India-English locale; Hinglish phrases for vague requests, budgets, and spice preferences are recognized. Genie offers time-of-day suggestions. Group links let signed-in friends contribute items from the same restaurant; every contribution is checked against that friend’s profile and the complete group is checked against the owner before preview. Group-link state is currently in memory for a single API instance and expires after 24 hours. Weather-based suggestions are not included.

## Environment

Copy `.env.example` to `.env`. `GEMINI_API_KEY` is optional for the deterministic MVP; set `GEMINI_MODEL` if enabling Gemini.

## Evaluation

Start the API, then:

```bash
npm run eval
```

The report is written to `eval-results/latest.json`. It creates 40 isolated user scenarios and calls the registered MCP tools through the official SDK's in-process client transport.

## Last measured eval

`npm run eval` executes all 40 sample intents through an in-process MCP client connected to the registered tools. This measures tool schemas, commerce filters, policy rejection, previews, and the order confirmation path; it does not measure a live LLM or natural-language chat response. Clarification intents are marked unsuccessful because they require the chat-agent path. Latest full per-intent output is in `eval-results/latest.json`.

- Task success: 65% (26/40)
- Allergen violations: 0
- Diet violations: 0
- Average tool calls: 3.5
- Latency p50: 14 ms; p95: 29 ms
- Token cost: $0 (no model calls)

The known failures include chat-only clarification intents and requests where the harness's first menu candidate fails the user's Jain, allergen, or budget policy. These results are not presented as a live-model Genie benchmark.

The eval-token endpoint allows 120 creations per IP per minute, with a separate
global ceiling of 1000/minute. The per-IP limit preserves public grading
throughput; the global ceiling absorbs abusive distributed traffic and prevents
a flood of real database users.

Gemini is configurable with `GEMINI_API_KEY` and `GEMINI_MODEL`. No live Gemini, public URL or deployment account was available during this run.
