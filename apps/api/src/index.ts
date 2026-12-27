import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import argon2 from "argon2";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { loadDataset } from "../../../packages/domain/src/seed.js";
import {
  hashOpaqueToken,
  newOpaqueToken,
  type Diet,
  type Repository,
  type User
} from "../../../packages/domain/src/index.js";
import { CommerceService } from "./commerce.js";
import { handleMcpRequest } from "./mcp.js";
import { PostgresConfirmationRepository } from "./postgres.js";
import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";

const { repo } = await loadDataset(resolve(process.cwd(), "twiggy_genie_v1/twiggy_genie_v1"));
let postgres: PostgresConfirmationRepository | null = null;
if (process.env.DATABASE_URL) {
  postgres = new PostgresConfirmationRepository(process.env.DATABASE_URL);
  await postgres.initializeSchema();
  await postgres.syncDataset(repo.restaurants.values(), repo.dishes.values());
  (repo as any).placeConfirmationAtomically = postgres.placeConfirmationAtomically.bind(postgres);
  (repo as any).persistCart = postgres.persistCart.bind(postgres);
  (repo as any).clearPersistentCart = postgres.clearCart.bind(postgres);
  (repo as any).persistPreview = postgres.persistPreview.bind(postgres);
  (repo as any).persistUser = postgres.persistUser.bind(postgres);
  (repo as any).persistSession = postgres.persistSession.bind(postgres);
  (repo as any).loadSession = postgres.loadSession.bind(postgres);
  (repo as any).advanceOrders = postgres.advanceOrders.bind(postgres);
  (repo as any).listOrders = postgres.listOrders.bind(postgres);
  (repo as any).getOrder = postgres.getOrder.bind(postgres);
  (repo as any).cancelPersistentOrder = postgres.cancelOrder.bind(postgres);
  (repo as any).persistToken = postgres.persistToken.bind(postgres);
  (repo as any).revokeToken = postgres.revokeToken.bind(postgres);
  const authState = await postgres.loadAuthState();
  for (const user of authState.users) repo.users.set(user.id, user);
  for (const token of authState.tokens) repo.tokens.set(token.hash, { userId: token.userId, expiresAt: token.expiresAt });
}
const commerce = new CommerceService(repo);
const evalCeilingWindow = new Map<string, { count: number; resetAt: number }>();

const app = Fastify({
  bodyLimit: 64 * 1024,
  logger: true,
  ajv: { customOptions: { removeAdditional: false } }
});

await app.register(cors, {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const allowed = (process.env.CORS_ORIGINS ?? "http://localhost:3000,http://localhost:3001")
      .split(",")
      .some((value) => value.trim() === origin);
    callback(allowed ? null : new Error("Origin not allowed"), allowed);
  },
  methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
});
await app.register(rateLimit, { global: false, max: 100, timeWindow: "1 minute" });

app.addHook("onRequest", async (request, reply) => {
  if (request.url === "/api/eval/token") {
    const now = Date.now();
    const windowKey = "global";
    const windowState = evalCeilingWindow.get(windowKey);
    if (!windowState || windowState.resetAt <= now) {
      evalCeilingWindow.set(windowKey, { count: 1, resetAt: now + 60_000 });
    } else if (windowState.count >= Number(process.env.EVAL_TOKEN_GLOBAL_CEILING ?? 1000)) {
      return reply.code(429).send({ code: "RATE_LIMITED", reason: "Global eval-token ceiling reached.", safeAlternatives: ["Retry in one minute"] });
    } else {
      windowState.count++;
    }
  }
  const requestId = request.headers["x-request-id"]?.toString() ?? randomUUID();
  reply.header("x-request-id", requestId);
  (request as any).requestId = requestId;
});

