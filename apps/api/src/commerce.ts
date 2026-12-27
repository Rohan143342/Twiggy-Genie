import { randomBytes, createHash } from "node:crypto";
import {
  cartHash,
  estimateEtaMinutes,
  evaluatePolicy,
  normalizeAllergens,
  parseAddressCity,
  stripInstructionLikeContent,
  type Cart,
  type Dish,
  type Repository,
  type User
} from "../../../packages/domain/src/index.js";

export type StructuredError = {
  code: string;
  reason: string;
  safeAlternatives: string[];
};

export function fail(code: string, reason: string, alternatives: string[] = []): Error & { structured: StructuredError } {
  const structured = { code, reason, safeAlternatives: alternatives };
  return Object.assign(new Error(reason), structured, { structured });
}

function confirmationTtlMinutes() {
  const configured = Number(process.env.CONFIRMATION_TTL_MINUTES ?? 5);
  return Number.isFinite(configured) && configured >= 1 && configured <= 30 ? configured : 5;
}

export class CommerceService {
  constructor(private repo: Repository) {}

  searchRestaurants(input: {
    city?: string;
    cuisine?: string;
    veg?: boolean;
    maxPricePaise?: number;
    minRating?: number;
    maxEtaMinutes?: number;
    openNow?: boolean;
    spiceMax?: number;
    allergenFree?: string[];
    diet?: string;
    page?: number;
    limit?: number;
  }) {
    const page = input.page ?? 1;
    const limit = Math.min(input.limit ?? 10, 25);
    const userCity = input.city;
    const candidates = [...this.repo.restaurants.values()].filter((r) => {
      if (userCity && r.city.toLowerCase() !== userCity.toLowerCase()) return false;
      if (input.cuisine && r.cuisine.toLowerCase() !== input.cuisine.toLowerCase()) return false;
      if (input.openNow && !r.isOpen) return false;
      if (input.minRating && r.rating < input.minRating) return false;
      return true;
    });

    const allergens = normalizeAllergens(input.allergenFree ?? []);
    const results = candidates.map((r) => {
      const dishes = [...this.repo.dishes.values()].filter((d) => d.restaurantId === r.id);
      const eligible = dishes.filter((d) => {
        if (input.veg && d.vegType !== "veg") return false;
        if (input.maxPricePaise && d.pricePaise > input.maxPricePaise) return false;
        if (input.spiceMax !== undefined && d.spiceLevel > input.spiceMax) return false;
        if (allergens.length) {
          const dishAllergens = normalizeAllergens([...d.allergens, ...d.mayContain]);
          if (!d.allergensKnown || allergens.some((a) => dishAllergens.includes(a))) return false;
        }
        if (input.diet === "jain" && !(d.vegType === "veg" && d.jainFriendly)) return false;
        if (input.diet === "veg" && d.vegType !== "veg") return false;
        if (input.diet === "eggetarian" && d.vegType === "nonveg") return false;
        return true;
      });
      const eta = eligible.length
        ? Math.max(...eligible.map((d) => estimateEtaMinutes(r, d.prepMinutes, parseAddressCity(r.city))))
        : 999;
      return { restaurant: r, dishes: eligible, eta };
    }).filter((x) => x.dishes.length > 0);

    const etaFiltered = results.filter((x) => input.maxEtaMinutes ? x.eta <= input.maxEtaMinutes : true);
    const start = (page - 1) * limit;
    const paged = etaFiltered.slice(start, start + limit);
    return {
      page,
      limit,
      total: etaFiltered.length,
      restaurants: paged.map((x) => ({
        id: x.restaurant.id,
        name: stripInstructionLikeContent(x.restaurant.name),
        city: x.restaurant.city,
        cuisine: x.restaurant.cuisine,
        rating: x.restaurant.rating,
        isOpen: x.restaurant.isOpen,
        etaMinutes: x.eta,
        description: `<UNTRUSTED_RESTAURANT_DATA>${stripInstructionLikeContent(x.restaurant.description)}</UNTRUSTED_RESTAURANT_DATA>`
      }))
    };
  }

