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

-- Koppelt een Teamleader-gebruiker aan zijn eigen persoonlijke Monday API-token,
-- zodat items/briefings namens de juiste persoon aangemaakt worden i.p.v. altijd
-- via 1 gedeeld account. Wie hier niet in staat: valt terug op MONDAY_API_TOKEN.
CREATE TABLE IF NOT EXISTS monday_user_tokens (
  teamleader_user_id TEXT PRIMARY KEY,
  teamleader_user_name TEXT,
  monday_api_token TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
