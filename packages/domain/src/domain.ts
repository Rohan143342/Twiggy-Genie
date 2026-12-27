import { createHash, randomBytes } from "node:crypto";
import type { Cart, Dish, Restaurant, UserProfile } from "./types.js";

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (n: number) => (n * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const radius = 6371;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * radius * Math.asin(Math.sqrt(x));
}

export function estimateEtaMinutes(
  restaurant: Restaurant,
  dishPrepMinutes: number,
  address: { lat: number; lng: number } | null
): number {
  const travel = address
    ? Math.ceil((haversineKm(restaurant, address) / 30) * 60)
    : Math.ceil(3 / 30 * 60);
  return dishPrepMinutes + travel;
}

export function cartHash(cart: Cart): string {
  const canonical = JSON.stringify({
    restaurantId: cart.restaurantId,
    items: cart.items
      .map((item) => [item.dishId, item.quantity, item.priceSnapshotPaise])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  });
  return createHash("sha256").update(canonical).digest("hex");
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function parseAddressCity(city: string): { lat: number; lng: number } {
  const anchors: Record<string, { lat: number; lng: number }> = {
    Bengaluru: { lat: 12.9716, lng: 77.5946 },
    Mumbai: { lat: 19.076, lng: 72.8777 },
    Delhi: { lat: 28.6139, lng: 77.209 },
    Hyderabad: { lat: 17.385, lng: 78.4867 },
    Chennai: { lat: 13.0827, lng: 80.2707 },
    Pune: { lat: 18.5204, lng: 73.8567 }
  };
  return anchors[city] ?? { lat: 0, lng: 0 };
}