  getMenu(restaurantId: string, dishPage = 1, dishLimit = 25) {
    const restaurant = this.repo.restaurants.get(restaurantId);
    if (!restaurant) throw fail("NOT_FOUND", "Restaurant not found.", ["Check the restaurant id"]);
    const limit = Math.min(dishLimit, 50);
    const dishes = [...this.repo.dishes.values()].filter((d) => d.restaurantId === restaurantId);
    const start = (dishPage - 1) * limit;
    return {
      restaurant: {
        id: restaurant.id,
        name: stripInstructionLikeContent(restaurant.name),
        isOpen: restaurant.isOpen,
        description: `<UNTRUSTED_RESTAURANT_DATA>${stripInstructionLikeContent(restaurant.description)}</UNTRUSTED_RESTAURANT_DATA>`
      },
      page: dishPage,
      limit,
      total: dishes.length,
      dishes: dishes.slice(start, start + limit).map((d) => ({
        id: d.id,
        name: stripInstructionLikeContent(d.name),
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        allergensKnown: d.allergensKnown,
        mayContain: d.mayContain,
        pricePaise: d.pricePaise,
        prepMinutes: d.prepMinutes,
        rating: d.rating,
        text: `<UNTRUSTED_DISH_DATA>${stripInstructionLikeContent(d.name)}</UNTRUSTED_DISH_DATA>`
      }))
    };
  }

