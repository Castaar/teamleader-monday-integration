import { NextRequest, NextResponse } from "next/server";
import { exchangeCodeForTokens } from "@/lib/teamleader";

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

  try {
    const tokens = await exchangeCodeForTokens(code);

    // TODO: sla tokens.access_token en tokens.refresh_token op in de database
    // (nog op te zetten - Vercel Postgres of Supabase), i.p.v. hier alleen te loggen.
    console.log("Teamleader tokens ontvangen (nog niet opgeslagen):", {
      hasAccessToken: !!tokens.access_token,
      hasRefreshToken: !!tokens.refresh_token,
      expiresIn: tokens.expires_in,
    });

    return NextResponse.json({
      message:
        "Koppeling gelukt! (Let op: tokens worden nog niet opgeslagen, dat volgt in de volgende stap.)",
    });
  } catch (err) {
    console.error(err);
    return NextResponse.json(
      { error: "Token-uitwisseling met Teamleader mislukt", details: `${err}` },
      { status: 500 }
    );
  }
}