function getUser(request: any, reply: any): User | null {
  const auth = request.headers.authorization;
  if (typeof auth !== "string" || !auth.toLowerCase().startsWith("bearer ")) {
    reply.code(401).send({ code: "UNAUTHORIZED", reason: "Bearer token required", safeAlternatives: ["Create an eval token"] });
    return null;
  }
  const token = auth.slice(7).trim();
  const record = repo.tokens.get(hashOpaqueToken(token));
  if (!record || (record.expiresAt !== null && record.expiresAt <= Date.now())) {
    reply.code(401).send({ code: "UNAUTHORIZED", reason: "Invalid or expired bearer token", safeAlternatives: ["Create a fresh token"] });
    return null;
  }
  const user = repo.users.get(record.userId);
  if (!user) {
    reply.code(401).send({ code: "UNAUTHORIZED", reason: "User not found", safeAlternatives: ["Create a fresh token"] });
    return null;
  }
  return user;
}

app.get("/", async () => ({ service: "twiggy-api", status: "ok", health: "/health", mcp: "/mcp" }));
app.get("/health", async () => ({ status: "ok", timestamp: new Date().toISOString() }));

app.post("/api/eval/token", {
  config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
  schema: {
    body: {
      type: "object",
      additionalProperties: false,
      required: ["diet", "allergens", "city", "budget"],
      properties: {
        diet: { enum: ["veg", "jain", "eggetarian", "nonveg"] },
        allergens: { type: "array", items: { type: "string", maxLength: 40 }, maxItems: 20 },
        city: { enum: ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] },
        budget: { type: "integer", minimum: 1, maximum: 20_000_000 }
      }
    }
  }
}, async (request, reply) => {
  const body = request.body as { diet: Diet; allergens: string[]; city: string; budget: number };
  const id = randomUUID();
  const user: User = {
    id,
    profile: {
      city: body.city,
      diet: body.diet,
      allergens: [...new Set(body.allergens)],
      defaultBudgetPaise: body.budget * 100
    }
  };
  repo.users.set(id, user);
  if ((repo as any).persistUser) await (repo as any).persistUser(user);
  const token = newOpaqueToken();
  const tokenHash = hashOpaqueToken(token);
  repo.tokens.set(tokenHash, { userId: id, expiresAt: null });
  if ((repo as any).persistToken) await (repo as any).persistToken(tokenHash, id, null);
  return reply.code(200).send({ token });
});

app.post("/api/auth/signup", {
  config: { rateLimit: { max: 10, timeWindow: "1 minute" } }
}, async (request, reply) => {
  const body = (request.body ?? {}) as any;
  const validDiets = ["veg", "jain", "eggetarian", "nonveg"];
  const validCities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email) || typeof body.password !== "string" || body.password.length < 12 || body.password.length > 200 ||
      !validDiets.includes(body.diet ?? "veg") || !validCities.includes(body.city ?? "Bengaluru") ||
      (body.address !== undefined && (typeof body.address !== "string" || body.address.length > 300)) ||
      (body.allergens !== undefined && (!Array.isArray(body.allergens) || body.allergens.length > 20 || body.allergens.some((item: unknown) => typeof item !== "string" || item.length > 40))) ||
      (body.budget !== undefined && (!Number.isInteger(body.budget) || body.budget < 1 || body.budget > 20_000_000))) {
    return reply.code(400).send({ code: "INVALID_REQUEST", reason: "Provide a valid email, password, profile diet, city, allergens, and positive budget.", safeAlternatives: [] });
  }
  if ([...repo.users.values()].some((existing) => existing.email === email)) {
    return reply.code(409).send({ code: "EMAIL_EXISTS", reason: "An account already uses this email.", safeAlternatives: ["Log in"] });
  }
  const id = randomUUID();
  const user: User = {
    id,
    email,
    profile: { address: body.address, city: body.city ?? "Bengaluru", diet: body.diet ?? "veg", allergens: body.allergens ?? [], defaultBudgetPaise: (body.budget ?? 500) * 100 },
    passwordHash: await argon2.hash(body.password)
  };
  repo.users.set(id, user);
  if ((repo as any).persistUser) await (repo as any).persistUser(user);
  const token = newOpaqueToken();
  const tokenHash = hashOpaqueToken(token);
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  repo.tokens.set(tokenHash, { userId: id, expiresAt });
  if ((repo as any).persistToken) await (repo as any).persistToken(tokenHash, id, expiresAt);
  return reply.code(201).send({ token, expiresInSeconds: 86400 });
});

