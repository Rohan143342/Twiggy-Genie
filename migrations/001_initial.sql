CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  email text UNIQUE,
  address text,
  city text NOT NULL,
  diet text NOT NULL,
  allergens jsonb NOT NULL DEFAULT '[]',
  default_budget_paise integer NOT NULL,
  password_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tokens (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz,
  revoked_at timestamptz
);

CREATE TABLE IF NOT EXISTS restaurants (
  id text PRIMARY KEY,
  name text NOT NULL,
  city text NOT NULL,
  cuisine text NOT NULL,
  description text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  rating double precision NOT NULL,
  open_hours text NOT NULL,
  is_open boolean NOT NULL,
  price_band integer NOT NULL
);

CREATE TABLE IF NOT EXISTS dishes (
  id text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  name text NOT NULL,
  veg_type text NOT NULL,
  jain_friendly boolean NOT NULL,
  spice_level integer NOT NULL,
  allergens jsonb NOT NULL DEFAULT '[]',
  may_contain jsonb NOT NULL DEFAULT '[]',
  allergens_known boolean NOT NULL,
  price_paise integer NOT NULL,
  prep_minutes integer NOT NULL,
  rating double precision NOT NULL
);

CREATE TABLE IF NOT EXISTS carts (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id text NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  price_snapshot_paise integer NOT NULL,
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_previews (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id),
  cart_hash text NOT NULL,
  total_paise integer NOT NULL,
  expires_at timestamptz NOT NULL,
  used boolean NOT NULL DEFAULT false,
  snapshot jsonb NOT NULL,
  requires_extra_confirmation boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id),
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  preview_id text NOT NULL REFERENCES order_previews(id),
  state text NOT NULL,
  total_paise integer NOT NULL,
  eta_minutes integer NOT NULL,
  placed_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  state text NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id text NOT NULL REFERENCES users(id),
  key text NOT NULL,
  order_id text NOT NULL REFERENCES orders(id),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  messages jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
