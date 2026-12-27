import { Pool, type PoolClient } from "pg";
import { createHash, randomBytes } from "node:crypto";
import type { TransactionalConfirmationRepository } from "../../../packages/domain/src/repository.js";
import { evaluatePolicy, type Cart, type Dish, type UserProfile } from "../../../packages/domain/src/index.js";

export class PostgresConfirmationRepository implements TransactionalConfirmationRepository {
  readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      ssl: process.env.PGSSL === "require" ? { rejectUnauthorized: false } : undefined,
      max: 20
    });
  }

  async initializeSchema() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id text PRIMARY KEY, email text, address text, city text NOT NULL, diet text NOT NULL,
        allergens jsonb NOT NULL DEFAULT '[]', default_budget_paise integer NOT NULL,
        password_hash text, created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;
      CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (email) WHERE email IS NOT NULL;
      CREATE TABLE IF NOT EXISTS tokens (
        token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at timestamptz, revoked_at timestamptz
      );
      CREATE TABLE IF NOT EXISTS restaurants (
        id text PRIMARY KEY, name text NOT NULL, city text NOT NULL, cuisine text NOT NULL,
        description text NOT NULL, lat double precision NOT NULL, lng double precision NOT NULL,
        rating double precision NOT NULL, open_hours text NOT NULL, is_open boolean NOT NULL,
        price_band integer NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dishes (
        id text PRIMARY KEY, restaurant_id text NOT NULL REFERENCES restaurants(id),
        name text NOT NULL, veg_type text NOT NULL, jain_friendly boolean NOT NULL,
        spice_level integer NOT NULL, allergens jsonb NOT NULL DEFAULT '[]',
        may_contain jsonb NOT NULL DEFAULT '[]', allergens_known boolean NOT NULL,
        price_paise integer NOT NULL, prep_minutes integer NOT NULL, rating double precision NOT NULL
      );
      CREATE TABLE IF NOT EXISTS carts (
        user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        restaurant_id text REFERENCES restaurants(id), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS cart_items (
        user_id text NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
        dish_id text NOT NULL REFERENCES dishes(id), quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
        price_snapshot_paise integer NOT NULL, PRIMARY KEY (user_id, dish_id)
      );
      CREATE TABLE IF NOT EXISTS order_previews (
        id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id), cart_hash text NOT NULL,
        total_paise integer NOT NULL, expires_at timestamptz NOT NULL, used boolean NOT NULL DEFAULT false,
        snapshot jsonb NOT NULL, requires_extra_confirmation boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS orders (
        id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id),
        restaurant_id text NOT NULL REFERENCES restaurants(id), preview_id text NOT NULL REFERENCES order_previews(id),
        state text NOT NULL, total_paise integer NOT NULL, eta_minutes integer NOT NULL,
        placed_at timestamptz NOT NULL, updated_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS order_events (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        state text NOT NULL, created_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS idempotency_keys (
        user_id text NOT NULL, key text NOT NULL, order_id text NOT NULL REFERENCES orders(id),
        PRIMARY KEY (user_id, key)
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id text PRIMARY KEY, user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        messages jsonb NOT NULL DEFAULT '[]', updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  async loadAuthState() {
    const [users, tokens] = await Promise.all([
      this.pool.query("SELECT id,email,address,city,diet,allergens,default_budget_paise,password_hash FROM users"),
      this.pool.query("SELECT token_hash,user_id,expires_at FROM tokens WHERE revoked_at IS NULL")
    ]);
    return {
      users: users.rows.map((row) => ({
        id: row.id,
        email: row.email ?? undefined,
        passwordHash: row.password_hash ?? undefined,
        profile: {
          address: row.address ?? undefined,
          city: row.city,
          diet: row.diet,
          allergens: Array.isArray(row.allergens) ? row.allergens.map(String) : [],
          defaultBudgetPaise: Number(row.default_budget_paise)
        }
      })),
      tokens: tokens.rows.map((row) => ({
        hash: row.token_hash,
        userId: row.user_id,
        expiresAt: row.expires_at ? new Date(row.expires_at).getTime() : null
      }))
    };
  }

  async persistToken(hash: string, userId: string, expiresAt: number | null) {
    await this.pool.query(
      `INSERT INTO tokens (token_hash,user_id,expires_at,revoked_at) VALUES ($1,$2,$3,NULL)
       ON CONFLICT (token_hash) DO UPDATE SET expires_at=EXCLUDED.expires_at,revoked_at=NULL`,
      [hash, userId, expiresAt === null ? null : new Date(expiresAt)]
    );
  }

  async revokeToken(hash: string) {
    await this.pool.query("UPDATE tokens SET revoked_at=now() WHERE token_hash=$1", [hash]);
  }

  async persistUser(user: { id: string; email?: string; profile: any; passwordHash?: string }) {
    await this.pool.query(
      `INSERT INTO users (id,email,address,city,diet,allergens,default_budget_paise,password_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET email=EXCLUDED.email,address=EXCLUDED.address, city=EXCLUDED.city,
       diet=EXCLUDED.diet, allergens=EXCLUDED.allergens,
       default_budget_paise=EXCLUDED.default_budget_paise`,
      [user.id, user.email ?? null, user.profile.address ?? null, user.profile.city, user.profile.diet,
       JSON.stringify(user.profile.allergens), user.profile.defaultBudgetPaise, user.passwordHash ?? null]
    );
  }

  async persistCart(userId: string, cart: any) {
    await this.pool.query(
      `INSERT INTO carts (user_id,restaurant_id,updated_at) VALUES ($1,$2,to_timestamp($3/1000.0))
       ON CONFLICT (user_id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id,updated_at=EXCLUDED.updated_at`,
      [userId, cart.restaurantId, cart.updatedAt]
    );
    await this.pool.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);
    for (const item of cart.items) {
      await this.pool.query(
        `INSERT INTO cart_items (user_id,dish_id,quantity,price_snapshot_paise)
         VALUES ($1,$2,$3,$4)`,
        [userId, item.dishId, item.quantity, item.priceSnapshotPaise]
      );
    }
  }

  async clearCart(userId: string) {
    await this.pool.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);
    await this.pool.query("DELETE FROM carts WHERE user_id=$1", [userId]);
  }

  async syncDataset(restaurants: Iterable<any>, dishes: Iterable<any>) {
      for (const r of restaurants) {
        await this.pool.query(
          `INSERT INTO restaurants (id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,city=EXCLUDED.city,cuisine=EXCLUDED.cuisine,
           description=EXCLUDED.description,lat=EXCLUDED.lat,lng=EXCLUDED.lng,rating=EXCLUDED.rating,
           open_hours=EXCLUDED.open_hours,is_open=EXCLUDED.is_open,price_band=EXCLUDED.price_band`,
          [r.id,r.name,r.city,r.cuisine,r.description,r.lat,r.lng,r.rating,r.openHours,r.isOpen,r.priceBand]
        );
      }
      for (const d of dishes) {
        await this.pool.query(
          `INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,may_contain,allergens_known,price_paise,prep_minutes,rating)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id,name=EXCLUDED.name,
           veg_type=EXCLUDED.veg_type,jain_friendly=EXCLUDED.jain_friendly,spice_level=EXCLUDED.spice_level,
           allergens=EXCLUDED.allergens,may_contain=EXCLUDED.may_contain,allergens_known=EXCLUDED.allergens_known,
           price_paise=EXCLUDED.price_paise,prep_minutes=EXCLUDED.prep_minutes,rating=EXCLUDED.rating`,
          [d.id,d.restaurantId,d.name,d.vegType,d.jainFriendly,d.spiceLevel,
           JSON.stringify(d.allergens),JSON.stringify(d.mayContain),d.allergensKnown,d.pricePaise,d.prepMinutes,d.rating]
        );
      }
    }

  async persistPreview(preview: any) {
    await this.pool.query(
      `INSERT INTO order_previews
       (id,user_id,cart_hash,total_paise,expires_at,used,snapshot,requires_extra_confirmation)
       VALUES ($1,$2,$3,$4,to_timestamp($5/1000.0),$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET used=EXCLUDED.used,snapshot=EXCLUDED.snapshot`,
      [preview.id, preview.userId, preview.cartHash, preview.totalPaise, preview.expiresAt,
       preview.used, JSON.stringify(preview.snapshot), preview.requiresExtraConfirmation]
    );
  }

  async placeConfirmationAtomically(input: {
    userId: string;
    confirmationId: string;
    extraConfirmation: boolean;
    idempotencyKey: string;
  }): Promise<
    | { ok: true; order: any }
    | { ok: false; code: string; reason: string; safeAlternatives: string[] }
  > {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");

      const preview = await client.query(
        `SELECT id, user_id, cart_hash, total_paise, expires_at, used, snapshot, requires_extra_confirmation
         FROM order_previews WHERE id = $1 FOR UPDATE`,
        [input.confirmationId]
      );
      if (!preview.rowCount) {
        await client.query("ROLLBACK");
        return this.failure("INVALID_CONFIRMATION", "Confirmation id is invalid.", ["Call preview_order first"]);
      }

      const row = preview.rows[0];
      if (row.user_id !== input.userId) {
        await client.query("ROLLBACK");
        return this.failure("INVALID_CONFIRMATION", "Confirmation id belongs to another user.");
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await client.query("ROLLBACK");
        return this.failure("CONFIRMATION_EXPIRED", "Confirmation id has expired.", ["Call preview_order again"]);
      }
      if (row.requires_extra_confirmation && !input.extraConfirmation) {
        await client.query("ROLLBACK");
        return this.failure("EXTRA_CONFIRMATION_REQUIRED", "Explicit extra confirmation is required.");
      }

      const idem = await client.query(
        "SELECT order_id FROM idempotency_keys WHERE user_id = $1 AND key = $2",
        [input.userId, input.idempotencyKey]
      );
      if (idem.rowCount) {
        const order = await client.query(
          "SELECT id, user_id, restaurant_id, state, total_paise, eta_minutes, placed_at, updated_at, preview_id FROM orders WHERE id = $1",
          [idem.rows[0].order_id]
        );
        if (order.rows[0]?.preview_id !== input.confirmationId) {
          await client.query("ROLLBACK");
          return this.failure("IDEMPOTENCY_CONFLICT", "This idempotency key belongs to a different confirmation.");
        }
        await client.query("COMMIT");
        return { ok: true, order: this.toOrder(order.rows[0]) };
      }
      if (row.used) {
        await client.query("ROLLBACK");
        return this.failure("CONFIRMATION_REUSED", "Confirmation id has already been used.");
      }

      const cart = await client.query(
        `SELECT c.restaurant_id, ci.dish_id, ci.quantity, ci.price_snapshot_paise, d.name, d.price_paise, d.prep_minutes,
                d.veg_type, d.jain_friendly, d.allergens, d.may_contain, d.allergens_known
         FROM carts c
         JOIN cart_items ci ON ci.user_id = c.user_id
         JOIN dishes d ON d.id = ci.dish_id
         WHERE c.user_id = $1`,
        [input.userId]
      );
      if (!cart.rowCount) {
        await client.query("ROLLBACK");
        return this.failure("CART_EMPTY", "Cart is empty.");
      }

      const items = cart.rows.map((r) => ({
        dishId: r.dish_id,
        quantity: r.quantity,
        priceSnapshotPaise: r.price_snapshot_paise,
        name: r.name,
        restaurantId: r.restaurant_id
      }));
      const canonical = JSON.stringify({
        restaurantId: cart.rows[0].restaurant_id,
        items: items
          .map((i) => [i.dishId, i.quantity, i.priceSnapshotPaise])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      });
      const cartHash = createHash("sha256").update(canonical).digest("hex");
      if (cartHash !== row.cart_hash) {
        await client.query("ROLLBACK");
        return this.failure("CART_CHANGED", "Cart changed after preview.", ["Call preview_order again"]);
      }
      if (cart.rows.some((r) => r.price_paise !== r.price_snapshot_paise)) {
        await client.query("ROLLBACK");
        return this.failure("PRICE_CHANGED", "A dish price changed.", ["Call preview_order again"]);
      }

      const userRow = await client.query(
        "SELECT city,diet,allergens,default_budget_paise FROM users WHERE id=$1",
        [input.userId]
      );
      const restaurantRow = await client.query(
        "SELECT is_open FROM restaurants WHERE id=$1",
        [cart.rows[0].restaurant_id]
      );
      if (!restaurantRow.rowCount || !restaurantRow.rows[0].is_open) {
        await client.query("ROLLBACK");
        return this.failure("RESTAURANT_CLOSED", "The restaurant is closed.");
      }
      if (!userRow.rowCount) {
        await client.query("ROLLBACK");
        return this.failure("UNAUTHORIZED", "User profile not found.");
      }
      const user = userRow.rows[0];
      const profile: UserProfile = {
        city: String(user.city),
        diet: user.diet,
        allergens: Array.isArray(user.allergens) ? user.allergens.map(String) : [],
        defaultBudgetPaise: Number(user.default_budget_paise)
      };
      const policyCart: Cart = {
        userId: input.userId,
        restaurantId: cart.rows[0].restaurant_id,
        updatedAt: Date.now(),
        items
      };
      const dishes = new Map<string, Dish>(cart.rows.map((row) => [row.dish_id, {
        id: row.dish_id,
        restaurantId: row.restaurant_id,
        name: row.name,
        vegType: row.veg_type,
        jainFriendly: row.jain_friendly,
        spiceLevel: 0,
        allergens: Array.isArray(row.allergens) ? row.allergens.map(String) : [],
        mayContain: Array.isArray(row.may_contain) ? row.may_contain.map(String) : [],
        allergensKnown: row.allergens_known,
        pricePaise: row.price_paise,
        prepMinutes: row.prep_minutes,
        rating: 0
      }]));
      const policy = evaluatePolicy({
        user: profile,
        cart: policyCart,
        dishes,
        restaurantIsOpen: true,
        extraConfirmation: input.extraConfirmation
      });
      if (!policy.allowed) {
        await client.query("ROLLBACK");
        const violation = policy.violations[0];
        return this.failure(
          violation.code,
          violation.reason,
          [...new Set(policy.violations.flatMap((item) => item.safeAlternatives))]
        );
      }

      const subtotalPaise = items.reduce((sum, item) => sum + item.priceSnapshotPaise * item.quantity, 0);
      if (subtotalPaise + 3000 > profile.defaultBudgetPaise) {
        await client.query("ROLLBACK");
        return this.failure("BUDGET_VIOLATION", "Cart total including fees exceeds the profile budget.", ["Reduce quantities", "Choose cheaper dishes"]);
      }

      const snapshot = row.snapshot as { etaMinutes: number };
      const orderId = `TW${randomBytes(6).toString("hex").toUpperCase()}`;
      const now = new Date();
      await client.query(
        `UPDATE order_previews SET used = true WHERE id = $1`,
        [input.confirmationId]
      );
      await client.query(
        `INSERT INTO orders
         (id, user_id, restaurant_id, preview_id, state, total_paise, eta_minutes, placed_at, updated_at)
         VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7,$7)`,
        [orderId, input.userId, cart.rows[0].restaurant_id, input.confirmationId, row.total_paise, snapshot.etaMinutes, now]
      );
      await client.query(
        "INSERT INTO order_events (order_id, state, created_at) VALUES ($1,'PLACED',$2)",
        [orderId, now]
      );
      await client.query(
        "INSERT INTO idempotency_keys (user_id, key, order_id) VALUES ($1,$2,$3)",
        [input.userId, input.idempotencyKey, orderId]
      );
      await client.query("DELETE FROM cart_items WHERE user_id = $1", [input.userId]);
      await client.query("DELETE FROM carts WHERE user_id = $1", [input.userId]);
      await client.query("COMMIT");
      return {
        ok: true,
        order: {
          id: orderId,
          userId: input.userId,
          state: "PLACED",
          restaurantId: cart.rows[0].restaurant_id,
          totalPaise: row.total_paise,
          etaMinutes: snapshot.etaMinutes,
          updatedAt: now.getTime(),
          placedAt: now.getTime(),
          previewId: input.confirmationId,
          events: [{ state: "PLACED", at: now.getTime() }]
        }
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private failure(code: string, reason: string, safeAlternatives: string[] = []) {
    return { ok: false as const, code, reason, safeAlternatives };
  }

  private toOrder(row: any) {
    return {
      id: row.id,
      userId: row.user_id,
      state: row.state,
      restaurantId: row.restaurant_id,
      totalPaise: row.total_paise,
      etaMinutes: row.eta_minutes,
      updatedAt: new Date(row.updated_at).getTime(),
      placedAt: new Date(row.placed_at).getTime(),
      previewId: row.preview_id,
      events: []
    };
  }

  async persistSession(sessionId: string, userId: string, messages: Array<{ role: "user" | "assistant"; text: string; at: number }>) {
    await this.pool.query(
      `INSERT INTO sessions (id,user_id,messages,updated_at) VALUES ($1,$2,$3,now())
       ON CONFLICT (id) DO UPDATE SET messages=EXCLUDED.messages,updated_at=now()`,
      [sessionId, userId, JSON.stringify(messages)]
    );
  }

  async advanceOrders() {
    const speed = Math.max(1, Number(process.env.SIMULATOR_SPEED ?? 60));
    const result = await this.pool.query(
      `SELECT id,state,updated_at FROM orders
       WHERE state NOT IN ('DELIVERED','CANCELLED')`
    );
    const states = ["PLACED","ACCEPTED","PREPARING","OUT_FOR_DELIVERY","DELIVERED"];
    for (const row of result.rows) {
      const elapsedSeconds = (Date.now() - new Date(row.updated_at).getTime()) / 1000 * speed;
      if (elapsedSeconds < 30) continue;
      let index = states.indexOf(row.state);
      index = Math.min(states.length - 1, index + 1);
      const next = states[index];
      const now = new Date();
      await this.pool.query(
        "UPDATE orders SET state=$1,updated_at=$2 WHERE id=$3",
        [next, now, row.id]
      );
      await this.pool.query(
        "INSERT INTO order_events (order_id,state,created_at) VALUES ($1,$2,$3)",
        [row.id, next, now]
      );
    }
  }

  async listOrders(userId: string) {
    const result = await this.pool.query(
      `SELECT o.id,o.user_id,o.restaurant_id,r.name AS restaurant_name,o.state,o.total_paise,o.eta_minutes,o.placed_at,o.updated_at,o.preview_id,p.snapshot
       FROM orders o JOIN restaurants r ON r.id=o.restaurant_id JOIN order_previews p ON p.id=o.preview_id
       WHERE o.user_id=$1 ORDER BY o.placed_at DESC`,
      [userId]
    );
    return result.rows.map((row) => ({ ...this.toOrder(row), restaurantName: row.restaurant_name, items: row.snapshot?.items ?? [] }));
  }

  async getOrder(userId: string, orderId: string) {
    await this.advanceOrders();
    const result = await this.pool.query(
      `SELECT id,user_id,restaurant_id,state,total_paise,eta_minutes,placed_at,updated_at,preview_id
       FROM orders WHERE user_id=$1 AND id=$2`,
      [userId, orderId]
    );
    if (!result.rowCount) return null;
    const events = await this.pool.query(
      "SELECT state,created_at FROM order_events WHERE order_id=$1 ORDER BY created_at",
      [orderId]
    );
    return { ...this.toOrder(result.rows[0]), events: events.rows.map((event) => ({ state: event.state, at: new Date(event.created_at).getTime() })) };
  }

  async cancelOrder(userId: string, orderId: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const selected = await client.query(
        "SELECT id,state FROM orders WHERE user_id=$1 AND id=$2 FOR UPDATE",
        [userId, orderId]
      );
      if (!selected.rowCount) {
        await client.query("ROLLBACK");
        return { error: "NOT_FOUND", reason: "Order not found." };
      }
      const state = selected.rows[0].state;
      if (["OUT_FOR_DELIVERY","DELIVERED"].includes(state)) {
        await client.query("ROLLBACK");
        return { error: "CANCEL_NOT_ALLOWED", reason: `Order cannot be cancelled after ${state}.` };
      }
      const now = new Date();
      await client.query("UPDATE orders SET state='CANCELLED',updated_at=$1 WHERE id=$2",[now,orderId]);
      await client.query("INSERT INTO order_events (order_id,state,created_at) VALUES ($1,'CANCELLED',$2)",[orderId,now]);
      await client.query("COMMIT");
      return { order: await this.getOrder(userId, orderId) };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async loadSession(sessionId: string, userId: string) {
    const result = await this.pool.query(
      "SELECT messages FROM sessions WHERE id=$1 AND user_id=$2",
      [sessionId, userId]
    );
    return result.rowCount ? result.rows[0].messages as Array<{ role: "user" | "assistant"; text: string; at: number }> : null;
  }

  async close() {
    await this.pool.end();
  }
}