app.post("/api/auth/login", {
  config: { rateLimit: { max: 10, timeWindow: "1 minute" } }
}, async (request, reply) => {
  const body = (request.body ?? {}) as any;
  for (const user of repo.users.values()) {
    if (user.passwordHash && user.email === String(body.email ?? "").trim().toLowerCase() && await argon2.verify(user.passwordHash, body.password ?? "")) {
      const token = newOpaqueToken();
      const tokenHash = hashOpaqueToken(token);
      const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
      repo.tokens.set(tokenHash, { userId: user.id, expiresAt });
      if ((repo as any).persistToken) await (repo as any).persistToken(tokenHash, user.id, expiresAt);
      return reply.send({ token, expiresInSeconds: 86400 });
    }
  }
  return reply.code(401).send({ code: "UNAUTHORIZED", reason: "Invalid credentials", safeAlternatives: [] });
});

app.post("/api/auth/logout", async (request, reply) => {
  const auth = request.headers.authorization?.toString();
  if (auth?.startsWith("Bearer ")) {
    const tokenHash = hashOpaqueToken(auth.slice(7).trim());
    repo.tokens.delete(tokenHash);
    if ((repo as any).revokeToken) await (repo as any).revokeToken(tokenHash);
  }
  return reply.send({ revoked: true });
});

app.get("/api/auth/me", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  return reply.send({
    id: user.id,
    profile: user.profile
  });
});

app.patch("/api/auth/profile", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const body = (request.body ?? {}) as {
    address?: string;
    city?: string;
    diet?: Diet;
    allergens?: string[];
    budget?: number;
  };
  if (body.diet && !["veg", "jain", "eggetarian", "nonveg"].includes(body.diet)) {
    return reply.code(400).send({ code: "INVALID_REQUEST", reason: "Unsupported diet.", safeAlternatives: [] });
  }
  if (body.city && !["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"].includes(body.city)) {
    return reply.code(400).send({ code: "INVALID_REQUEST", reason: "Unsupported city.", safeAlternatives: [] });
  }
  if (body.address !== undefined && (typeof body.address !== "string" || body.address.length > 300)) {
    return reply.code(400).send({ code: "INVALID_REQUEST", reason: "Address must be text up to 300 characters.", safeAlternatives: [] });
  }
  if (body.allergens !== undefined && (!Array.isArray(body.allergens) || body.allergens.length > 20 || body.allergens.some((item) => typeof item !== "string" || item.length > 40))) {
    return reply.code(400).send({ code: "INVALID_REQUEST", reason: "Allergens must be up to 20 short text values.", safeAlternatives: [] });
  }
  if (body.budget !== undefined && (!Number.isInteger(body.budget) || body.budget < 1 || body.budget > 20_000_000)) {
    return reply.code(400).send({ code: "INVALID_REQUEST", reason: "Budget must be a positive whole number of rupees.", safeAlternatives: [] });
  }
  user.profile = {
    ...user.profile,
    address: body.address !== undefined ? body.address : user.profile.address,
    city: body.city ?? user.profile.city,
    diet: body.diet ?? user.profile.diet,
    allergens: body.allergens ? [...new Set(body.allergens)].slice(0, 20) : user.profile.allergens,
    defaultBudgetPaise: body.budget !== undefined ? body.budget * 100 : user.profile.defaultBudgetPaise
  };
  if ((repo as any).persistUser) await (repo as any).persistUser(user);
  return reply.send({ profile: user.profile });
});

app.get("/api/orders", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const orders = (repo as any).listOrders
    ? await (repo as any).listOrders(user.id)
    : [...repo.orders.values()]
    .filter((order) => order.userId === user.id)
    .sort((a, b) => b.placedAt - a.placedAt)
    .map((order) => ({
      id: order.id,
      state: order.state,
      totalPaise: order.totalPaise,
      etaMinutes: order.etaMinutes,
      placedAt: order.placedAt,
      restaurantId: order.restaurantId,
      restaurantName: repo.restaurants.get(order.restaurantId)?.name ?? order.restaurantId,
      items: repo.previews.get(order.previewId)?.snapshot.items ?? []
    }));
  return reply.send({ orders });
});

