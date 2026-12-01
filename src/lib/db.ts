// Postgres client (Vercel Postgres / Neon). Zie sql/schema.sql voor het schema.
import { sql } from "@vercel/postgres";
import { DEFAULT_ACCOUNT, TEAMLEADER_ACCOUNTS, type TeamleaderAccount } from "@/lib/accounts";

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export async function saveTeamleaderTokens(tokens: {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}, account: TeamleaderAccount = DEFAULT_ACCOUNT) {
  const rowId = TEAMLEADER_ACCOUNTS[account].tokenRowId;
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);

  await sql`
    INSERT INTO teamleader_tokens (id, access_token, refresh_token, expires_at, updated_at)
    VALUES (${rowId}, ${tokens.access_token}, ${tokens.refresh_token}, ${expiresAt.toISOString()}, now())
    ON CONFLICT (id)
    DO UPDATE SET
      access_token = EXCLUDED.access_token,
      refresh_token = EXCLUDED.refresh_token,
      expires_at = EXCLUDED.expires_at,
      updated_at = now()
  `;

  console.log(`[db] Teamleader tokens (${account}) opgeslagen, verlopen op`, expiresAt.toISOString());
}

export async function getTeamleaderTokens(
  account: TeamleaderAccount = DEFAULT_ACCOUNT
): Promise<StoredTokens | null> {
  const rowId = TEAMLEADER_ACCOUNTS[account].tokenRowId;
  const { rows } = await sql`
    SELECT access_token, refresh_token, expires_at FROM teamleader_tokens WHERE id = ${rowId}
  `;

  if (rows.length === 0) return null;

  return {
    accessToken: rows[0].access_token,
    refreshToken: rows[0].refresh_token,
    expiresAt: new Date(rows[0].expires_at),
  };
}

// Atomisch "claimen" van een offerte vóór de verwerking: Teamleader stuurt bij
// één goedkeuring vaak deal.won, deal.moved en deal.updated vlak na elkaar, die
// parallel binnenkomen. Enkel de request die de rij effectief invoegt, maakt de
// Monday-items aan; de andere zien dat ze verloren hebben en stoppen.
export async function claimQuotation(quotationId: string): Promise<boolean> {
  const { rows } = await sql`
    INSERT INTO processed_quotations (quotation_id)
    VALUES (${quotationId})
    ON CONFLICT (quotation_id) DO NOTHING
    RETURNING quotation_id
  `;
  return rows.length > 0;
}

// Claim terug vrijgeven als de verwerking mislukt, zodat een volgende webhook
// (of Teamleader's retry) het opnieuw kan proberen.
export async function releaseQuotationClaim(quotationId: string) {
  await sql`
    DELETE FROM processed_quotations WHERE quotation_id = ${quotationId} AND monday_item_id IS NULL
  `;
}

export async function markQuotationProcessed(
  quotationId: string,
  mondayItemId: string,
  mondayBoardId: string,
  initialRemark: string | null = null
) {
  await sql`
    INSERT INTO processed_quotations (quotation_id, monday_item_id, monday_board_id, last_remark)
    VALUES (${quotationId}, ${mondayItemId}, ${mondayBoardId}, ${initialRemark})
    ON CONFLICT (quotation_id) DO UPDATE SET
      monday_item_id = EXCLUDED.monday_item_id,
      monday_board_id = EXCLUDED.monday_board_id,
      last_remark = EXCLUDED.last_remark
  `;
}

export interface ProcessedQuotation {
  quotationId: string;
  mondayItemIds: string[];
  lastRemark: string | null;
}

// Zoekt een reeds verwerkte offerte op via het gekoppelde deal (nodig bij
// deal.updated: we kennen dan enkel de deal-ID, niet de offerte-ID rechtstreeks).
export async function getProcessedQuotation(quotationId: string): Promise<ProcessedQuotation | null> {
  const { rows } = await sql`
    SELECT quotation_id, monday_item_id, last_remark FROM processed_quotations WHERE quotation_id = ${quotationId}
  `;
  if (rows.length === 0) return null;
  return {
    quotationId: rows[0].quotation_id,
    // NULL = geclaimd maar nog in verwerking (zie claimQuotation).
    mondayItemIds: ((rows[0].monday_item_id as string | null) ?? "").split(",").filter(Boolean),
    lastRemark: rows[0].last_remark,
  };
}

export async function updateQuotationRemark(quotationId: string, remark: string) {
  await sql`
    UPDATE processed_quotations SET last_remark = ${remark} WHERE quotation_id = ${quotationId}
  `;
}

export async function getMondayTokenForTeamleaderUser(
  teamleaderUserId: string
): Promise<string | null> {
  const { rows } = await sql`
    SELECT monday_api_token FROM monday_user_tokens WHERE teamleader_user_id = ${teamleaderUserId}
  `;
  return rows.length > 0 ? rows[0].monday_api_token : null;
}

export async function saveMondayTokenForTeamleaderUser(
  teamleaderUserId: string,
  teamleaderUserName: string,
  mondayApiToken: string
) {
  await sql`
    INSERT INTO monday_user_tokens (teamleader_user_id, teamleader_user_name, monday_api_token, updated_at)
    VALUES (${teamleaderUserId}, ${teamleaderUserName}, ${mondayApiToken}, now())
    ON CONFLICT (teamleader_user_id)
    DO UPDATE SET
      teamleader_user_name = EXCLUDED.teamleader_user_name,
      monday_api_token = EXCLUDED.monday_api_token,
      updated_at = now()
  `;
}
