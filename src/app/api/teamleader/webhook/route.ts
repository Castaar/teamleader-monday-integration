import { NextRequest, NextResponse } from "next/server";
import { getQuotation } from "@/lib/teamleader";
import { createMondayItem } from "@/lib/monday";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import { isQuotationProcessed, markQuotationProcessed } from "@/lib/db";

// ---------------------------------------------------------------------------
// CONFIG — pas dit zelf aan.
//
// Mapping van productnaam (zoals die op de offerteregel in Teamleader staat)
// naar het Monday.com board + de projectnaam die in de item-naam komt.
// Vul PRODUCT_TO_BOARD aan zodra je de exacte productnamen uit Teamleader
// kent (te vinden via Instellingen > Producten in Teamleader, of via de
// "product" waarde die hieronder gelogd wordt bij een test-webhook).
//
// key   = productnaam in Teamleader (exact, hoofdletterongevoelig gematcht)
// value = { board: env var met het Monday board-ID, projectType: label in item-naam }
// ---------------------------------------------------------------------------
const PRODUCT_TO_BOARD: Record<string, { boardEnvVar: string; projectType: string }> = {
  website: { boardEnvVar: "MONDAY_BOARD_WEBSITES", projectType: "Website" },
  ontwerp: { boardEnvVar: "MONDAY_BOARD_ONTWERP", projectType: "Ontwerp" },
};

// Naam van de groep waarin het nieuwe item moet komen, op beide boards.
const TARGET_GROUP_NAME = "NIEUWE PROJECTEN";
// TODO: vul de echte group-ID('s) in zodra je die via getBoardStructure() hebt opgezocht,
// bv. via een env var MONDAY_GROUP_NIEUWE_PROJECTEN. Voorlopig placeholder:
const TARGET_GROUP_ID = process.env.MONDAY_GROUP_NIEUWE_PROJECTEN || "topics";

function resolveBoardForProduct(productName: string | undefined) {
  if (!productName) return null;
  const key = productName.trim().toLowerCase();
  const match = Object.entries(PRODUCT_TO_BOARD).find(([name]) => key.includes(name));
  if (!match) return null;

  const [, config] = match;
  const boardId = process.env[config.boardEnvVar];
  if (!boardId) {
    console.error(
      `[teamleader/webhook] Env var ${config.boardEnvVar} niet gezet, kan board niet bepalen.`
    );
    return null;
  }

  return { boardId, projectType: config.projectType };
}

// Haalt de eerste productnaam van de offerteregels op.
// TODO: controleer deze structuur tegen een echte quotations.info response —
// Teamleader groepeert regels in "grouped_lines" > "line_items".
function extractProductName(quotation: any): string | undefined {
  const groupedLines = quotation?.grouped_lines ?? [];
  for (const group of groupedLines) {
    for (const item of group.line_items ?? []) {
      const name = item?.product?.name ?? item?.description;
      if (name) return name;
    }
  }
  return undefined;
}

function extractCustomerName(quotation: any): string | undefined {
  // TODO: controleer of "customer" hier de bedrijfsnaam bevat, of dat een
  // extra call naar companies.info / contacts.info nodig is.
  return (
    quotation?.customer?.name ??
    quotation?.company?.name ??
    quotation?.contact?.name ??
    undefined
  );
}