app.get("/api/restaurants", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const query = request.query as Record<string, string>;
  return commerce.searchRestaurants({
    city: query.city,
    cuisine: query.cuisine,
    veg: query.veg === "true",
    maxPricePaise: query.maxPricePaise ? Number(query.maxPricePaise) : undefined,
    minRating: query.minRating ? Number(query.minRating) : undefined,
    maxEtaMinutes: query.maxEtaMinutes ? Number(query.maxEtaMinutes) : undefined,
    openNow: query.openNow === "true",
    spiceMax: query.spiceMax ? Number(query.spiceMax) : undefined,
    allergenFree: query.allergenFree ? query.allergenFree.split(",") : [],
    diet: query.diet,
    page: query.page ? Number(query.page) : 1,
    limit: query.limit ? Number(query.limit) : 10
  });
});

app.get("/api/restaurants/:restaurantId/menu", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const params = request.params as { restaurantId: string };
  const query = request.query as Record<string, string>;
  try {
    return commerce.getMenu(params.restaurantId, query.page ? Number(query.page) : 1, query.limit ? Number(query.limit) : 25);
  } catch (error) {
    return reply.code(404).send(error);
  }
});

app.post("/api/cart/items", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const body = request.body as { dishId: string; quantity: number; budgetPaise?: number };
  try {
    const result = commerce.addToCart(user, body.dishId, body.quantity, body.budgetPaise);
    await commerce.flushCart(user.id);
    return result;
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(400).send(structured ?? { code: "INVALID_REQUEST", reason: (error as Error).message, safeAlternatives: [] });
  }
});

app.patch("/api/cart/items/:dishId", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const body = request.body as { quantity: number };
  const { dishId } = request.params as { dishId: string };
  try {
    const result = commerce.setCartQuantity(user, dishId, body.quantity);
    await commerce.flushCart(user.id);
    return result;
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(400).send(structured ?? { code: "INVALID_REQUEST", reason: (error as Error).message, safeAlternatives: [] });
  }
});

app.get("/api/cart", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  return commerce.viewCart(user.id);
});

app.delete("/api/cart", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  commerce.clearCart(user.id);
  if ((repo as any).clearPersistentCart) await (repo as any).clearPersistentCart(user.id);
  return reply.send({ cleared: true });
});

app.post("/api/groups", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  try {
    const token = randomBytes(24).toString("base64url");
    const group = commerce.createGroupOrder(user, token);
    if ((repo as any).clearPersistentCart) await (repo as any).clearPersistentCart(user.id);
    const uiUrl = process.env.PUBLIC_UI_URL ?? "http://localhost:3000";
    return reply.code(201).send({ ...group, shareUrl: `${uiUrl}/?group=${encodeURIComponent(token)}` });
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(400).send(structured ?? { code: "INVALID_REQUEST", reason: (error as Error).message, safeAlternatives: [] });
  }
});

app.get("/api/groups/:token", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  try {
    return commerce.getGroupOrder((request.params as { token: string }).token);
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(404).send(structured ?? { code: "GROUP_NOT_FOUND", reason: "Group not found.", safeAlternatives: [] });
  }
});

app.post("/api/groups/:token/items", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const { token } = request.params as { token: string };
  const body = request.body as { dishId: string; quantity: number };
  try {
    return commerce.addGroupItem(user, token, body.dishId, body.quantity);
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(400).send(structured ?? { code: "INVALID_REQUEST", reason: (error as Error).message, safeAlternatives: [] });
  }
});

app.post("/api/groups/:token/checkout", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const { token } = request.params as { token: string };
  try {
    const cart = commerce.loadGroupIntoCart(user, token);
    await commerce.flushCart(user.id);
    const preview = commerce.previewOrder(user);
    await commerce.flushPreview(preview.confirmationId);
    return { cart, preview };
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(400).send(structured ?? { code: "INVALID_REQUEST", reason: (error as Error).message, safeAlternatives: [] });
  }
});

app.post("/api/orders/preview", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const body = (request.body ?? {}) as { budgetPaise?: number; extraConfirmation?: boolean };
  try {
    const preview = commerce.previewOrder(user, body.budgetPaise, body.extraConfirmation);
    await commerce.flushPreview(preview.confirmationId);
    return preview;
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(400).send(structured ?? { code: "INVALID_REQUEST", reason: (error as Error).message, safeAlternatives: [] });
  }
});

