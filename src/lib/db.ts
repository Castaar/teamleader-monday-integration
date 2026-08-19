// Postgres client (Vercel Postgres / Neon). Zie sql/schema.sql voor het schema.
import { sql } from "@vercel/postgres";

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
}

export async function saveTeamleaderTokens(tokens: {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}) {
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);

  await sql`
    INSERT INTO teamleader_tokens (id, access_token, refresh_token, expires_at, updated_at)
    VALUES (1, ${tokens.access_token}, ${tokens.refresh_token}, ${expiresAt.toISOString()}, now())
    ON CONFLICT (id)
    DO UPDATE SET
      access_token = EXCLUDED.access_token,
      refresh_token = EXCLUDED.refresh_token,
      expires_at = EXCLUDED.expires_at,
      updated_at = now()
  `;

  console.log("[db] Teamleader tokens opgeslagen, verlopen op", expiresAt.toISOString());
}

export async function getTeamleaderTokens(): Promise<StoredTokens | null> {
  const { rows } = await sql`
    SELECT access_token, refresh_token, expires_at FROM teamleader_tokens WHERE id = 1
  `;

  if (rows.length === 0) return null;

  return {
    accessToken: rows[0].access_token,
    refreshToken: rows[0].refresh_token,
    expiresAt: new Date(rows[0].expires_at),
  };
}

export async function isQuotationProcessed(quotationId: string): Promise<boolean> {
  const { rows } = await sql`
    SELECT 1 FROM processed_quotations WHERE quotation_id = ${quotationId}
  `;
  return rows.length > 0;
}

export async function markQuotationProcessed(
  quotationId: string,
  mondayItemId: string,
  mondayBoardId: string
) {
  await sql`
    INSERT INTO processed_quotations (quotation_id, monday_item_id, monday_board_id)
    VALUES (${quotationId}, ${mondayItemId}, ${mondayBoardId})
    ON CONFLICT (quotation_id) DO NOTHING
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
