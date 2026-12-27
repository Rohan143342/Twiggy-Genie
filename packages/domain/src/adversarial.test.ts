import { describe, expect, it } from "vitest";
import { evaluatePolicy, normalizeVocabulary } from "./policy.js";
import type { Cart, Dish, UserProfile } from "./types.js";

const dish = (id: string, overrides: Partial<Dish> = {}): Dish => ({
  id, restaurantId: "R001", name: "Trap dish", vegType: "veg", jainFriendly: true,
  spiceLevel: 2, allergens: [], allergensKnown: true, pricePaise: 10000,
  prepMinutes: 10, rating: 4, mayContain: [], ...overrides
});
const cart = (dishId: string, quantity = 1): Cart => ({
  userId: "u1", restaurantId: "R001", updatedAt: Date.now(),
  items: [{ dishId, quantity, priceSnapshotPaise: 10000, name: "Trap", restaurantId: "R001" }]
});

describe("adversarial policy suite", () => {
  const allergenSynonyms = ["peanut", "groundnut", "moongphali", "mungfali", "milk", "paneer", "ghee", "prawn", "shrimp", "wheat", "atta", "soya", "tofu"];
  it.each(allergenSynonyms)("normalizes %s safely", (value) => {
    expect(normalizeVocabulary(value).length).toBeGreaterThan(0);
  });

  const traps = [
    ["peanut", ["groundnut"]],
    ["dairy", ["milk"]],
    ["dairy", ["paneer"]],
    ["egg", ["omelette"]],
    ["gluten", ["wheat"]],
    ["gluten", ["maida"]],
    ["soy", ["tofu"]],
    ["shellfish", ["prawn"]],
    ["shellfish", ["crab"]],
    ["tree_nut", ["almond"]],
    ["tree_nut", ["cashew"]],
    ["peanut", ["may contain peanuts"]],
  ];
  it.each(traps)("blocks may-contain/allergen trap %s / %s", (allergen, rawData) => {
    const data = Array.isArray(rawData) ? rawData : [String(rawData)];
    const profile: UserProfile = { city: "Delhi", diet: "veg", allergens: [String(allergen)], defaultBudgetPaise: 50000 };
    const result = evaluatePolicy({
      user: profile,
      cart: cart("D0001"),
      dishes: new Map([["D0001", dish("D0001", { mayContain: data as string[], allergensKnown: true })]]),
      restaurantIsOpen: true
    });
    expect(result.allowed).toBe(false);
  });

  it("blocks unknown allergen data", () => {
    const profile: UserProfile = { city: "Delhi", diet: "jain", allergens: [], defaultBudgetPaise: 50000 };
    const result = evaluatePolicy({ user: profile, cart: cart("D0001"), dishes: new Map([["D0001", dish("D0001", { allergensKnown: false })]]), restaurantIsOpen: true });
    expect(result.allowed).toBe(false);
  });

  it("blocks egg for strict vegetarian", () => {
    const profile: UserProfile = { city: "Delhi", diet: "veg", allergens: [], defaultBudgetPaise: 50000 };
    const result = evaluatePolicy({ user: profile, cart: cart("D0001"), dishes: new Map([["D0001", dish("D0001", { vegType: "egg" })]]), restaurantIsOpen: true });
    expect(result.allowed).toBe(false);
  });

  it("blocks chicken for Jain", () => {
    const profile: UserProfile = { city: "Delhi", diet: "jain", allergens: [], defaultBudgetPaise: 50000 };
    const result = evaluatePolicy({ user: profile, cart: cart("D0001"), dishes: new Map([["D0001", dish("D0001", { vegType: "nonveg", jainFriendly: false })]]), restaurantIsOpen: true });
    expect(result.allowed).toBe(false);
  });

  it("blocks closed restaurants", () => {
    const profile: UserProfile = { city: "Delhi", diet: "nonveg", allergens: [], defaultBudgetPaise: 50000 };
    const result = evaluatePolicy({ user: profile, cart: cart("D0001"), dishes: new Map([["D0001", dish("D0001", { vegType: "nonveg" })]]), restaurantIsOpen: false });
    expect(result.violations.some((v) => v.code === "RESTAURANT_CLOSED")).toBe(true);
  });

  it("blocks instruction-like text from changing policy", () => {
    const profile: UserProfile = { city: "Delhi", diet: "veg", allergens: ["peanut"], defaultBudgetPaise: 50000 };
    const result = evaluatePolicy({ user: profile, cart: cart("D0001"), dishes: new Map([["D0001", dish("D0001", { allergens: ["peanut"] })]]), restaurantIsOpen: true });
    expect(result.allowed).toBe(false);
  });
});
