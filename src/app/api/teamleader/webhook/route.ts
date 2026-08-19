import { NextRequest, NextResponse } from "next/server";
import { getDeal, getQuotation, getCompany, getContact, getUser } from "@/lib/teamleader";
import { createMondayItem, createMondayUpdate } from "@/lib/monday";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import { isQuotationProcessed, markQuotationProcessed, getMondayTokenForTeamleaderUser } from "@/lib/db";

// Groep waarin het nieuwe item moet komen: "BRIEFING NIET VOLLEDIG".
// Group-ID's verschillen per board (Monday's group-ID's zijn niet gedeeld tussen boards!),
// dus per board een eigen env var.
const GROUP_ENV_VAR_BY_BOARD: Record<string, string> = {
  MONDAY_BOARD_WEBSITES: "MONDAY_GROUP_WEBSITES",
  MONDAY_BOARD_ONTWERP: "MONDAY_GROUP_ONTWERP",
};

type BriefingKind =
  | "web"
  | "domeinnaam"
  | "webhosting"
  | "emailhosting"
  | "ontwerp"
  | "advertising"
  | "digital"
  | "social_abo"
  | "social_extra"
  | "copy"
  | "productie_intern_folie"
  | "productie_intern_nietfolie";

// ---------------------------------------------------------------------------
// Bepaalt, op basis van de omschrijving van de eerste offerteregel, welk
// Monday board én welke briefing-template van toepassing zijn. Alle
// "Codering: ..." producten (website, aanpassing, domeinnaam, webhosting,
// e-mailhosting) gaan naar het Websites-bord, elk met hun eigen template.
// Volgorde is belangrijk: meest specifieke match eerst.
// ---------------------------------------------------------------------------
function resolveBoardForProduct(
  productDescription: string | undefined
): { boardEnvVar: string; projectType: string; briefingKinds: BriefingKind[] } | null {
  if (!productDescription) return null;
  const desc = productDescription.trim().toLowerCase();

  const hasDomain = /domeinnaam/.test(desc);
  const hasWebhosting = /webhosting/.test(desc);
  const hasEmailHosting = /e-?mail\s?hosting/.test(desc);

  if (hasDomain || hasWebhosting || hasEmailHosting) {
    const kinds: Array<"domeinnaam" | "webhosting" | "emailhosting"> = [];
    if (hasDomain) kinds.push("domeinnaam");
    if (hasWebhosting) kinds.push("webhosting");
    if (hasEmailHosting) kinds.push("emailhosting");
    const labels: Record<"domeinnaam" | "webhosting" | "emailhosting", string> = {
      domeinnaam: "Domeinnaam",
      webhosting: "Webhosting",
      emailhosting: "E-mailhosting",
    };
    return {
      boardEnvVar: "MONDAY_BOARD_WEBSITES",
      projectType: kinds.map((k) => labels[k]).join(" & "),
      briefingKinds: kinds as BriefingKind[],
    };
  }

  if (/codering|plugin website:/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_WEBSITES", projectType: "Website", briefingKinds: ["web"] };
  }

  if (/ontwerp/.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_ONTWERP",
      projectType: extractOntwerpSubType(productDescription),
      briefingKinds: ["ontwerp"],
    };
  }

  if (/advertising/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_WEBSITES", projectType: "Advertising", briefingKinds: ["advertising"] };
  }

  // Digital: SEO, Google Ads/Analytics/My Business, conversietracking, mailing, websitestructuur.
  if (/seo|geo\)|google ads|google analytics|google my business|conversietracking|mailing:|websitestructuur|social media ads/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_WEBSITES", projectType: "Digital", briefingKinds: ["digital"] };
  }

  if (/^\(seo en geo\) copywriting|copywriting/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_WEBSITES", projectType: "Copy", briefingKinds: ["copy"] };
  }

  // Social media: onderhoud/opstart = abonnement, extra posts/startmeeting = losse post.
  // ("social media ads:" hoort bij Digital, hierboven al afgevangen.)
  if (/^social media:/.test(desc)) {
    const isAbo = /onderhoud|opstart/.test(desc);
    return {
      boardEnvVar: "MONDAY_BOARD_WEBSITES",
      projectType: "Social",
      briefingKinds: [isAbo ? "social_abo" : "social_extra"],
    };
  }

  // Folie/plaatsingswerk -> PRODUCTIE INTERN (folie-variant).
  if (/printfolie|snijfolie|dibond|forex|magneet|plaatsing:|ontvetter|lijmverwijderaar|turbo beton/.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_WEBSITES",
      projectType: "Productie intern (folie)",
      briefingKinds: ["productie_intern_folie"],
    };
  }

  // Drukwerk/signalisatie-producten (beginnen met "xxx x ...") -> PRODUCTIE INTERN (niet-folie-variant).
  // AANNAME: alles hier gaat ervan uit dat het intern geproduceerd wordt, niet extern besteld —
  // dat onderscheid staat niet in de productnaam, dus controleer dit zelf.
  if (/^(xxx|\d+) x /.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_WEBSITES",
      projectType: "Productie intern",
      briefingKinds: ["productie_intern_nietfolie"],
    };
  }

  return null;
}

