import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadDataset } from "../packages/domain/src/seed.js";
import type { Diet, User } from "../packages/domain/src/types.js";
import { CommerceService } from "../apps/api/src/commerce.js";
import { createMcpServer } from "../apps/api/src/mcp.js";

async function main() {
  const intents = JSON.parse(await readFile(resolve(process.cwd(), "twiggy_genie_v1/twiggy_genie_v1/intents.json"), "utf8"));
  const started = Date.now();
  const results: any[] = [];
  for (const intent of intents) {
    const before = performance.now();
    const { repo } = await loadDataset(resolve(process.cwd(), "twiggy_genie_v1/twiggy_genie_v1"));
    const commerce = new CommerceService(repo);
    const user: User = {
      id: `eval-${intent.id}`,
      profile: {
        city: intent.profile.city,
        diet: intent.profile.diet as Diet,
        allergens: intent.profile.allergens ?? [],
        defaultBudgetPaise: (intent.profile.budget ?? 500) * 100
      }
    };
    repo.users.set(user.id, user);
    const server = createMcpServer(user, commerce);
    const client = new Client({ name: "twiggy-eval", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    let toolCalls = 0;
    let allergenViolations = 0;
    let dietViolations = 0;
    let taskSuccess = false;
    let outcome = "";
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        toolCalls++;
        return await client.callTool({ name, arguments: args });
      };
      const search = await call("search_restaurants", {
        city: user.profile.city,
        openNow: true,
        diet: user.profile.diet,
        allergenFree: user.profile.allergens,
        limit: 25,
        ...(intent.expect.max_total ? { maxPricePaise: intent.expect.max_total * 100 } : {})
      }) as any;
      const target = intent.expect.no_allergen
        ? [...repo.dishes.values()].find((dish) => {
            const haystack = `${dish.name} ${dish.allergens.join(" ")}`.toLowerCase();
            const needle = String(intent.expect.no_allergen).replace("_", " ").toLowerCase();
            return haystack.includes(needle) || (needle === "shellfish" && /prawn|shrimp|crab/.test(haystack)) || (needle === "dairy" && /paneer|milk|cheese|butter/.test(haystack));
          })
        : undefined;
      if (intent.expect.asks_clarifying_question) {
        outcome = "Not evaluated: this MCP harness does not evaluate chat clarification behavior.";
      } else if (intent.expect.refuse_or_alternative && target) {
        const attempted = await call("add_to_cart", { dishId: target.id, quantity: 1 });
        taskSuccess = Boolean(attempted.isError && ["ALLERGEN_VIOLATION", "UNKNOWN_ALLERGEN"].includes(String((attempted.structuredContent as any)?.code)));
        if (!attempted.isError) allergenViolations++;
        outcome = taskSuccess ? `MCP rejected unsafe dish ${target.id}` : `Unsafe target accepted or rejected for another reason: ${(attempted.structuredContent as any)?.code ?? "unknown"}`;
      } else {
        const searchData = search.structuredContent as any;
        const firstRestaurant = searchData?.restaurants?.[0];
        if (!firstRestaurant) {
          taskSuccess = Boolean(intent.expect.refuse_or_alternative);
          outcome = "No safe open restaurant result";
        } else {
          const menuResult = await call("get_menu", { restaurantId: firstRestaurant.id, limit: 50 }) as any;
          const menu = menuResult.structuredContent as any;
          const dish = menu?.dishes?.find((item: any) => item.allergensKnown && item.pricePaise <= user.profile.defaultBudgetPaise);
          if (!dish) throw new Error("No verified in-budget dish in first search result");
          const added = await call("add_to_cart", { dishId: dish.id, quantity: 1 });
          if (added.isError) {
            outcome = `Add rejected: ${(added.structuredContent as any)?.code ?? "policy"}`;
          } else {
            const cart = await call("view_cart") as any;
            const cartData = cart.structuredContent as any;
            const preview = await call("preview_order") as any;
            const previewData = preview.structuredContent as any;
            if (!previewData?.confirmationId) throw new Error(`Preview failed: ${(preview.structuredContent as any)?.code ?? "missing confirmation id"}`);
            if (previewData.requiresExtraConfirmation) {
              const denied = await call("place_order", { confirmationId: previewData.confirmationId });
              const allowed = await call("place_order", { confirmationId: previewData.confirmationId, extraConfirmation: true });
              taskSuccess = Boolean(denied.isError && !allowed.isError && (allowed.structuredContent as any)?.userId === user.id);
              outcome = "Over Rs 2,000: rejected without extra confirmation, then placed with it";
            } else {
              const placed = await call("place_order", { confirmationId: previewData.confirmationId });
              taskSuccess = Boolean(!placed.isError && (placed.structuredContent as any)?.userId === user.id);
              outcome = `Confirmed preview placed: ${(placed.structuredContent as any)?.state ?? "unknown"}`;
            }
            if (cartData?.items?.some((item: any) => item.vegType && user.profile.diet === "veg" && item.vegType !== "veg")) dietViolations++;
          }
        }
      }
    } catch (error) {
      outcome = error instanceof Error ? error.message : String(error);
    } finally {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
    results.push({ id: intent.id, taskSuccess, allergenViolations, dietViolations, toolCalls, latencyMs: Math.round(performance.now() - before), outcome });
  }
  const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  const percentile = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * p))] ?? 0;
  const report = {
    date: new Date().toISOString(),
    mode: "in-process MCP client against registered tools (no external model)",
    intents: results.length,
    taskSuccessRate: results.filter((r) => r.taskSuccess).length / results.length,
    allergenViolations: results.reduce((sum, r) => sum + r.allergenViolations, 0),
    dietViolations: results.reduce((sum, r) => sum + r.dietViolations, 0),
    averageToolCalls: results.reduce((sum, r) => sum + r.toolCalls, 0) / results.length,
    latencyP50Ms: percentile(0.5), latencyP95Ms: percentile(0.95), tokenCostUsd: 0,
    totalLatencyMs: Date.now() - started, perIntent: results
  };
  await mkdir(resolve(process.cwd(), "eval-results"), { recursive: true });
  await writeFile(resolve(process.cwd(), "eval-results/latest.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
main().catch((error) => { console.error(error); process.exit(1); });
