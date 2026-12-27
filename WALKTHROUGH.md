# Walkthrough

## Why does the confirmation id live in code?

The confirmation id is an independent server capability: the LLM cannot create or approve it. It binds user, cart hash and total, has expiry and single-use state, and is checked again in the domain transaction. This prevents prompt or UI injection from bypassing human approval.

## How does the agent ask versus act?

The agent acts only when profile constraints and request targets are enough. It asks exactly one clarification for ambiguous cuisine/dish/quantity or no viable safe choice. It never asks for city/diet/allergen/budget fields already in the profile.

## Eval failure and fix

During local MCP testing, the first tool-call probe omitted the required `Accept: application/json, text/event-stream` header and received `-32000 Not Acceptable`. The client path was fixed and MCP setup docs now show the exact header. A follow-up bearer-auth tool call listed all eight tools successfully.

## Three biggest trade-offs

1. Postgres is supported by `DATABASE_URL`; memory remains a test/local fallback.
2. Gemini is configurable, while the deterministic fallback is honest and policy decisions remain in code.
3. State is persisted and advanced by timestamp/worker logic; public deployment remains separate from local verification.

## Another week

Replace in-memory repository with Postgres transactions, complete real Gemini streaming/tool loop, persistent web sessions and preference memory, and add live deployment smoke tests and screenshots.
