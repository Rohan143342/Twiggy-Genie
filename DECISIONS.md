# Stage decisions

## Dataset and design

Built: downloaded and validated the supplied archive, documented a one-page design and dataset assumptions.
Why: hidden tests use fixed ids and fields.
Rejected: invented data or fallback restaurant records.
Walkthrough question: how are fixed dataset ids protected from changing during seed?

## Domain and policy

Built: pure policy for allergens, diet, budget, closed restaurants and confirmation threshold.
Why: policy must be independent of transport and fail closed.
Rejected: prompt-only safety.
Walkthrough question: why should unknown allergen data refuse even if a user has no allergen?

## MCP and REST

Built: exact eight MCP tools, strict Zod input, bearer auth and REST adapters over CommerceService.
Why: external clients and Genie share rules.
Rejected: separate business logic in each tool.
Walkthrough question: what information remains server-derived when MCP calls are made?