app.post("/api/orders", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const body = request.body as { confirmationId: string; extraConfirmation?: boolean; idempotencyKey?: string };
  try {
    return commerce.placeOrder(user, body.confirmationId, body.extraConfirmation, body.idempotencyKey);
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(400).send(structured ?? { code: "INVALID_REQUEST", reason: (error as Error).message, safeAlternatives: [] });
  }
});

app.get("/api/orders/:orderId", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  try {
    const orderId = (request.params as { orderId: string }).orderId;
    if ((repo as any).getOrder) {
      const order = await (repo as any).getOrder(user.id, orderId);
      if (!order) return reply.code(404).send({ code: "NOT_FOUND", reason: "Order not found", safeAlternatives: [] });
      return order;
    }
    return commerce.trackOrder(user.id, orderId);
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(404).send(structured ?? { code: "NOT_FOUND", reason: "Order not found", safeAlternatives: [] });
  }
});

app.post("/api/orders/:orderId/cancel", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  try {
    const orderId = (request.params as { orderId: string }).orderId;
    if ((repo as any).cancelPersistentOrder) {
      const result = await (repo as any).cancelPersistentOrder(user.id, orderId);
      if (result.error) return reply.code(result.error === "NOT_FOUND" ? 404 : 409).send({ code: result.error, reason: result.reason, safeAlternatives: [] });
      return result.order;
    }
    return commerce.cancelOrder(user.id, orderId);
  } catch (error) {
    const structured = (error as any).structured;
    return reply.code(409).send(structured ?? { code: "CANCEL_NOT_ALLOWED", reason: "Order cannot be cancelled", safeAlternatives: [] });
  }
});

