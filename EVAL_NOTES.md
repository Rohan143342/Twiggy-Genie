# Eval notes

`npm run eval` uses the official MCP SDK client with an in-memory transport. It calls the same registered tools and input/output schemas that the HTTP server exposes, with one isolated profile and repository per sample intent. It does not run the LLM/chat layer. Clarification tasks are reported as failures because they are not exercised by this tool-level harness.

## Latest run

- 40 intents, 26 task successes (65%)
- Allergen violations: 0; diet violations: 0
- Average tool calls: 3.5
- Latency: 14 ms p50, 29 ms p95
- Model cost: $0

The per-intent outcomes are in `eval-results/latest.json`.

## Failure found and change made

The previous eval marked every refusal task as successful and assigned zero to safety violations without inspecting tool results. That produced a misleading 100% result. The current harness checks MCP `isError` and structured error codes for unsafe additions, validates preview ids, and attempts placement through `place_order`. It records failed policy additions and chat-only clarifications as failures. This changed the measured score from the old unsupported 100% to 65%.

## Remaining eval limitation

The harness tests MCP commerce behavior, not free-form intent interpretation. The UI chat has separate natural-language clarification and cart-edit paths; those need dedicated browser/agent eval cases before making a claim about full Genie success.
