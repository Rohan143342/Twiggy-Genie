import type { Cart, Dish, OrderPreview, OrderState, Restaurant, User } from "./types.js";

export interface Repository {
  users: Map<string, User>;
  tokens: Map<string, { userId: string; expiresAt: number | null }>;
  restaurants: Map<string, Restaurant>;
  dishes: Map<string, Dish>;
  carts: Map<string, Cart>;
  previews: Map<string, OrderPreview>;
  orders: Map<string, { id: string; userId: string; state: OrderState; restaurantId: string; totalPaise: number; etaMinutes: number; updatedAt: number; placedAt: number; previewId: string; events: Array<{ state: OrderState; at: number }> }>;
  idempotency: Map<string, string>;
  sessions: Map<string, { userId: string; messages: Array<{ role: "user" | "assistant"; text: string; at: number }> }>;
  groupOrders: Map<string, { token: string; ownerId: string; restaurantId: string; items: Array<{ dishId: string; quantity: number; priceSnapshotPaise: number; name: string; contributorId: string }>; expiresAt: number; closed: boolean }>;
}

export function createMemoryRepository(): Repository {
  return {
    users: new Map(),
    tokens: new Map(),
    restaurants: new Map(),
    dishes: new Map(),
    carts: new Map(),
    previews: new Map(),
    orders: new Map(),
    idempotency: new Map(),
    sessions: new Map(),
    groupOrders: new Map()
  };
}

export interface TransactionalConfirmationRepository {
  placeConfirmationAtomically(input: {
    userId: string;
    confirmationId: string;
    extraConfirmation: boolean;
    idempotencyKey: string;
  }): Promise<
    | { ok: true; order: any }
    | { ok: false; code: string; reason: string; safeAlternatives: string[] }
  >;
}
