# Twiggy one-page design

## Decisions

- Build TypeScript end to end: Fastify/Node on one REST + MCP service, Next.js
  for Genie, PostgreSQL, the official MCP TypeScript SDK, and Zod.
- Put filtering, ETA, cart, policy, confirmation, order lifecycle, and
  idempotency rules in one pure domain layer. REST and MCP will be adapters
  over it; Genie will call only MCP tools.
- Use opaque, bearer-style tokens stored only as SHA-256 hashes. Eval tokens
  create real users. MCP and REST operations derive the user only from auth;
  no tool input may contain a user id.
- Store all monetary values in integer paise and dish prices at add-to-cart
  time. Recheck prices, availability, restaurant state, diet, allergens,
  budget, and confirmation state in preview and place transactions.
- Make previews cryptographically random, user/cart/total bound, expiring,
  single-use, and invalidated by cart changes. Above Rs 2,000
  (200,000 paise) requires an extra explicit confirmation flag.
- Normalize diet and allergen vocabularies. Missing or ambiguous allergen/
  diet data is unsafe for strict profiles. Enforce a one-restaurant cart,
  quantity limits, fail-closed policy, and structured violations.
- Treat every restaurant/dish field as untrusted content. Return it as
  delimited data, strip/flag instruction-like text, and never derive tool
  arguments from it.
- Persist the order state machine and timestamps. The worker advances states
  on timers and every read; cancellations stop before OUT_FOR_DELIVERY.
- Use deterministic search and policy. The LLM may interpret language and
  choose tools only inside a hard step cap, server-side conversation state,
  and code-enforced confirmation.

## Dataset and invariants

The supplied archive contains 120 restaurants and 3,000 dishes across six
cities. 9 restaurants are closed. The intent set has 40 cases. Dish data
uses `veg`, `egg`, and `nonveg` plus `jain_friendly`; allergen lists are
arrays. Allergen and diet policy will be fail closed for unknown values.
Restaurant descriptions include explicit prompt-injection examples.

ETA is `ceil(haversine_km * 60 / 30) + prep_minutes`, plus a small
documented city/address assumption. `30 km/h` travel is deterministic.

## Ask-versus-act

Act only when the profile supplies diet, allergens, city, and budget and the
request yields one materially viable restaurant/dish set. Ask exactly one
clarifying question for missing or ambiguous cuisine/dish/quantity or when
constraints leave no sensible result. Never ask for profile fields already
known. Preview always precedes ordering; only a later explicit human "yes"
may authorize `place_order`, and the confirmation id itself is still
mandatory.

## Biggest risks

1. Guardrail bypass via profile/cart changes or stale dish prices.
2. Confirmation reuse, wrong-user use, cart edits, and concurrent placement.
3. Prompt injection in names/descriptions/reviews changing tool arguments.
4. Data import inconsistency and missing allergen/diet facts.
5. MCP transport/auth mismatch across external clients.
6. Simulator drift or duplicate lifecycle events after restart.

## Mitigations

Use DB transactions and unique constraints for confirmation use and order
creation; hash confirmation and bearer tokens; lock cart/preview rows;
store immutable snapshots; run policy and price checks twice. Seed validation
will fail on invalid ids, unknown cities/diets/allergens, negative prices,
or missing required fields. Add adversarial tests for injection, Unicode,
Hinglish, fuzzed quantities, unknown fields, stale cart, wrong-user,
expiration, and concurrency.
