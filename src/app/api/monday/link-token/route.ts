import { NextRequest, NextResponse } from "next/server";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import { getUser } from "@/lib/teamleader";
import { saveMondayTokenForTeamleaderUser } from "@/lib/db";
import { parseAccount } from "@/lib/accounts";

export async function POST(req: NextRequest) {
  const { account: rawAccount, teamleaderUserId, mondayApiToken } = await req.json();
  const account = parseAccount(rawAccount);
  if (!account) {
    return NextResponse.json({ error: "Onbekend account" }, { status: 400 });
  }

  if (!teamleaderUserId || !mondayApiToken) {
    return NextResponse.json({ error: "teamleaderUserId en mondayApiToken vereist" }, { status: 400 });
  }

  try {
    const accessToken = await getValidAccessToken(account);
    const user = await getUser(accessToken, teamleaderUserId);
    const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ") || teamleaderUserId;

    await saveMondayTokenForTeamleaderUser(teamleaderUserId, name, mondayApiToken);
    console.log(`[link-token] Monday-token gekoppeld aan Teamleader-gebruiker ${name} (${teamleaderUserId}).`);

    return NextResponse.json({ linked: true, name });
  } catch (err) {
    console.error("[link-token] Koppelen mislukt:", err);
    return NextResponse.json({ error: `${err}` }, { status: 500 });
  }
}
