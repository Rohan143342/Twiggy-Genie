import { resolve } from "node:path";
import { loadDataset } from "../../../packages/domain/src/seed.js";
import { createApp } from "./app.js";
import { PostgresConfirmationRepository } from "./postgres.js";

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
const { app, commerce } = await createApp(repo);

const port = Number(process.env.PORT ?? 3001);
setInterval(() => {
  if ((repo as any).advanceOrders) void (repo as any).advanceOrders().catch((error: unknown) => app.log.warn({ err: error }, "Simulator advancement failed"));
  for (const order of repo.orders.values()) commerce.trackOrder(order.userId, order.id);
}, 1000);
app.listen({ port, host: "0.0.0.0" }).catch((error) => {
  app.log.error(error);
  process.exit(1);
});