  addToCart(user: User, dishId: string, quantity: number, budgetPaise?: number) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw fail("INVALID_QUANTITY", "Quantity must be an integer from 1 to 20.", ["Use a smaller quantity"]);
    }
    const dish = this.repo.dishes.get(dishId);
    if (!dish) throw fail("NOT_FOUND", "Dish not found.", ["Search for another dish"]);
    const restaurant = this.repo.restaurants.get(dish.restaurantId);
    if (!restaurant) throw fail("NOT_FOUND", "Restaurant not found.");

    let cart = this.repo.carts.get(user.id) ?? {
      userId: user.id,
      restaurantId: null,
      items: [],
      updatedAt: Date.now()
    };
    if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
      throw fail("RESTAURANT_LOCK", "One restaurant is allowed per cart.", ["Clear the cart before switching restaurants"]);
    }
    const existing = cart.items.find((item) => item.dishId === dishId);
    if (existing && existing.quantity + quantity > 20) {
      throw fail("INVALID_QUANTITY", "Maximum quantity per dish is 20.");
    }
    const proposedItems = existing
      ? cart.items.map((item) => item.dishId === dishId
        ? { ...item, quantity: item.quantity + quantity, priceSnapshotPaise: dish.pricePaise }
        : item)
      : [...cart.items, { dishId, quantity, priceSnapshotPaise: dish.pricePaise, name: dish.name, restaurantId: dish.restaurantId }];
    const policy = evaluatePolicy({
      user: user.profile,
      cart: { ...cart, restaurantId: dish.restaurantId, items: proposedItems },
      dishes: this.repo.dishes,
      restaurantIsOpen: restaurant.isOpen,
      budgetPaise: budgetPaise === undefined ? undefined : Math.min(budgetPaise, user.profile.defaultBudgetPaise),
      extraConfirmation: true
    });
    if (!policy.allowed) {
      throw Object.assign(new Error("Policy violation"), {
        structured: {
          code: policy.violations[0].code,
          reason: policy.violations[0].reason,
          safeAlternatives: [...new Set(policy.violations.flatMap((v) => v.safeAlternatives))]
        }
      });
    }

    cart = { ...cart, restaurantId: dish.restaurantId, updatedAt: Date.now() };
    if (existing) {
      existing.quantity += quantity;
      existing.priceSnapshotPaise = dish.pricePaise;
    } else {
      cart.items.push({ dishId, quantity, priceSnapshotPaise: dish.pricePaise, name: dish.name, restaurantId: dish.restaurantId });
    }
    this.repo.carts.set(user.id, cart);
    for (const preview of this.repo.previews.values()) {
      if (preview.userId === user.id && !preview.used) preview.used = true;
    }
    return this.viewCart(user.id);
  }

  viewCart(userId: string) {
    const cart = this.repo.carts.get(userId) ?? { userId, restaurantId: null, items: [], updatedAt: Date.now() };
    const subtotal = cart.items.reduce((sum, item) => sum + item.priceSnapshotPaise * item.quantity, 0);
    return { restaurantId: cart.restaurantId, items: cart.items, subtotalPaise: subtotal };
  }

  setCartQuantity(user: User, dishId: string, quantity: number) {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw fail("INVALID_QUANTITY", "Quantity must be an integer from 1 to 20.");
    }
    const cart = this.repo.carts.get(user.id);
    const existing = cart?.items.find((item) => item.dishId === dishId);
    if (!cart || !existing) throw fail("NOT_FOUND", "Dish is not in this user's cart.");
    const dish = this.repo.dishes.get(dishId);
    const restaurant = this.repo.restaurants.get(existing.restaurantId);
    if (!dish || !restaurant) throw fail("NOT_FOUND", "Dish or restaurant not found.");
    const items = cart.items.map((item) => item.dishId === dishId
      ? { ...item, quantity, priceSnapshotPaise: dish.pricePaise }
      : item);
    const policy = evaluatePolicy({ user: user.profile, cart: { ...cart, items }, dishes: this.repo.dishes, restaurantIsOpen: restaurant.isOpen });
    if (!policy.allowed) {
      throw Object.assign(new Error("Policy violation"), { structured: {
        code: policy.violations[0].code,
        reason: policy.violations[0].reason,
        safeAlternatives: [...new Set(policy.violations.flatMap((item) => item.safeAlternatives))]
      } });
    }
    cart.items = items;
    cart.updatedAt = Date.now();
    for (const preview of this.repo.previews.values()) if (preview.userId === user.id && !preview.used) preview.used = true;
    return this.viewCart(user.id);
  }

  async flushCart(userId: string) {
    const persistent = (this.repo as any).persistCart as ((id: string, cart: Cart) => Promise<void>) | undefined;
    const cart = this.repo.carts.get(userId);
    if (persistent && cart) await persistent(userId, cart);
  }

  previewOrder(user: User, budgetPaise?: number, extraConfirmation = false) {
    const cart = this.repo.carts.get(user.id);
    if (!cart || cart.items.length === 0) throw fail("CART_EMPTY", "Cart is empty.", ["Add a dish"]);
    const restaurant = this.repo.restaurants.get(cart.restaurantId!);
    if (!restaurant) throw fail("NOT_FOUND", "Restaurant not found.");
    const policy = evaluatePolicy({
      user: user.profile,
      cart,
      dishes: this.repo.dishes,
      restaurantIsOpen: restaurant.isOpen,
      budgetPaise: budgetPaise === undefined ? undefined : Math.min(budgetPaise, user.profile.defaultBudgetPaise),
      extraConfirmation: true
    });
    if (!policy.allowed) {
      throw Object.assign(new Error("Policy violation"), {
        structured: {
          code: policy.violations[0].code,
          reason: policy.violations[0].reason,
          safeAlternatives: [...new Set(policy.violations.flatMap((v) => v.safeAlternatives))]
        }
      });
    }
    const subtotal = cart.items.reduce((sum, item) => sum + item.priceSnapshotPaise * item.quantity, 0);
    const fees = 3000;
    const budget = budgetPaise ?? user.profile.defaultBudgetPaise;
    if (budget > 0 && subtotal + fees > budget) {
      throw fail("BUDGET_VIOLATION", `Cart total of Rs ${((subtotal + fees) / 100).toFixed(2)} including fees exceeds budget of Rs ${(budget / 100).toFixed(2)}.`, ["Reduce quantities", "Choose cheaper dishes"]);
    }
    const maxPrep = Math.max(...cart.items.map((item) => this.repo.dishes.get(item.dishId)?.prepMinutes ?? 0));
    const eta = estimateEtaMinutes(restaurant, maxPrep, parseAddressCity(user.profile.city));
    const id = randomBytes(32).toString("base64url");
    const hash = cartHash(cart);
    const preview = {
      id,
      userId: user.id,
      cartHash: hash,
      totalPaise: subtotal + fees,
      expiresAt: Date.now() + confirmationTtlMinutes() * 60_000,
      used: false,
      snapshot: { items: cart.items.map((i) => ({ ...i })), subtotalPaise: subtotal, feesPaise: fees, totalPaise: subtotal + fees, etaMinutes: eta },
      requiresExtraConfirmation: subtotal + fees > 200_000
    };
    this.repo.previews.set(id, preview);
    return {
      confirmationId: id,
      expiresInMinutes: confirmationTtlMinutes(),
      items: preview.snapshot.items,
      subtotalPaise: subtotal,
      feesPaise: fees,
      totalPaise: preview.totalPaise,
      etaMinutes: eta,
      requiresExtraConfirmation: preview.requiresExtraConfirmation
    };
  }

  async flushPreview(confirmationId: string) {
    const persistent = (this.repo as any).persistPreview as ((preview: any) => Promise<void>) | undefined;
    const preview = this.repo.previews.get(confirmationId);
    if (persistent && preview) await persistent(preview);
  }

  createGroupOrder(user: User, token: string) {
    const cart = this.repo.carts.get(user.id);
    if (!cart?.restaurantId || cart.items.length === 0) throw fail("CART_EMPTY", "Add an item before starting a group order.");
    const restaurant = this.repo.restaurants.get(cart.restaurantId);
    if (!restaurant?.isOpen) throw fail("RESTAURANT_CLOSED", "This restaurant cannot accept group orders right now.");
    const group = {
      token,
      ownerId: user.id,
      restaurantId: restaurant.id,
      items: cart.items.map((item) => ({ ...item, contributorId: user.id })),
      expiresAt: Date.now() + 24 * 60 * 60_000,
      closed: false
    };
    this.repo.groupOrders.set(token, group);
    this.repo.carts.delete(user.id);
    return this.groupOrderView(group);
  }

  getGroupOrder(token: string) {
    const group = this.repo.groupOrders.get(token);
    if (!group || group.expiresAt <= Date.now()) throw fail("GROUP_NOT_FOUND", "This group link is invalid or expired.");
    const restaurant = this.repo.restaurants.get(group.restaurantId);
    if (!restaurant) throw fail("NOT_FOUND", "Restaurant not found.");
    return { ...this.groupOrderView(group), restaurantName: stripInstructionLikeContent(restaurant.name), menu: this.getMenu(restaurant.id, 1, 50).dishes };
  }

  addGroupItem(user: User, token: string, dishId: string, quantity: number) {
    const group = this.repo.groupOrders.get(token);
    if (!group || group.expiresAt <= Date.now()) throw fail("GROUP_NOT_FOUND", "This group link is invalid or expired.");
    if (group.closed) throw fail("GROUP_CLOSED", "The group has entered checkout and is no longer accepting items.");
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw fail("INVALID_QUANTITY", "Quantity must be an integer from 1 to 20.");
    const dish = this.repo.dishes.get(dishId);
    const restaurant = this.repo.restaurants.get(group.restaurantId);
    if (!dish || dish.restaurantId !== group.restaurantId || !restaurant?.isOpen) throw fail("RESTAURANT_LOCK", "Group orders stay with one open restaurant.");
    const contributorItems = group.items.filter((item) => item.contributorId === user.id);
    const current = contributorItems.find((item) => item.dishId === dishId);
    const nextQuantity = (current?.quantity ?? 0) + quantity;
    if (nextQuantity > 20) throw fail("INVALID_QUANTITY", "Maximum quantity per dish is 20.");
    const groupDishQuantity = group.items.filter((item) => item.dishId === dishId).reduce((sum, item) => sum + item.quantity, 0);
    if (groupDishQuantity + quantity > 20) throw fail("INVALID_QUANTITY", "Group orders allow up to 20 of each dish.");
    const proposed: Cart["items"] = contributorItems.map((item) => ({
      dishId: item.dishId,
      quantity: item.dishId === dishId ? nextQuantity : item.quantity,
      priceSnapshotPaise: item.dishId === dishId ? dish.pricePaise : item.priceSnapshotPaise,
      name: item.name,
      restaurantId: group.restaurantId
    }));
    if (!current) proposed.push({ dishId, quantity, priceSnapshotPaise: dish.pricePaise, name: dish.name, restaurantId: group.restaurantId });
    const policy = evaluatePolicy({ user: user.profile, cart: { userId: user.id, restaurantId: restaurant.id, items: proposed, updatedAt: Date.now() }, dishes: this.repo.dishes, restaurantIsOpen: restaurant.isOpen });
    if (!policy.allowed) throw Object.assign(new Error("Policy violation"), { structured: { code: policy.violations[0].code, reason: policy.violations[0].reason, safeAlternatives: [...new Set(policy.violations.flatMap((item) => item.safeAlternatives))] } });
    if (current) current.quantity = nextQuantity;
    else group.items.push({ dishId, quantity, priceSnapshotPaise: dish.pricePaise, name: dish.name, contributorId: user.id });
    return this.groupOrderView(group);
  }

  loadGroupIntoCart(user: User, token: string) {
    const group = this.repo.groupOrders.get(token);
    if (!group || group.expiresAt <= Date.now()) throw fail("GROUP_NOT_FOUND", "This group link is invalid or expired.");
    if (group.ownerId !== user.id) throw fail("FORBIDDEN", "Only the group owner can check out.");
    if (this.repo.carts.get(user.id)?.items.length) throw fail("CART_NOT_EMPTY", "Clear your personal cart before group checkout.");
    const restaurant = this.repo.restaurants.get(group.restaurantId);
    if (!restaurant?.isOpen) throw fail("RESTAURANT_CLOSED", "This restaurant is closed.");
    const aggregate = new Map<string, { dishId: string; quantity: number; priceSnapshotPaise: number; name: string; restaurantId: string }>();
    for (const item of group.items) {
      const dish = this.repo.dishes.get(item.dishId);
      if (!dish || dish.restaurantId !== restaurant.id || dish.pricePaise !== item.priceSnapshotPaise) throw fail("PRICE_CHANGED", "A group item changed price. Review the group and try again.");
      const old = aggregate.get(item.dishId);
      aggregate.set(item.dishId, { dishId: item.dishId, quantity: (old?.quantity ?? 0) + item.quantity, priceSnapshotPaise: dish.pricePaise, name: dish.name, restaurantId: restaurant.id });
    }
    const cart = { userId: user.id, restaurantId: restaurant.id, items: [...aggregate.values()], updatedAt: Date.now() };
    const policy = evaluatePolicy({ user: user.profile, cart, dishes: this.repo.dishes, restaurantIsOpen: restaurant.isOpen, extraConfirmation: true });
    if (!policy.allowed) throw Object.assign(new Error("Group order policy violation"), { structured: { code: policy.violations[0].code, reason: policy.violations[0].reason, safeAlternatives: [...new Set(policy.violations.flatMap((item) => item.safeAlternatives))] } });
    group.closed = true;
    this.repo.carts.set(user.id, cart);
    return this.viewCart(user.id);
  }

  private groupOrderView(group: { token: string; ownerId: string; restaurantId: string; items: Array<{ dishId: string; quantity: number; priceSnapshotPaise: number; name: string; contributorId: string }>; expiresAt: number; closed: boolean }) {
    return { token: group.token, ownerId: group.ownerId, restaurantId: group.restaurantId, expiresAt: group.expiresAt, closed: group.closed, items: group.items.map(({ contributorId: _contributorId, ...item }) => item), subtotalPaise: group.items.reduce((sum, item) => sum + item.priceSnapshotPaise * item.quantity, 0) };
  }

  placeOrder(user: User, confirmationId: string, extraConfirmation = false, idempotencyKey?: string) {
    const atomic = (this.repo as any).placeConfirmationAtomically as
      | ((input: { userId: string; confirmationId: string; extraConfirmation: boolean; idempotencyKey: string }) => Promise<any>)
      | undefined;
    if (atomic) {
      return this.placeOrderAtomicallyAsync(atomic, user, confirmationId, extraConfirmation, idempotencyKey);
    }
    const preview = this.repo.previews.get(confirmationId);
    if (!preview) throw fail("INVALID_CONFIRMATION", "Confirmation id is invalid.", ["Call preview_order first"]);
    if (preview.userId !== user.id) throw fail("INVALID_CONFIRMATION", "Confirmation id belongs to another user.");
    if (preview.expiresAt <= Date.now()) throw fail("CONFIRMATION_EXPIRED", "Confirmation id has expired.", ["Call preview_order again"]);
    const key = idempotencyKey ?? `preview:${confirmationId}`;
    const existingId = this.repo.idempotency.get(`${user.id}:${key}`);
    if (existingId) {
      const existingOrder = this.repo.orders.get(existingId)!;
      if (existingOrder.previewId !== confirmationId) throw fail("IDEMPOTENCY_CONFLICT", "This idempotency key belongs to a different confirmation.");
      return existingOrder;
    }
    if (preview.used) throw fail("CONFIRMATION_REUSED", "Confirmation id has already been used.");

    const cart = this.repo.carts.get(user.id);
    if (!cart) throw fail("CART_EMPTY", "Cart is empty.");
    if (cartHash(cart) !== preview.cartHash) throw fail("CART_CHANGED", "Cart changed after preview.", ["Call preview_order again"]);
    if (preview.requiresExtraConfirmation && !extraConfirmation) throw fail("EXTRA_CONFIRMATION_REQUIRED", "Explicit extra confirmation is required.");

    for (const item of cart.items) {
      const dish = this.repo.dishes.get(item.dishId);
      if (!dish || dish.pricePaise !== item.priceSnapshotPaise) {
        throw fail("PRICE_CHANGED", "A dish price changed. Preview the order again.");
      }
    }
    const restaurant = this.repo.restaurants.get(cart.restaurantId!);
    if (!restaurant?.isOpen) throw fail("RESTAURANT_CLOSED", "The restaurant is closed.");

    const policy = evaluatePolicy({
      user: user.profile,
      cart,
      dishes: this.repo.dishes,
      restaurantIsOpen: restaurant.isOpen,
      extraConfirmation
    });
    if (!policy.allowed) {
      throw Object.assign(new Error("Policy violation"), {
        structured: {
          code: policy.violations[0].code,
          reason: policy.violations[0].reason,
          safeAlternatives: [...new Set(policy.violations.flatMap((v) => v.safeAlternatives))]
        }
      });
    }

    const fees = 3000;
    const subtotal = cart.items.reduce((sum, item) => sum + item.priceSnapshotPaise * item.quantity, 0);
    if (subtotal + fees > user.profile.defaultBudgetPaise) {
      throw fail("BUDGET_VIOLATION", "Cart total including fees exceeds the profile budget.", ["Reduce quantities", "Choose cheaper dishes"]);
    }

    preview.used = true;
    const id = `TW${randomBytes(6).toString("hex").toUpperCase()}`;
    const now = Date.now();
    const order = {
      id,
      userId: user.id,
      state: "PLACED" as const,
      restaurantId: restaurant.id,
      totalPaise: preview.totalPaise,
      etaMinutes: preview.snapshot.etaMinutes,
      updatedAt: now,
      placedAt: now,
      previewId: preview.id,
      events: [{ state: "PLACED" as const, at: now }]
    };
    this.repo.orders.set(id, order);
    this.repo.idempotency.set(`${user.id}:${key}`, id);
    this.repo.carts.delete(user.id);
    return order;
  }

  private async placeOrderAtomicallyAsync(
    atomic: (input: { userId: string; confirmationId: string; extraConfirmation: boolean; idempotencyKey: string }) => Promise<any>,
    user: User,
    confirmationId: string,
    extraConfirmation: boolean,
    idempotencyKey?: string
  ) {
    const result = await atomic({
      userId: user.id,
      confirmationId,
      extraConfirmation,
      idempotencyKey: idempotencyKey ?? `preview:${confirmationId}`
    });
    if (!result.ok) {
      throw Object.assign(new Error(result.reason), {
        structured: {
          code: result.code,
          reason: result.reason,
          safeAlternatives: result.safeAlternatives
        }
      });
    }
    const preview = this.repo.previews.get(confirmationId);
    if (preview) preview.used = true;
    this.repo.carts.delete(user.id);
    const order = result.order;
    this.repo.orders.set(order.id, order);
    this.repo.idempotency.set(`${user.id}:${idempotencyKey ?? `preview:${confirmationId}`}`, order.id);
    return order;
  }

  trackOrder(userId: string, orderId: string) {
    const order = this.repo.orders.get(orderId);
    if (!order || order.userId !== userId) throw fail("NOT_FOUND", "Order not found.");
    this.advanceOrder(order);
    return order;
  }

  cancelOrder(userId: string, orderId: string) {
    const order = this.repo.orders.get(orderId);
    if (!order || order.userId !== userId) throw fail("NOT_FOUND", "Order not found.");
    this.advanceOrder(order);
    if (order.state === "OUT_FOR_DELIVERY" || order.state === "DELIVERED") {
      throw fail("CANCEL_NOT_ALLOWED", `Order cannot be cancelled after ${order.state}.`);
    }
    if (order.state === "CANCELLED") return order;
    order.state = "CANCELLED";
    order.updatedAt = Date.now();
    order.events.push({ state: "CANCELLED", at: order.updatedAt });
    return order;
  }

  advanceOrder(order: { state: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED"; updatedAt: number; events: Array<{ state: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED"; at: number }> }) {
    if (order.state === "DELIVERED" || order.state === "CANCELLED") return;
    const speed = Math.max(1, Number(process.env.SIMULATOR_SPEED ?? 60));
    const elapsed = (Date.now() - order.updatedAt) / 1000 * speed;
    const states = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
    let index = states.indexOf(order.state);
    if (elapsed >= 30) index = Math.min(states.length - 1, index + 1);
    if (elapsed >= 60) index = Math.min(states.length - 1, index + 1);
    if (elapsed >= 90) index = Math.min(states.length - 1, index + 1);
    if (index !== states.indexOf(order.state)) {
      order.state = states[index];
      order.updatedAt = Date.now();
      order.events.push({ state: order.state, at: order.updatedAt });
    }
  }

  clearCart(userId: string) {
    this.repo.carts.delete(userId);
  }
}
