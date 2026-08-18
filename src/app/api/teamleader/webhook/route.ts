import { NextRequest, NextResponse } from "next/server";

// Deze route ontvangt straks de webhook-call van Teamleader wanneer een
// offerte geaccepteerd wordt. Wordt verder uitgewerkt zodra de OAuth-koppeling
// en database staan.
export async function POST(req: NextRequest) {
  const body = await req.json();
  console.log("Webhook ontvangen van Teamleader:", body);

  // TODO:
  // 1. Valideer de webhook (signature check)
  // 2. Haal volledige offerte op via getQuotation()
  // 3. Bepaal het juiste Monday board o.b.v. het product op de offerte
  // 4. Maak het item aan via createMondayItem()
  // 5. Log de verwerking (idempotency check)

  return NextResponse.json({ received: true });
}
