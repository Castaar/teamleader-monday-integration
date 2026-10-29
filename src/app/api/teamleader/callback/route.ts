import { NextRequest, NextResponse } from "next/server";
import { exchangeCodeForTokens } from "@/lib/teamleader";
import { saveTeamleaderTokens } from "@/lib/db";
import { parseAccount } from "@/lib/accounts";

// Dit is de URL die je invult als "Redirect URI" bij het aanmaken van de
// integratie op marketplace.teamleader.eu.
// Voorbeeld: https://jouwapp.vercel.app/api/teamleader/callback
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");

  if (!code) {
    return NextResponse.json(
      { error: "Geen 'code' meegekregen van Teamleader" },
      { status: 400 }
    );
  }

  // state = account-key, meegegeven via /connect?account=...
  const account = parseAccount(req.nextUrl.searchParams.get("state"));
  if (!account) {
    return NextResponse.json({ error: "Onbekend account in 'state'" }, { status: 400 });
  }

  try {
    console.log("[teamleader/callback] Code ontvangen, tokens ophalen...");
    const tokens = await exchangeCodeForTokens(code);

    await saveTeamleaderTokens(tokens, account);

    console.log(`[teamleader/callback] Koppeling (${account}) gelukt, tokens opgeslagen.`, {
      hasAccessToken: !!tokens.access_token,
      hasRefreshToken: !!tokens.refresh_token,
      expiresIn: tokens.expires_in,
    });

    return NextResponse.json({ message: `Koppeling met Teamleader (${account}) gelukt!` });
  } catch (err) {
    console.error("[teamleader/callback] Token-uitwisseling mislukt:", err);
    return NextResponse.json(
      { error: "Token-uitwisseling met Teamleader mislukt", details: `${err}` },
      { status: 500 }
    );
  }
}
