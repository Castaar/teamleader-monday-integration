// Geeft altijd een geldig Teamleader access token terug, ververst automatisch indien nodig.
import { getTeamleaderTokens, saveTeamleaderTokens } from "@/lib/db";
import { refreshAccessToken } from "@/lib/teamleader";
import { DEFAULT_ACCOUNT, type TeamleaderAccount } from "@/lib/accounts";

const EXPIRY_MARGIN_MS = 60 * 1000; // 1 minuut marge

export async function getValidAccessToken(account: TeamleaderAccount = DEFAULT_ACCOUNT): Promise<string> {
  const tokens = await getTeamleaderTokens(account);

  if (!tokens) {
    throw new Error(
      `Geen Teamleader tokens (${account}) gevonden in database. Doorloop eerst de OAuth-koppeling via /connect?account=${account}.`
    );
  }

  const isExpired = tokens.expiresAt.getTime() - EXPIRY_MARGIN_MS <= Date.now();

  if (!isExpired) {
    return tokens.accessToken;
  }

  console.log(`[teamleader-auth] Access token (${account}) verlopen, vernieuwen via refresh token...`);

  const refreshed = await refreshAccessToken(tokens.refreshToken);
  await saveTeamleaderTokens(refreshed, account);

  console.log("[teamleader-auth] Access token vernieuwd.");

  return refreshed.access_token;
}