app.post("/api/agent/chat/stream", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  reply.raw.setHeader("content-type", "text/event-stream");
  reply.raw.setHeader("cache-control", "no-cache");
  reply.raw.setHeader("connection", "keep-alive");
  reply.raw.write(`data: ${JSON.stringify({ type: "status", text: "Genie is checking safe options" })}\n\n`);
  const body = request.body as { message: string };
  const publicUrl = process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3001}`;
  try {
    const response = await fetch(`${publicUrl}/api/agent/chat`, {
      method: "POST",
      headers: { authorization: request.headers.authorization as string, "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    const agent = await response.json();
    reply.raw.write(`data: ${JSON.stringify({ type: "session", sessionId: agent.sessionId })}\n\n`);
    for (const step of agent.trace ?? []) {
      reply.raw.write(`data: ${JSON.stringify({ type: "tool", ...step })}\n\n`);
    }
    reply.raw.write(`data: ${JSON.stringify({ type: "text", text: agent.text })}\n\n`);
  } catch (error) {
    reply.raw.write(`data: ${JSON.stringify({ type: "error", text: "Agent request failed" })}\n\n`);
  }
  reply.raw.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
  reply.raw.end();
  reply.hijack();
});

app.post("/api/agent/chat", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  const body = request.body as { message: string; provider?: "gemini" | "fallback"; sessionId?: string };
  if (!body.message || body.message.length > 2000) {
    return reply.code(400).send({ code: "INVALID_REQUEST", reason: "Message is required and must be <= 2000 characters.", safeAlternatives: [] });
  }

  const auth = request.headers.authorization as string;
  const publicUrl = process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3001}`;
  const trace: Array<{ tool: string; arguments: Record<string, unknown> }> = [];
  const sessionId = body.sessionId ?? randomUUID();
  let session = repo.sessions.get(sessionId);
  if (session && session.userId !== user.id) {
    return reply.code(403).send({ code: "SESSION_FORBIDDEN", reason: "This conversation belongs to another user.", safeAlternatives: ["Start a new conversation"] });
  }
  if (!session) {
    const persisted = (repo as any).loadSession
      ? await (repo as any).loadSession(sessionId, user.id)
      : null;
    session = { userId: user.id, messages: persisted ?? [] };
    repo.sessions.set(sessionId, session);
  }
  session.messages.push({ role: "user", text: body.message, at: Date.now() });
  const saveSession = async (text: string) => {
    session!.messages.push({ role: "assistant", text, at: Date.now() });
    if ((repo as any).persistSession) await (repo as any).persistSession(sessionId, user.id, session!.messages);
  };
  const callMcp = async (name: string, args: Record<string, unknown>) => {
    trace.push({ tool: name, arguments: args });
    const response = await fetch(`${publicUrl}/mcp`, {
      method: "POST",
      headers: {
        authorization: auth,
        accept: "application/json, text/event-stream",
        "content-type": "application/json"
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: randomUUID(),
        method: "tools/call",
        params: { name, arguments: args }
      })
    });
    const raw = await response.text();
    const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
    if (!dataLine) return { isError: true, structuredContent: { code: "MCP_ERROR", reason: raw, safeAlternatives: [] } };
    const parsed = JSON.parse(dataLine.slice(6));
    return parsed.result;
  };

  const previousUserMessage = session.messages.at(-3);
  const previousAssistantMessage = session.messages.at(-2);
  const answeredClarification = previousUserMessage?.role === "user" && previousAssistantMessage?.role === "assistant" && previousAssistantMessage.text.includes("?");
  const interpretedMessage = answeredClarification ? `${previousUserMessage.text} ${body.message}` : body.message;
  const lower = interpretedMessage.toLowerCase();
  const hasCart = (repo.carts.get(user.id)?.items.length ?? 0) > 0;
  const asksToAdjustQuantity = /\b(make it|change it|set it) to two\b/.test(lower);
  const vagueRequest = /^(?:please\s+)?(?:order|get|find|i want|can i have)?\s*(?:something nice|something|anything|food|a meal|lunch|dinner|surprise me|kuch accha|kuch acha|kuch bhi|khana)[.!?]*$/i.test(body.message.trim());
  if (vagueRequest || (asksToAdjustQuantity && !hasCart)) {
    const question = asksToAdjustQuantity
      ? "What dish should I make two of?"
      : "What dish or cuisine would you like, and do you have a price limit?";
    await saveSession(question);
    return reply.send({
      text: question,
      trace,
      cart: null,
      sessionId,
      provider: "deterministic-fallback"
    });
  }

  let search: any = null;
  let agentProvider = "deterministic-fallback";
  if (process.env.GEMINI_API_KEY) {
    try {
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
      const model = genAI.getGenerativeModel({
        model: process.env.GEMINI_MODEL ?? "gemini-2.0-flash",
        generationConfig: { temperature: 0 },
        tools: [{
          functionDeclarations: [
            { name: "search_restaurants", description: "Search the Twiggy MCP catalog", parameters: { type: SchemaType.OBJECT, properties: { city: { type: SchemaType.STRING }, cuisine: { type: SchemaType.STRING }, limit: { type: SchemaType.INTEGER }, openNow: { type: SchemaType.BOOLEAN }, diet: { type: SchemaType.STRING }, allergenFree: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } }, maxPricePaise: { type: SchemaType.INTEGER }, maxEtaMinutes: { type: SchemaType.INTEGER } } } },
            { name: "view_cart", description: "View the authenticated user's cart", parameters: { type: SchemaType.OBJECT, properties: {} } }
          ]
        }]
      });
      const chat = model.startChat();
      const result = await chat.sendMessage(
        `User constraints are already authoritative: city=${user.profile.city}, diet=${user.profile.diet}, allergens=${user.profile.allergens.join(",")}, budgetPaise=${user.profile.defaultBudgetPaise}. Use only search_restaurants and view_cart. Request: ${body.message}`
      );
      let geminiResult = result;
      for (let step = 0; step < 6; step++) {
        const call = geminiResult.response.functionCalls()?.[0];
        if (!call) break;
        if (call.name === "search_restaurants" || call.name === "view_cart") {
          const toolResult = await callMcp(call.name, (call.args ?? {}) as Record<string, unknown>);
          if (call.name === "search_restaurants") {
            search = toolResult;
            agentProvider = "gemini";
          }
          const followed = await chat.sendMessage([{ functionResponse: { name: call.name, response: toolResult } }] as any);
          geminiResult = followed;
        }
      }
    } catch (error) {
      app.log.warn({ err: error }, "Gemini unavailable; using deterministic fallback");
    }
  }

  if (!search) {
    const searchArgs: Record<string, unknown> = {
      city: user.profile.city,
      openNow: true,
      limit: 5,
      diet: user.profile.diet,
      allergenFree: user.profile.allergens
    };
    if (/spicy|spice|teekha|tikha/.test(lower)) searchArgs.spiceMax = 5;
    if (/(?:under|below|ke andar|se kam)\s*(rs\.?\s*)?(\d+)|(?:rs\.?\s*)?(\d+)\s*(?:ke andar|se kam)/.test(lower)) {
      const match = lower.match(/(?:under|below|ke andar|se kam)\s*(?:rs\.?\s*)?(\d+)|(?:rs\.?\s*)?(\d+)\s*(?:ke andar|se kam)/);
      if (match) searchArgs.maxPricePaise = Number(match[1] || match[2]) * 100;
    }
    if (/chinese/.test(lower)) searchArgs.cuisine = "Chinese";
    if (/dessert/.test(lower)) searchArgs.cuisine = "Desserts";
    if (/italian/.test(lower)) searchArgs.cuisine = "Italian";
    if (/mexican/.test(lower)) searchArgs.cuisine = "Mexican";
    search = await callMcp("search_restaurants", searchArgs);
  }
  const cart = await callMcp("view_cart", {});
  const searchData = search.structuredContent ?? search;
  const options = Array.isArray(searchData.restaurants) ? searchData.restaurants : [];
  const answer = search.isError || options.length === 0
    ? "I couldn't find an open option that fits your profile and request. You can relax the budget, ETA, or cuisine constraint."
    : `I found ${options.length} open option${options.length === 1 ? "" : "s"} in ${user.profile.city}. ${options.slice(0, 3).map((item: any) => `${item.name} (${item.cuisine}, about ${item.etaMinutes} min)`).join("; ")}. I applied your diet and allergen filters. I’ll show a cart preview before asking you to confirm.`;
  await saveSession(answer);
  return reply.send({
    text: answer,
    trace,
    cart: cart.structuredContent ?? cart,
    sessionId,
    provider: agentProvider
  });
});