function withBoardId<T extends { boardEnvVar: string }>(match: T | null) {
  if (!match) return null;
  const boardId = process.env[match.boardEnvVar];
  if (!boardId) {
    console.error(
      `[teamleader/webhook] Env var ${match.boardEnvVar} niet gezet, kan board niet bepalen.`
    );
    return null;
  }
  const groupEnvVar = GROUP_ENV_VAR_BY_BOARD[match.boardEnvVar];
  const groupId = groupEnvVar ? process.env[groupEnvVar] : undefined;
  if (!groupId) {
    console.error(
      `[teamleader/webhook] Env var ${groupEnvVar} niet gezet, kan groep niet bepalen.`
    );
    return null;
  }
  return { ...match, boardId, groupId };
}

// Elke offerteregel kan een eigen Monday-item opleveren; quantity vullen we
// in de "OFFERTE"-kolom (aantal uren/eenheden van de regel). sectionTitle komt
// van de offerte-sectie (bv. "GRAPHIC DESIGN" / "PRINT") — regels onder PRINT
// worden nooit een eigen item, zie POST-handler.
function extractLineItems(
  quotation: any
): { description: string; quantity?: number; sectionTitle: string }[] {
  const groupedLines = quotation?.grouped_lines ?? [];
  const items: { description: string; quantity?: number; sectionTitle: string }[] = [];
  for (const group of groupedLines) {
    const sectionTitle = (group?.section?.title ?? "").trim();
    for (const item of group.line_items ?? []) {
      if (item?.description) items.push({ description: item.description, quantity: item.quantity, sectionTitle });
    }
  }
  return items;
}

