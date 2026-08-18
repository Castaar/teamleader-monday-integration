-- Run dit eenmalig tegen je Postgres database (Vercel Postgres / Neon).
-- bv. via: psql "$DATABASE_URL" -f sql/schema.sql

-- id is altijd 1: we houden maar 1 rij tokens bij (1 Teamleader-account gekoppeld).
CREATE TABLE IF NOT EXISTS teamleader_tokens (
  id INTEGER PRIMARY KEY,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS processed_quotations (
  quotation_id TEXT PRIMARY KEY,
  monday_item_id TEXT,
  monday_board_id TEXT,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
