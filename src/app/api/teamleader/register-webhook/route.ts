import { NextRequest, NextResponse } from "next/server";
import { registerWebhook } from "@/lib/teamleader";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import { parseAccount } from "@/lib/accounts";

// Eenmalig per Teamleader-account aan te roepen na de OAuth-koppeling:
//   curl -X POST "https://<app>/api/teamleader/register-webhook?account=stiksel&secret=<WEBHOOK_SECRET>"
// Registreert deal.won + deal.updated bij dat account, met als doel-URL de
// webhook-route van deze app inclusief ?account=...&secret=...
export async function POST(req: NextRequest) {
  const secretParam = req.nextUrl.searchParams.get("secret");
  if (!process.env.WEBHOOK_SECRET || secretParam !== process.env.WEBHOOK_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const account = parseAccount(req.nextUrl.searchParams.get("account"));
  if (!account) {
    return NextResponse.json({ error: "Onbekend account" }, { status: 400 });
  }

  const webhookUrl = new URL("/api/teamleader/webhook", req.nextUrl.origin);
  webhookUrl.searchParams.set("account", account);
  webhookUrl.searchParams.set("secret", process.env.WEBHOOK_SECRET);

  try {
    const accessToken = await getValidAccessToken(account);
    const result = await registerWebhook(accessToken, webhookUrl.toString());
    console.log(`[register-webhook] Webhook (${account}) geregistreerd op ${webhookUrl.origin}${webhookUrl.pathname}.`);
    return NextResponse.json({ registered: true, account, result });
  } catch (err) {
    console.error(`[register-webhook] Registratie (${account}) mislukt:`, err);
    return NextResponse.json({ error: `${err}` }, { status: 500 });
  }
}