export async function POST(req: NextRequest) {
  // --- 0. Altijd loggen, ook vóór secret-check, zodat je tijdens setup kan
  // zien wat Teamleader precies binnenstuurt. ---
  let body: any;
  try {
    body = await req.json();
  } catch (err) {
    console.error("[teamleader/webhook] Kon body niet parsen als JSON:", err);
    return NextResponse.json({ error: "Ongeldige JSON body" }, { status: 400 });
  }

  console.log("[teamleader/webhook] Webhook ontvangen, headers:", {
    "x-webhook-secret": req.headers.get("x-webhook-secret") ? "(aanwezig)" : "(ontbreekt)",
  });
  console.log("[teamleader/webhook] Webhook body:", JSON.stringify(body, null, 2));

  // Zet WEBHOOK_LOG_ONLY=true tijdens setup om alleen te loggen en verder
  // niets te doen (geen secret-check, geen DB, geen Monday-call). Handig om
  // eerst te zien wat er binnenkomt voordat de rest is opgezet.
  if (process.env.WEBHOOK_LOG_ONLY === "true") {
    console.log("[teamleader/webhook] WEBHOOK_LOG_ONLY actief, verdere verwerking overgeslagen.");
    return NextResponse.json({ received: true, logOnly: true });
  }

  // --- 1. Basis-validatie van de inkomende call ---
  const secretHeader = req.headers.get("x-webhook-secret");
  if (!process.env.WEBHOOK_SECRET) {
    console.error("[teamleader/webhook] WEBHOOK_SECRET niet geconfigureerd op de server.");
    return NextResponse.json({ error: "Server niet correct geconfigureerd" }, { status: 500 });
  }
  if (secretHeader !== process.env.WEBHOOK_SECRET) {
    console.warn("[teamleader/webhook] Ongeldige of ontbrekende webhook secret, request geweigerd.");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Teamleader webhook payloads bevatten meestal { type, details: { id, ... } }
  const eventType = body?.type;
  const quotationId: string | undefined = body?.details?.id ?? body?.id;

  if (eventType && eventType !== "quotation.accepted") {
    console.log(`[teamleader/webhook] Event type '${eventType}' genegeerd (verwacht: quotation.accepted).`);
    return NextResponse.json({ received: true, skipped: "wrong event type" });
  }

  if (!quotationId) {
    console.error("[teamleader/webhook] Geen offerte-ID gevonden in webhook payload.");
    return NextResponse.json({ error: "Geen offerte-ID in payload" }, { status: 400 });
  }

  try {
    // --- 2. Idempotency check ---
    if (await isQuotationProcessed(quotationId)) {
      console.log(`[teamleader/webhook] Offerte ${quotationId} is al verwerkt, sla over.`);
      return NextResponse.json({ received: true, skipped: "already processed" });
    }

    // --- 3. Volledige offerte ophalen ---
    const accessToken = await getValidAccessToken();
    console.log(`[teamleader/webhook] Offerte ${quotationId} ophalen bij Teamleader...`);
    const quotation = await getQuotation(accessToken, quotationId);

    const productName = extractProductName(quotation);
    const customerName = extractCustomerName(quotation);

    console.log("[teamleader/webhook] Offerte opgehaald:", { productName, customerName });

    // --- 4. Bepaal het juiste Monday board ---
    const boardMatch = resolveBoardForProduct(productName);
    if (!boardMatch) {
      console.error(
        `[teamleader/webhook] Kon geen Monday board bepalen voor product '${productName}'. Vul PRODUCT_TO_BOARD aan in deze route.`
      );
      return NextResponse.json(
        { error: `Geen board-mapping gevonden voor product '${productName}'` },
        { status: 422 }
      );
    }

    if (!customerName) {
      console.error("[teamleader/webhook] Kon geen klantnaam bepalen uit de offerte.");
      return NextResponse.json({ error: "Geen klantnaam gevonden op offerte" }, { status: 422 });
    }

    const itemName = `${customerName.toUpperCase()} - ${boardMatch.projectType}`;

    // --- 5. Item aanmaken in Monday ---
    console.log(
      `[teamleader/webhook] Item '${itemName}' aanmaken op board ${boardMatch.boardId}, groep ${TARGET_GROUP_ID}...`
    );
    const result = await createMondayItem({
      boardId: boardMatch.boardId,
      groupId: TARGET_GROUP_ID,
      itemName,
    });

    const mondayItemId = result?.create_item?.id;
    console.log(`[teamleader/webhook] Monday item aangemaakt: ${mondayItemId}`);

    // --- 6. Verwerking loggen (idempotency) ---
    await markQuotationProcessed(quotationId, mondayItemId, boardMatch.boardId);

    return NextResponse.json({ received: true, mondayItemId });
  } catch (err) {
    console.error(`[teamleader/webhook] Verwerking van offerte ${quotationId} mislukt:`, err);
    return NextResponse.json(
      { error: "Verwerking mislukt", details: `${err}` },
      { status: 500 }
    );
  }
}