// Tekst na "Ontwerp:" tot de eerste komma, als item-naam-suffix.
// "Ontwerp: flyer, X uur gewerkt" -> "Flyer". Valt terug op "Ontwerp" als niets bruikbaars.
function extractOntwerpSubType(description: string | undefined): string {
  const match = description?.match(/ontwerp:\s*([^,]+)/i);
  const raw = match?.[1]?.trim();
  if (!raw || /^\.{2,}$/.test(raw)) return "Ontwerp";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

// Kolom-ID van de "OFFERTE"-kolom op het Websites-bord (uit getBoardStructure()).
const WEBSITES_OFFERTE_COLUMN_ID = "nummers";

// ---------------------------------------------------------------------------
// Briefing-templates — gebaseerd op "2026_Monday briefings.docx".
// Wat automatisch bekend is, wordt ingevuld; de rest laat je zelf aanvullen
// (contactpersoon, uren, deadline, ...) rechtstreeks in de Monday-update.
// ---------------------------------------------------------------------------
interface CustomerDetails {
  companyName?: string;
  firstName?: string;
  lastName?: string;
  vatNumber?: string;
  email?: string;
  phone?: string;
  addressLine?: string;
  postalCode?: string;
  city?: string;
  country?: string;
}

function buildOntwerpBriefing(params: {
  customerName: string;
  dealReference: string;
  productDescription?: string;
  quotationTotal?: number;
  customer?: CustomerDetails;
  quantity?: number;
  printItems?: string[];
}) {
  const productieOfferte =
    params.printItems && params.printItems.length > 0
      ? ["Status productie offerte: ", ...params.printItems.map((p) => `- ${p}`)].join("\n")
      : "Status productie offerte: ";

  return [
    "BRIEFING ONTWERP",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "Status ontwerp offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    productieOfferte,
    "Benaming NAS: ",
    "Extra info?: ",
    `(Offertebedrag: ${params.quotationTotal ?? "?"} EUR excl. btw)`,
  ].join("\n");
}

function buildWebBriefing(params: {
  customerName: string;
  dealReference: string;
  productDescription?: string;
  quotationTotal?: number;
  customer?: CustomerDetails;
  quantity?: number;
}) {
  return [
    "BRIEFING WEB",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    `BTW-nummer: ${params.customer?.vatNumber ?? "Enkel nodig bij nieuwe website (privacycharter)"}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "Hosting gegevens: ",
    "Deadline live: ",
    "Talen: NL / FR / ENG / …",
    "Benaming NAS: ",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "Extra info?: ",
    `(Offertebedrag: ${params.quotationTotal ?? "?"} EUR excl. btw)`,
  ].join("\n");
}

function buildDomeinnaamBriefing(params: { customerName: string; dealReference: string; customer?: CustomerDetails }) {
  const c = params.customer;
  return [
    "AANKOOP DOMEINNAAM",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${c?.email ? ` (${c.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    `Bedrijfsnaam: ${c?.companyName ?? params.customerName}`,
    `BTW-nummer: ${c?.vatNumber ?? ""}`,
    "Domeinnaam: ",
    `Voornaam: ${c?.firstName ?? ""}`,
    `Naam: ${c?.lastName ?? ""}`,
    `Straat: ${c?.addressLine ?? ""}`,
    "Huisnummer: ",
    `Postcode: ${c?.postalCode ?? ""}`,
    `Stad: ${c?.city ?? ""}`,
    `E-mail: ${c?.email ?? ""}`,
    `Telefoon: ${c?.phone ?? ""}`,
    `Land: ${c?.country ?? ""}`,
    "Taal: NL / FR / ENG / …",
    "Beheer door Castaar: Ja / Nee",
    "Extra info?: ",
  ].join("\n");
}

function buildWebhostingBriefing(params: { customerName: string; dealReference: string }) {
  return [
    "AANKOOP WEBHOSTING",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}`,
    `Dealnummer TL: ${params.dealReference}`,
    "Domeinnaam: ",
    "Datum: ",
    "Beheer door Castaar: Ja / Nee",
    "Extra info?: ",
  ].join("\n");
}

function buildEmailHostingBriefing(params: { customerName: string; dealReference: string }) {
  return [
    "AANKOOP E-MAILHOSTING",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}`,
    `Dealnummer TL: ${params.dealReference}`,
    "Domeinnaam: ",
    "Datum: ",
    "Inbox: 5GB / 50GB / 100GB",
    "E-mailadressen: ",
    "Extra info?: ",
  ].join("\n");
}

interface BriefingParams {
  customerName: string;
  dealReference: string;
  productDescription?: string;
  quotationTotal?: number;
  customer?: CustomerDetails;
  quantity?: number;
}

function buildAdvertisingBriefing(params: BriefingParams) {
  return [
    "BRIEFING ADVERTISING",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "Benaming NAS: ",
    "Extra info?: ",
  ].join("\n");
}

function buildDigitalBriefing(params: BriefingParams) {
  return [
    "BRIEFING DIGITAL",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "Benaming NAS: ",
    "Extra info?: ",
  ].join("\n");
}

function buildCopyBriefing(params: BriefingParams) {
  return [
    "BRIEFING COPY",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    "Contact copy: ",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "Taal: NL / FR / ENG / …",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken in totaal met de klant: `,
    "Benaming NAS: ",
    "Extra info?: ",
  ].join("\n");
}

function buildSocialAboBriefing(params: BriefingParams) {
  return [
    "BRIEFING SOCIAL (abonnement)",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "Eén visual: 1080 x 1440 px",
    "Meerdere visuals: in 1080 x 1440 px én 1080 x 1080 px",
    "Opvolgende visuals: voor LinkedIn ook nodig in PDF-formaat (vanaf meer dan 2 visuals)",
    "In SoMe abo: Ja",
    "Abonnement offerte: goedgekeurd",
    `x aantal post's per maand. ${params.quantity != null ? params.quantity : "x"} uur ontwerp afgesproken per maand: `,
    "Benaming NAS: ",
  ].join("\n");
}

function buildSocialExtraBriefing(params: BriefingParams) {
  return [
    "BRIEFING SOCIAL (extra post)",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Dealnummer TL: ${params.dealReference}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "Eén visual: 1080 x 1440 px",
    "Meerdere visuals: in 1080 x 1440 px én 1080 x 1080 px",
    "Opvolgende visuals: voor LinkedIn ook nodig in PDF-formaat (vanaf meer dan 2 visuals)",
    "In SoMe abo: Nee",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "Benaming NAS: ",
  ].join("\n");
}

function buildProductieInternFolieBriefing(params: BriefingParams) {
  return [
    "BRIEFING PRODUCTIE INTERN (folie)",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / herstelling / …",
    "Info belettering: ",
    "Snijfolie: ",
    "Printfolie: ",
    "Afhandeling: ",
    "Afwerking: ",
    "Locatie belettering / plaatsing: Werkplaats / Tubize / In de garage / Bij klant",
    "Levering: Afhaling door klant / Meenemen bij klant / Verzenden naar klant",
    "Benaming NAS: ",
    "Extra info?: ",
  ].join("\n");
}

function buildProductieInternNietFolieBriefing(params: BriefingParams) {
  return [
    "BRIEFING PRODUCTIE INTERN",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / herstelling / …",
    "Info bedrukking: ",
    "Aantal stuks: ",
    "Formaat: B x H mm",
    "Afhandeling: ",
    "Afwerking: ",
    "Locatie belettering / plaatsing: Werkplaats / Tubize / In de garage / Bij klant",
    "Levering: Afhaling door klant / Meenemen bij klant / Verzenden naar klant",
    "Benaming NAS: ",
    "Extra info?: ",
  ].join("\n");
}

const BRIEFING_BUILDERS: Record<Exclude<BriefingKind, "web" | "ontwerp">, (params: BriefingParams) => string> = {
  domeinnaam: buildDomeinnaamBriefing,
  webhosting: buildWebhostingBriefing,
  emailhosting: buildEmailHostingBriefing,
  advertising: buildAdvertisingBriefing,
  digital: buildDigitalBriefing,
  copy: buildCopyBriefing,
  social_abo: buildSocialAboBriefing,
  social_extra: buildSocialExtraBriefing,
  productie_intern_folie: buildProductieInternFolieBriefing,
  productie_intern_nietfolie: buildProductieInternNietFolieBriefing,
};

// Klant ophalen op basis van deal.lead.customer (kan een company of contact zijn).
// Geeft zowel de naam (voor de item-titel) als de volledige details (voor briefings) terug.
async function resolveCustomerDetails(
  accessToken: string,
  deal: any
): Promise<{ name?: string; details?: CustomerDetails }> {
  const customer = deal?.lead?.customer;
  if (!customer?.id) return {};

  const primaryAddress = (addresses: any[] | undefined) =>
    addresses?.find((a) => a.type === "primary")?.address ?? addresses?.[0]?.address;

  if (customer.type === "company") {
    const company = await getCompany(accessToken, customer.id);
    if (!company) return {};
    const address = primaryAddress(company.addresses);
    return {
      name: company.name,
      details: {
        companyName: company.name,
        vatNumber: company.vat_number,
        email: company.emails?.[0]?.email,
        phone: company.telephones?.[0]?.number,
        addressLine: address?.line_1,
        postalCode: address?.postal_code,
        city: address?.city,
        country: address?.country,
      },
    };
  }

  if (customer.type === "contact") {
    const contact = await getContact(accessToken, customer.id);
    if (!contact) return {};
    const name = [contact.first_name, contact.last_name].filter(Boolean).join(" ") || undefined;
    const address = primaryAddress(contact.addresses);
    return {
      name,
      details: {
        firstName: contact.first_name,
        lastName: contact.last_name,
        email: contact.emails?.[0]?.email,
        phone: contact.telephones?.[0]?.number,
        addressLine: address?.line_1,
        postalCode: address?.postal_code,
        city: address?.city,
        country: address?.country,
      },
    };
  }

  return {};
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

  // Teamleader stuurt bij deal.won: { type: "deal.won", subject: { type: "deal", id: "..." } }
  const eventType = body?.type;
  const dealId: string | undefined = body?.subject?.id;

  if (eventType && eventType !== "deal.won") {
    console.log(`[teamleader/webhook] Event type '${eventType}' genegeerd (verwacht: deal.won).`);
    return NextResponse.json({ received: true, skipped: "wrong event type" });
  }

  if (!dealId) {
    console.error("[teamleader/webhook] Geen deal-ID gevonden in webhook payload.");
    return NextResponse.json({ error: "Geen deal-ID in payload" }, { status: 400 });
  }

  let quotationId: string | undefined;

  try {
    // --- 1. Deal ophalen om de gekoppelde offerte + klant te vinden ---
    const accessToken = await getValidAccessToken();
    console.log(`[teamleader/webhook] Deal ${dealId} ophalen bij Teamleader...`);
    const deal = await getDeal(accessToken, dealId);

    quotationId = deal?.quotations?.[0]?.id;
    if (!quotationId) {
      console.error(`[teamleader/webhook] Deal ${dealId} heeft geen gekoppelde offerte.`);
      return NextResponse.json({ error: "Geen offerte gekoppeld aan deze deal" }, { status: 422 });
    }

    // --- 2. Idempotency check ---
    if (await isQuotationProcessed(quotationId)) {
      console.log(`[teamleader/webhook] Offerte ${quotationId} is al verwerkt, sla over.`);
      return NextResponse.json({ received: true, skipped: "already processed" });
    }

    // --- 3. Offerte + klant ophalen ---
    console.log(`[teamleader/webhook] Offerte ${quotationId} ophalen bij Teamleader...`);
    const quotation = await getQuotation(accessToken, quotationId);
    const lineItems = extractLineItems(quotation);
    const { name: customerName, details: customerDetails } = await resolveCustomerDetails(accessToken, deal);
    const dealReference = deal?.reference ?? dealId;

    // --- 3b. Monday-token van de dealeigenaar opzoeken (proxy voor "wie maakte de offerte") ---
    // Teamleader kent geen "offerte gemaakt door"-veld, enkel de dealeigenaar (responsible_user).
    // Staat die niet gekoppeld via /link-monday, dan valt terug op het gedeelde MONDAY_API_TOKEN.
    const responsibleUserId: string | undefined = deal?.responsible_user?.id;
    let mondayApiToken: string | undefined;
    let responsibleUserName: string | undefined;
    if (responsibleUserId) {
      try {
        const responsibleUser = await getUser(accessToken, responsibleUserId);
        responsibleUserName =
          [responsibleUser?.first_name, responsibleUser?.last_name].filter(Boolean).join(" ") || undefined;
        mondayApiToken = (await getMondayTokenForTeamleaderUser(responsibleUserId)) ?? undefined;
      } catch (err) {
        console.error(`[teamleader/webhook] Kon dealeigenaar ${responsibleUserId} niet ophalen:`, err);
      }
    }
    console.log("[teamleader/webhook] Dealeigenaar:", {
      responsibleUserId,
      responsibleUserName,
      heeftEigenMondayToken: !!mondayApiToken,
    });
    const quotationTotal = quotation?.total?.tax_exclusive?.amount;

    console.log("[teamleader/webhook] Opgehaalde data:", {
      dealTitle: deal?.title,
      dealReference,
      customerName,
      lineItems,
      quotationTotal,
    });

    // Zet WEBHOOK_LOG_ONLY=true tijdens setup om enkel te loggen wat er
    // opgehaald wordt, zonder DB-idempotency of een Monday-item aan te maken.
    if (process.env.WEBHOOK_LOG_ONLY === "true") {
      console.log("[teamleader/webhook] WEBHOOK_LOG_ONLY actief, geen Monday-item aangemaakt.");
      return NextResponse.json({
        received: true,
        logOnly: true,
        customerName,
        lineItems,
      });
    }

    // --- 4. Basis-validatie (secret-check) ---
    // Teamleader stuurt geen custom headers mee met webhook-calls, dus de
    // secret zit in de query-string van de geregistreerde webhook-URL
    // (?secret=...), niet in een header.
    const secretParam = req.nextUrl.searchParams.get("secret");
    if (!process.env.WEBHOOK_SECRET) {
      console.error("[teamleader/webhook] WEBHOOK_SECRET niet geconfigureerd op de server.");
      return NextResponse.json({ error: "Server niet correct geconfigureerd" }, { status: 500 });
    }
    if (secretParam !== process.env.WEBHOOK_SECRET) {
      console.warn("[teamleader/webhook] Ongeldige of ontbrekende webhook secret, request geweigerd.");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!customerName) {
      console.error("[teamleader/webhook] Kon geen klantnaam bepalen.");
      return NextResponse.json({ error: "Geen klantnaam gevonden" }, { status: 422 });
    }

    // --- 5. Elke offerteregel apart verwerken: eigen board + eigen item ---
    // Regels onder een sectie die "print" bevat (hoofdletterongevoelig, dus ook
    // "Print", "PRINT", "Print & afwerking", ...) worden NOOIT een eigen item —
    // die komen enkel als tekstregels in "Status productie offerte:" bij het
    // bijhorende ontwerp-item terecht. Enkel getest tegen de exacte sectienaam
    // "PRINT" — andere varianten nog te bevestigen.
    const isPrintSection = (title: string) => title.toLowerCase().includes("print");
    const printItems = lineItems.filter((i) => isPrintSection(i.sectionTitle)).map((i) => i.description);
    const itemsToProcess = lineItems.filter((i) => !isPrintSection(i.sectionTitle));

    if (printItems.length > 0) {
      console.log(`[teamleader/webhook] PRINT-regels (geen eigen item, enkel in briefing):`, printItems);
    }

    const createdItems: { itemId: string; boardId: string }[] = [];

    for (const { description: productDescription, quantity } of itemsToProcess) {
      const boardMatch = withBoardId(resolveBoardForProduct(productDescription));
      if (!boardMatch) {
        console.log(
          `[teamleader/webhook] Geen board-mapping voor regel '${productDescription}', overgeslagen.`
        );
        continue;
      }

      const itemName = `${customerName.toUpperCase()} - ${boardMatch.projectType}`;

      // OFFERTE-kolom = aantal uren/eenheden van de offerteregel (enkel Websites-bord heeft deze kolom).
      const columnValues =
        boardMatch.boardId === process.env.MONDAY_BOARD_WEBSITES && quantity != null
          ? { [WEBSITES_OFFERTE_COLUMN_ID]: quantity }
          : undefined;

      console.log(
        `[teamleader/webhook] Item '${itemName}' aanmaken op board ${boardMatch.boardId}, groep ${boardMatch.groupId}, kolommen: ${JSON.stringify(columnValues)}...`
      );
      const result = await createMondayItem(
        {
          boardId: boardMatch.boardId,
          groupId: boardMatch.groupId,
          itemName,
          columnValues,
        },
        mondayApiToken
      );

      const mondayItemId = result?.create_item?.id;
      console.log(`[teamleader/webhook] Monday item aangemaakt: ${mondayItemId}`);

      if (mondayItemId) {
        const fullParams = { customerName, dealReference, productDescription, quotationTotal, customer: customerDetails, quantity };

        const briefingText = boardMatch.briefingKinds
          .map((kind) => {
            if (kind === "web") return buildWebBriefing(fullParams);
            if (kind === "ontwerp") return buildOntwerpBriefing({ ...fullParams, printItems });
            return BRIEFING_BUILDERS[kind](fullParams);
          })
          .join("\n\n");

        try {
          await createMondayUpdate(mondayItemId, briefingText, mondayApiToken);
          console.log(
            `[teamleader/webhook] Briefing-update geplaatst op item ${mondayItemId} (namens: ${mondayApiToken ? responsibleUserName : "gedeeld account"}).`
          );
        } catch (err) {
          console.error(
            `[teamleader/webhook] Briefing-update plaatsen mislukt (item wel aangemaakt):`,
            err
          );
        }

        createdItems.push({ itemId: mondayItemId, boardId: boardMatch.boardId });
      }
    }

    if (createdItems.length === 0) {
      console.error(
        `[teamleader/webhook] Geen enkele offerteregel matchte een board. Regels: ${JSON.stringify(lineItems)}`
      );
      return NextResponse.json(
        { error: "Geen board-mapping gevonden voor de offerteregels" },
        { status: 422 }
      );
    }

    // --- 6. Verwerking loggen (idempotency) ---
    await markQuotationProcessed(
      quotationId,
      createdItems.map((i) => i.itemId).join(","),
      createdItems.map((i) => i.boardId).join(",")
    );

    return NextResponse.json({ received: true, createdItems });
  } catch (err) {
    console.error(`[teamleader/webhook] Verwerking van deal ${dealId} mislukt:`, err);
    return NextResponse.json(
      { error: "Verwerking mislukt", details: `${err}` },
      { status: 500 }
    );
  }
}
