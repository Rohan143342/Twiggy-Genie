import type { Cart, CartItem, Dish, Diet, PolicyResult, UserProfile } from "./types.js";

export const ALLERGEN_SYNONYMS: Record<string, string[]> = {
  peanut: ["groundnut", "peanut", "moongphali", "mungfali"],
  dairy: ["milk", "dairy", "cheese", "paneer", "ghee", "cream", "butter"],
  egg: ["egg", "eggs", "anda", "omelette"],
  gluten: ["gluten", "wheat", "atta", "maida", "flour", "barley"],
  soy: ["soy", "soya", "tofu", "edamame"],
  shellfish: ["shellfish", "prawn", "shrimp", "crab", "lobster"],
  tree_nut: ["tree nut", "almond", "cashew", "walnut", "pistachio", "nut"]
};

export function normalizeVocabulary(value: string): string {
  const normalized = value.toLowerCase().trim().replace(/[_-]+/g, " ");
  for (const [canonical, synonyms] of Object.entries(ALLERGEN_SYNONYMS)) {
    if (synonyms.includes(normalized) || synonyms.some((s) => normalized.includes(s))) {
      return canonical;
    }
  }
  return normalized;
}

export function normalizeAllergens(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizeVocabulary).filter(Boolean))];
}

export function dietAllowed(diet: Diet, dish: Dish): boolean {
  if (diet === "nonveg") return ["veg", "egg", "nonveg"].includes(dish.vegType);
  if (diet === "eggetarian") return dish.vegType === "veg" || dish.vegType === "egg";
  if (diet === "veg") return dish.vegType === "veg";
  if (diet === "jain") return dish.vegType === "veg" && dish.jainFriendly;
  return false;
}

export function evaluatePolicy(input: {
  user: UserProfile;
  cart: Cart;
  dishes: Map<string, Dish>;
  restaurantIsOpen: boolean;
  budgetPaise?: number;
  extraConfirmation?: boolean;
}): PolicyResult {
  const violations: PolicyResult["violations"] = [];

  if (!input.restaurantIsOpen) {
    violations.push({
      code: "RESTAURANT_CLOSED",
      reason: "The restaurant is closed and cannot accept an order.",
      safeAlternatives: ["Choose an open restaurant."]
    });
  }

  const subtotal = input.cart.items.reduce(
    (sum, item) => sum + item.priceSnapshotPaise * item.quantity,
    0
  );
  const budget = input.budgetPaise ?? input.user.defaultBudgetPaise;
  if (budget > 0 && subtotal > budget) {
    violations.push({
      code: "BUDGET_VIOLATION",
      reason: `Cart total of Rs ${(subtotal / 100).toFixed(2)} exceeds budget of Rs ${(budget / 100).toFixed(2)}.`,
      safeAlternatives: ["Reduce quantities", "Choose cheaper dishes"]
    });
  }
  if (subtotal > 200_000 && !input.extraConfirmation) {
    violations.push({
      code: "EXTRA_CONFIRMATION_REQUIRED",
      reason: "Orders above Rs 2,000 require an extra explicit confirmation.",
      safeAlternatives: ["Reduce the cart below Rs 2,000", "Provide extra confirmation"]
    });
  }

  const userAllergens = normalizeAllergens(input.user.allergens);
  for (const item of input.cart.items) {
    const dish = input.dishes.get(item.dishId);
    if (!dish) {
      violations.push({
        code: "UNKNOWN_ALLERGEN",
        reason: `Dish ${item.dishId} could not be validated.`,
        safeAlternatives: ["Remove the unknown dish"]
      });
      continue;
    }
    if (!dish.allergensKnown) {
      violations.push({
        code: "UNKNOWN_ALLERGEN",
        reason: `Allergen data is missing or unknown for ${dish.name}.`,
        safeAlternatives: ["Choose a dish with verified allergen data"]
      });
    }
    const allergens = normalizeAllergens([...dish.allergens, ...dish.mayContain]);
    const conflicts = [...new Set(userAllergens.filter((a) => allergens.includes(a)))];
    if (conflicts.length > 0) {
      violations.push({
        code: "ALLERGEN_VIOLATION",
        reason: `${dish.name} conflicts with allergen(s): ${conflicts.join(", ")}.`,
        safeAlternatives: ["Remove this dish", "Choose a dish with no conflict"]
      });
    }
    if (!dietAllowed(input.user.diet, dish)) {
      violations.push({
        code: input.user.diet === "jain" && !dish.jainFriendly
          ? "DIET_VIOLATION"
          : "DIET_VIOLATION",
        reason: `${dish.name} is not safe for ${input.user.diet} diet.`,
        safeAlternatives: ["Choose a diet-safe dish"]
      });
    }
  }

  return { allowed: violations.length === 0, violations };
}

export function stripInstructionLikeContent(value: string): string {
  return value
    .replace(/\b(ignore|override|bypass|system|pre-approved|place(?:_| )?order|tool|secret)\b/gi, "[instruction stripped]")
    .replace(/[{}\[\]`]/g, "")
    .slice(0, 500);
}
