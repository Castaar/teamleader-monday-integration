// Geeft altijd een geldig Teamleader access token terug, ververst automatisch indien nodig.
import { getTeamleaderTokens, saveTeamleaderTokens } from "@/lib/db";
import { refreshAccessToken } from "@/lib/teamleader";

const EXPIRY_MARGIN_MS = 60 * 1000; // 1 minuut marge

export async function getValidAccessToken(): Promise<string> {
  const tokens = await getTeamleaderTokens();

  if (!tokens) {
    throw new Error(
      "Geen Teamleader tokens gevonden in database. Doorloop eerst de OAuth-koppeling via /connect."
    );
  }

  const isExpired = tokens.expiresAt.getTime() - EXPIRY_MARGIN_MS <= Date.now();

  if (!isExpired) {
    return tokens.accessToken;
  }

  console.log("[teamleader-auth] Access token verlopen, vernieuwen via refresh token...");

  const refreshed = await refreshAccessToken(tokens.refreshToken);
  await saveTeamleaderTokens(refreshed);

  console.log("[teamleader-auth] Access token vernieuwd.");

  return refreshed.access_token;
}
