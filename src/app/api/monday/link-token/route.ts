import { NextRequest, NextResponse } from "next/server";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import { getUser } from "@/lib/teamleader";
import { saveMondayTokenForTeamleaderUser } from "@/lib/db";

export async function POST(req: NextRequest) {
  const { teamleaderUserId, mondayApiToken } = await req.json();

  if (!teamleaderUserId || !mondayApiToken) {
    return NextResponse.json({ error: "teamleaderUserId en mondayApiToken vereist" }, { status: 400 });
  }

  try {
    const accessToken = await getValidAccessToken();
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
