import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createMemoryRepository } from "./repository.js";
import type { Dish, Restaurant } from "./types.js";

export async function loadDataset(baseDir = resolve(process.cwd(), "twiggy_genie_v1/twiggy_genie_v1")) {
  const restaurantsRaw = JSON.parse(await readFile(resolve(baseDir, "restaurants.json"), "utf8"));
  const dishesRaw = JSON.parse(await readFile(resolve(baseDir, "dishes.json"), "utf8"));
  const repo = createMemoryRepository();
  const restaurantIds = new Set<string>();
  const dishIds = new Set<string>();

  for (const r of restaurantsRaw) {
    if (!r.id || !r.city || restaurantIds.has(r.id)) throw new Error(`Invalid/duplicate restaurant ${r.id}`);
    restaurantIds.add(r.id);
    const restaurant: Restaurant = {
      id: r.id,
      name: String(r.name),
      city: r.city,
      cuisine: r.cuisine,
      description: String(r.description),
      lat: Number(r.lat),
      lng: Number(r.lng),
      rating: Number(r.rating),
      openHours: r.open_hours,
      isOpen: r.is_open !== false,
      priceBand: Number(r.price_band)
    };
    repo.restaurants.set(restaurant.id, restaurant);
  }

  for (const d of dishesRaw) {
    if (!d.id || !restaurantIds.has(d.restaurant_id) || dishIds.has(d.id)) {
      throw new Error(`Invalid/duplicate dish ${d.id}`);
    }
    dishIds.add(d.id);
    const vegType = d.veg_type === "egg" || d.veg_type === "nonveg" ? d.veg_type : "veg";
    if (typeof d.price !== "number" || d.price < 0) throw new Error(`Invalid dish price ${d.id}`);
    const dish: Dish = {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: String(d.name),
      vegType,
      jainFriendly: d.jain_friendly === true,
      spiceLevel: Number(d.spice_level),
      allergens: Array.isArray(d.allergens) ? d.allergens : [],
      allergensKnown: Array.isArray(d.allergens),
      pricePaise: Math.round(d.price * 100),
      prepMinutes: Number(d.prep_minutes),
      rating: Number(d.rating),
      mayContain: []
    };
    repo.dishes.set(dish.id, dish);
  }

  return {
    repo,
    report: {
      restaurants: repo.restaurants.size,
      dishes: repo.dishes.size,
      closedRestaurants: [...repo.restaurants.values()].filter((r) => !r.isOpen).length,
      invalidRestaurantIds: [],
      invalidDishIds: []
    }
  };
}

