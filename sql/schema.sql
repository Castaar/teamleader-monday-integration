-- Run dit eenmalig tegen je Postgres database (Vercel Postgres / Neon).
-- bv. via: psql "$DATABASE_URL" -f sql/schema.sql

-- 1 rij per gekoppeld Teamleader-account: id 1 = Castaar, id 2 = Stiksel
-- (zie TEAMLEADER_ACCOUNTS in src/lib/accounts.ts).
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
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Laatst gesynct "text"-veld van de offerte, om nadien toegevoegde
  -- opmerkingen (via deal.updated) te detecteren en als update door te sturen.
  last_remark TEXT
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
