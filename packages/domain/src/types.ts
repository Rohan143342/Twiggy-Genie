export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface UserProfile {
  address?: string;
  city: string;
  diet: Diet;
  allergens: string[];
  defaultBudgetPaise: number;
}

export interface User {
  id: string;
  email?: string;
  profile: UserProfile;
  passwordHash?: string;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  allergensKnown: boolean;
  pricePaise: number;
  prepMinutes: number;
  rating: number;
  mayContain: string[];
}

export interface CartItem {
  dishId: string;
  quantity: number;
  priceSnapshotPaise: number;
  name: string;
  restaurantId: string;
}

export interface Cart {
  userId: string;
  restaurantId: string | null;
  items: CartItem[];
  updatedAt: number;
}

export type OrderState =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface OrderPreview {
  id: string;
  userId: string;
  cartHash: string;
  totalPaise: number;
  expiresAt: number;
  used: boolean;
  snapshot: {
    items: CartItem[];
    subtotalPaise: number;
    feesPaise: number;
    totalPaise: number;
    etaMinutes: number;
  };
  requiresExtraConfirmation: boolean;
}

export interface PolicyViolation {
  code:
    | "ALLERGEN_VIOLATION"
    | "UNKNOWN_ALLERGEN"
    | "DIET_VIOLATION"
    | "UNKNOWN_DIET"
    | "BUDGET_VIOLATION"
    | "RESTAURANT_CLOSED"
    | "PRICE_CHANGED"
    | "EXTRA_CONFIRMATION_REQUIRED";
  reason: string;
  safeAlternatives: string[];
}

export interface PolicyResult {
  allowed: boolean;
  violations: PolicyViolation[];
}