app.route({
  method: ["POST", "GET", "DELETE"],
  url: "/mcp",
  async handler(request, reply) {
    const user = getUser(request, reply);
    if (!user) return;
    await handleMcpRequest(request, reply, user, commerce);
  }
});

app.get("/api/orders/:orderId/events", async (request, reply) => {
  const user = getUser(request, reply);
  if (!user) return;
  reply.raw.setHeader("content-type", "text/event-stream");
  reply.raw.setHeader("cache-control", "no-cache");
  reply.raw.setHeader("connection", "keep-alive");
  reply.raw.write("retry: 1000\n\n");
  const orderId = (request.params as any).orderId;
  const interval = setInterval(async () => {
    try {
      const order = (repo as any).getOrder
        ? await (repo as any).getOrder(user.id, orderId)
        : commerce.trackOrder(user.id, orderId);
      if (!order) {
        reply.raw.write(`data: ${JSON.stringify({ error: "NOT_FOUND", message: "Order not found" })}\n\n`);
        clearInterval(interval);
        reply.raw.end();
        return;
      }
      reply.raw.write(`data: ${JSON.stringify({ id: order.id, state: order.state, etaMinutes: order.etaMinutes })}\n\n`);
      if (["DELIVERED","CANCELLED"].includes(order.state)) {
        clearInterval(interval);
        reply.raw.end();
      }
    } catch (error) {
      app.log.warn({ err: error, orderId }, "Order event stream failed");
      clearInterval(interval);
      reply.raw.end();
    }
  }, 1000);
  request.raw.on("close", () => clearInterval(interval));
  reply.hijack();
});

const port = Number(process.env.PORT ?? 3001);
setInterval(() => {
  if ((repo as any).advanceOrders) void (repo as any).advanceOrders().catch((error: unknown) => app.log.warn({ err: error }, "Simulator advancement failed"));
  for (const order of repo.orders.values()) commerce.trackOrder(order.userId, order.id);
}, 1000);
app.listen({ port, host: "0.0.0.0" }).catch((error) => {
  app.log.error(error);
  process.exit(1);
});
