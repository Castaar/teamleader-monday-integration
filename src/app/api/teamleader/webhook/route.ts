import { NextRequest, NextResponse } from "next/server";
import { getDeal, getQuotation, getCompany, getContact, getUser, listDealPhases } from "@/lib/teamleader";
import { createMondayItem, createMondaySubitem, createMondayUpdate, getMe } from "@/lib/monday";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import { parseAccount, type TeamleaderAccount } from "@/lib/accounts";
import {
  claimQuotation,
  releaseQuotationClaim,
  markQuotationProcessed,
  getMondayTokenForTeamleaderUser,
  getProcessedQuotation,
  updateQuotationRemark,
} from "@/lib/db";

// Groep waarin het nieuwe item moet komen: "BRIEFING NIET VOLLEDIG" (of de
// dichtstbijzijnde variant op dat board). Group-ID's, ACCOUNT-kolom-ID's en
// OFFERTE-kolom-ID's verschillen allemaal per board (Monday deelt geen ID's
// tussen boards), dus per board apart geconfigureerd.
const GROUP_ENV_VAR_BY_BOARD: Record<string, string> = {
  MONDAY_BOARD_WEBSITES: "MONDAY_GROUP_WEBSITES",
  MONDAY_BOARD_ONTWERP: "MONDAY_GROUP_ONTWERP",
  MONDAY_BOARD_ADVERTISING: "MONDAY_GROUP_ADVERTISING",
  MONDAY_BOARD_DIGITAL: "MONDAY_GROUP_DIGITAL",
  MONDAY_BOARD_COPY: "MONDAY_GROUP_COPY",
  MONDAY_BOARD_SOCIAL: "MONDAY_GROUP_SOCIAL",
  MONDAY_BOARD_FOTOVIDEO: "MONDAY_GROUP_FOTOVIDEO",
  MONDAY_BOARD_TEST: "MONDAY_GROUP_TEST",
  MONDAY_BOARD_ACCOUNTMANAGEMENT: "MONDAY_GROUP_ACCOUNTMANAGEMENT",
};

// ACCOUNT-kolom (people-type) heet niet overal hetzelfde ("person" vs "mensen").
const ACCOUNT_COLUMN_BY_BOARD: Record<string, string> = {
  MONDAY_BOARD_WEBSITES: "person",
  MONDAY_BOARD_ONTWERP: "person",
  MONDAY_BOARD_ADVERTISING: "person",
  MONDAY_BOARD_DIGITAL: "mensen",
  MONDAY_BOARD_COPY: "mensen",
  MONDAY_BOARD_SOCIAL: "person",
  MONDAY_BOARD_FOTOVIDEO: "person",
  MONDAY_BOARD_TEST: "person",
  MONDAY_BOARD_ACCOUNTMANAGEMENT: "person",
};

// OFFERTE-kolom: meestal een number-kolom, bij Copywriting een tekst-kolom.
const OFFERTE_COLUMN_BY_BOARD: Record<string, { id: string; type: "number" | "text" }> = {
  MONDAY_BOARD_WEBSITES: { id: "nummers", type: "number" },
  MONDAY_BOARD_ONTWERP: { id: "nummers2", type: "number" },
  MONDAY_BOARD_ADVERTISING: { id: "nummers", type: "number" },
  MONDAY_BOARD_DIGITAL: { id: "nummers", type: "number" },
  MONDAY_BOARD_COPY: { id: "tekst__1", type: "text" },
  MONDAY_BOARD_SOCIAL: { id: "nummers", type: "number" },
  MONDAY_BOARD_FOTOVIDEO: { id: "offerte", type: "number" },
  MONDAY_BOARD_TEST: { id: "nummers", type: "number" },
  MONDAY_BOARD_ACCOUNTMANAGEMENT: { id: "nummers", type: "number" },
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
  | "productie_intern_nietfolie"
  | "fotovideo"
  | "accountmanagement";

// ---------------------------------------------------------------------------
// Bepaalt, op basis van de omschrijving van de eerste offerteregel, welk
// Monday board én welke briefing-template van toepassing zijn. Alle
// "Codering: ..." producten (website, aanpassing, domeinnaam, webhosting,
// e-mailhosting) gaan naar het Websites-bord, elk met hun eigen template.
// Volgorde is belangrijk: meest specifieke match eerst.
// Elke categorie herkent ook de Franse omschrijving (FR-offertes), en ":" mag
// voorafgegaan worden door een spatie ("Création graphique : ...").
// ---------------------------------------------------------------------------
function resolveBoardForProduct(
  productDescription: string | undefined
): { boardEnvVar: string; projectType: string; briefingKinds: BriefingKind[]; isPlugin?: boolean } | null {
  if (!productDescription) return null;
  const desc = productDescription.trim().toLowerCase();

  // NL / FR: nom de domaine, hébergement web/site, hébergement e-mail/messagerie.
  const hasDomain = /domeinnaam|nom de domaine/.test(desc);
  const hasWebhosting = /webhosting|h[ée]bergement (web|du site|de site|site)/.test(desc);
  const hasEmailHosting = /e-?mail\s?hosting|h[ée]bergement (e-?mail|mail|de messagerie|messagerie)/.test(desc);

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

  if (/^(plugin website|plugin site (web|internet)|extension site (web|internet))\s*:/.test(desc)) {
    // Plugin-regels worden geen eigen item, maar een subitem op het hoofd-website-item
    // van dezelfde offerte (zie POST-handler).
    return {
      boardEnvVar: "MONDAY_BOARD_WEBSITES",
      projectType: "Website",
      briefingKinds: ["web"],
      isPlugin: true,
    };
  }

  // FR: "Codage : ...", "Programmation : ...", "Développement web/site".
  if (/codering|^(codage|programmation)\s*:|d[ée]veloppement (web|du site|de site|site)/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_WEBSITES", projectType: "Website", briefingKinds: ["web"] };
  }

  // Social media: onderhoud/opstart = abonnement, extra posts/startmeeting = losse post.
  // Vóór Ontwerp: "Social media: extra posts (ontwerp, copy, ...)" hoort bij SOCIAL.
  // ("Social media ads: ..." hoort bij Digital, niet hier.)
  // FR: "Réseaux sociaux : gestion/maintenance/lancement/démarrage/mise en place/abonnement" = abo.
  if (/^(social media|r[ée]seaux sociaux|m[ée]dias sociaux)\s*:/.test(desc)) {
    const isAbo = /onderhoud|opstart|gestion|maintenance|lancement|d[ée]marrage|mise en place|abonnement/.test(desc);
    return {
      boardEnvVar: "MONDAY_BOARD_SOCIAL",
      projectType: "Social",
      briefingKinds: [isAbo ? "social_abo" : "social_extra"],
    };
  }

  // FR: "Création graphique : Stickers ..." (bv. REV-IMMO), "Conception graphique", "Graphisme".
  if (/ontwerp|cr[ée]ation graphique|conception graphique|design graphique|graphisme/.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_ONTWERP",
      projectType: extractOntwerpSubType(productDescription),
      briefingKinds: ["ontwerp"],
    };
  }

  // Motion design hoort bij het Foto/Video/Motion Design-bord, niet Ontwerp (NL = FR).
  if (/motion design/.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_FOTOVIDEO",
      projectType: extractOpdrachtNaam(productDescription) ?? "Motion design",
      briefingKinds: ["fotovideo"],
    };
  }

  // Account management (projectopvolging, ...) heeft een eigen bord.
  // FR: "Gestion de compte", "Account management".
  if (/^(account management|gestion de compte)/.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_ACCOUNTMANAGEMENT",
      projectType: "Account management",
      briefingKinds: ["accountmanagement"],
    };
  }

  // Uitzondering: het product "Copywriting Ads" hoort bij DIGITAL.
  // FR: "Rédaction Ads" / "Rédaction publicités".
  if (/^copywriting ads\b|^r[ée]daction (ads|publicit[ée]s?)\b/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_DIGITAL", projectType: "Digital", briefingKinds: ["digital"] };
  }

  // Copywriting gaat (verder) altijd naar COPY, ook "Copywriting: social media ads" of
  // "Copywriting: Google ads" — daarom vóór Advertising/Digital.
  // FR: "Rédaction : ...", "Rédactionnel".
  // Ook "(SEO et GEO) Rédaction : ..." (prefix tussen haakjes).
  if (/copywriting|(^|\)\s*)r[ée]daction/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_COPY", projectType: "Copy", briefingKinds: ["copy"] };
  }

  // Social media ads (NL + FR "publicité(s) sur les réseaux sociaux") eerst, zodat
  // een FR "Publicité : réseaux sociaux" niet bij Advertising belandt.
  const isSocialAds =
    /social media ads|\bsome[\s-]?ads\b|publicit[ée]s?\s*(sur les |sur |:\s*)?(r[ée]seaux sociaux|m[ée]dias sociaux|social media)|ads (r[ée]seaux|m[ée]dias) sociaux/.test(
      desc
    );

  if (!isSocialAds && /advertising|^publicit[ée]s?\s*:/.test(desc)) {
    return { boardEnvVar: "MONDAY_BOARD_ADVERTISING", projectType: "Advertising", briefingKinds: ["advertising"] };
  }

  // Digital: SEO, Google Ads/Analytics/My Business, conversietracking, mailing, websitestructuur,
  // social media ads / "SoMe ads" (tenzij Copywriting, zie hierboven).
  // FR: référencement, suivi des conversions, e-mailing, structure du site.
  if (
    isSocialAds ||
    /seo|geo\)|google ads|google analytics|google my business|conversietracking|mailing\s*:|websitestructuur|r[ée]f[ée]rencement|suivi (des |de )?conversions?|tracking (des |de )?conversions?|structure (du |de )?site/.test(
      desc
    )
  ) {
    return { boardEnvVar: "MONDAY_BOARD_DIGITAL", projectType: "Digital", briefingKinds: ["digital"] };
  }



  // Productie intern (folie + niet-folie): nog geen definitieve briefing-regels
  // per opdracht, en wordt meestal door de ontwerper klaargezet i.p.v. account.
  // Blijft daarom voorlopig op het testbord i.p.v. het echte PRODUCTIE INTERN-bord.
  // FR: vinyle imprimé/découpé, aimant, pose/placement, dégraissant, dissolvant colle.
  if (
    /printfolie|snijfolie|dibond|forex|magneet|plaatsing\s*:|ontvetter|lijmverwijderaar|turbo beton|(vinyle|film|adh[ée]sif) (imprim[ée]|d[ée]coup[ée])|lettrage d[ée]coup[ée]|aimant|magn[ée]tique|^(pose|placement)\s*:|d[ée]graissant|dissolvant (de )?colle|d[ée]colle/.test(
      desc
    )
  ) {
    return {
      boardEnvVar: "MONDAY_BOARD_TEST",
      projectType: "Productie intern (folie)",
      briefingKinds: ["productie_intern_folie"],
    };
  }
  if (/^(xxx|\d+) x /.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_TEST",
      projectType: "Productie intern",
      briefingKinds: ["productie_intern_nietfolie"],
    };
  }

  if (/^(foto|photo|video|vid[ée]o)\s*:|^(photographie|vid[ée]ographie)/.test(desc)) {
    return {
      boardEnvVar: "MONDAY_BOARD_FOTOVIDEO",
      projectType: extractOpdrachtNaam(productDescription) ?? "Foto/Video",
      briefingKinds: ["fotovideo"],
    };
  }

  return null;
}

// Domeinnaam/webhosting/e-mailhosting staat vaak op meerdere regels van één
// offerte (bv. "Codering: domeinnaam en webhosting" + "Webhosting, jaarlijks
// gefactureerd"). Dat moet één item worden, niet één per regel: alle
// hosting-regels samenvoegen tot één regel met de unie van de soorten.
const HOSTING_KINDS = ["domeinnaam", "webhosting", "emailhosting"] as const;
const HOSTING_LABELS: Record<(typeof HOSTING_KINDS)[number], string> = {
  domeinnaam: "Domeinnaam",
  webhosting: "Webhosting",
  emailhosting: "E-mailhosting",
};

function mergeHostingLines<T extends { description: string; quantity?: number }>(items: T[]): T[] {
  const kindsOf = (d: string) =>
    (resolveBoardForProduct(d)?.briefingKinds ?? []).filter((k) =>
      (HOSTING_KINDS as readonly string[]).includes(k)
    ) as (typeof HOSTING_KINDS)[number][];
  const hosting = items.filter((i) => kindsOf(i.description).length > 0);
  if (hosting.length < 2) return items;

  const kinds = HOSTING_KINDS.filter((k) => hosting.some((i) => kindsOf(i.description).includes(k)));
  const merged = { ...hosting[0], description: kinds.map((k) => HOSTING_LABELS[k]).join(" & "), quantity: undefined };
  const firstIndex = items.indexOf(hosting[0]);
  return items.flatMap((i, idx) => (idx === firstIndex ? [merged] : hosting.includes(i) ? [] : [i]));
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

// Tekst na "Ontwerp:" (of FR "Création graphique :") tot de eerste komma of
// gedachtestreepje, als item-naam-suffix.
// "Ontwerp: flyer, X uur gewerkt" -> "Flyer"; "Création graphique : Stickers – 90 €/heure" -> "Stickers".
// Valt terug op "Ontwerp" als niets bruikbaars.
function extractOntwerpSubType(description: string | undefined): string {
  const match = description?.match(
    /(?:ontwerp|cr[ée]ation graphique|conception graphique|design graphique|graphisme)\s*:\s*([^,–]+)/i
  );
  const raw = match?.[1]?.trim();
  if (!raw || /^\.{2,}$/.test(raw)) return "Ontwerp";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

// Korte "opdracht-naam" uit de offerteregel, voor in de item-titel — anders zijn
// meerdere items van dezelfde categorie (bv. 3x "Digital") niet te onderscheiden
// zonder te moeten doorklikken. Strip bekende prefixen, neem tot de eerste komma.
function extractOpdrachtNaam(description: string | undefined): string | undefined {
  if (!description) return undefined;
  let d = description.trim();
  d = d.replace(/^\(seo e[nt] geo\)\s*/i, "");
  d = d.replace(/^(codering|codage|programmation)\s*:\s*/i, "");
  d = d.replace(/^(plugin website|plugin site (web|internet)|extension site (web|internet))\s*:\s*/i, "Plugin: ");
  d = d.replace(/^(video|vid[ée]o)\s*:\s*/i, "");
  d = d.replace(/^(foto|photo)\s*:\s*/i, "");
  d = d.replace(/^(copywriting|r[ée]daction)\s*:\s*/i, "");
  // Bij Video/Foto staat de projectnaam vóór " - taaktype" (bv. "Bedrijfsfilm - pre productie, ...");
  // FR-offertes gebruiken een gedachtestreepje (" – 90 €/heure").
  // Valt anders terug op tot de eerste komma (bv. "Homepage tekst NL, €90/uur, ...").
  const dashes = [d.indexOf(" - "), d.indexOf(" – ")].filter((i) => i !== -1);
  const dashIndex = dashes.length > 0 ? Math.min(...dashes) : -1;
  const base = dashIndex !== -1 ? d.slice(0, dashIndex) : d.split(",")[0];
  const trimmed = base.trim();
  if (!trimmed) return undefined;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

// Koppelt PRINT-regels aan het bijhorende ontwerp-item, op basis van het eerste
// woord van de opdracht-naam (bv. "Brochure (12 blz)" -> "brochure"). Vangt
// enkel print-regels op die dat woord ergens in hun omschrijving bevatten —
// zo krijgt "Ontwerp: roll-up" enkel de roll-up-regel te zien, niet de brochure.
function matchPrintItemsForOntwerp(printItems: string[], opdrachtNaam: string): string[] {
  const keyword = opdrachtNaam
    .replace(/\(.*?\)/g, "")
    .trim()
    .split(/\s+/)[0]
    ?.toLowerCase();
  if (!keyword) return [];
  return printItems.filter((p) => p.toLowerCase().includes(keyword));
}

// ---------------------------------------------------------------------------
// Briefing-templates — gebaseerd op "2026_Monday briefings.docx".
// Wat automatisch bekend is, wordt ingevuld; de rest laat je zelf aanvullen
// (contactpersoon, uren, deadline, ...) rechtstreeks in de Monday-update.
// ---------------------------------------------------------------------------
// Monday's create_update ondersteunt HTML (<b>, <br>, ...), geen Markdown.
// toBriefingHtml maakt van een array regels een HTML-string: eerste regel
// (titel) vet, en "Label: waarde"-regels krijgen een vet label.
function escapeHtml(value: string): string;
function escapeHtml(value: string | undefined): string | undefined;
function escapeHtml(value: string | undefined): string | undefined {
  if (value == null) return value;
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function sanitizeCustomerForHtml(c?: CustomerDetails): CustomerDetails | undefined {
  if (!c) return c;
  const out: CustomerDetails = {};
  for (const [k, v] of Object.entries(c)) {
    (out as Record<string, string | undefined>)[k] = typeof v === "string" ? escapeHtml(v) : v;
  }
  return out;
}

function toBriefingHtml(lines: string[]): string {
  return lines
    .map((line, i) => {
      if (i === 0) return `<b>${line}</b>`;
      // Lijstregels ("- 10 x Polo: ...") niet als label behandelen.
      const match = line.startsWith("- ") ? null : line.match(/^([^:]+):(.*)$/);
      if (match) return `<b>${match[1]}:</b>${match[2]}`;
      return line;
    })
    .join("<br>");
}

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
  const productieOfferteLines =
    params.printItems && params.printItems.length > 0
      ? ["Status productie offerte: ", ...params.printItems.map((p) => `- ${p}`)]
      : ["Status productie offerte: "];

  return toBriefingHtml([
    "BRIEFING ONTWERP",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "",
    "Status ontwerp offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "",
    ...productieOfferteLines,
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildWebBriefing(params: {
  customerName: string;
  dealReference: string;
  productDescription?: string;
  quotationTotal?: number;
  customer?: CustomerDetails;
  quantity?: number;
}) {
  return toBriefingHtml([
    "BRIEFING WEB",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    `BTW-nummer: ${params.customer?.vatNumber ?? "Enkel nodig bij nieuwe website (privacycharter)"}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "",
    "Hosting gegevens: ",
    "Deadline live: ",
    "Talen: NL / FR / ENG / …",
    "",
    "Benaming NAS: ",
    "",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildDomeinnaamBriefing(params: { customerName: string; dealReference: string; customer?: CustomerDetails }) {
  const c = params.customer;
  return toBriefingHtml([
    "AANKOOP DOMEINNAAM",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${c?.email ? ` (${c.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    `Bedrijfsnaam: ${c?.companyName ?? params.customerName}`,
    `BTW-nummer: ${c?.vatNumber ?? ""}`,
    "",
    "Domeinnaam: ",
    "",
    `Voornaam: ${c?.firstName ?? ""}`,
    `Naam: ${c?.lastName ?? ""}`,
    `Straat: ${c?.addressLine ?? ""}`,
    "Huisnummer: ",
    `Postcode: ${c?.postalCode ?? ""}`,
    `Stad: ${c?.city ?? ""}`,
    `E-mail: ${c?.email ?? ""}`,
    `Telefoon: ${c?.phone ?? ""}`,
    `Land: ${c?.country ?? ""}`,
    "",
    "Taal: NL / FR / ENG / …",
    "Beheer door Castaar: Ja / Nee",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildWebhostingBriefing(params: { customerName: string; dealReference: string; customer?: CustomerDetails }) {
  return toBriefingHtml([
    "AANKOOP WEBHOSTING",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    "Domeinnaam: ",
    "Datum: ",
    "Beheer door Castaar: Ja / Nee",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildEmailHostingBriefing(params: { customerName: string; dealReference: string; customer?: CustomerDetails }) {
  return toBriefingHtml([
    "AANKOOP E-MAILHOSTING",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    "Domeinnaam: ",
    "Datum: ",
    "Inbox: 5GB / 50GB / 100GB",
    "E-mailadressen: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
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
  return toBriefingHtml([
    "BRIEFING ADVERTISING",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildDigitalBriefing(params: BriefingParams) {
  return toBriefingHtml([
    "BRIEFING DIGITAL",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildCopyBriefing(params: BriefingParams) {
  return toBriefingHtml([
    "BRIEFING COPY",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "Contact copy: ",
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "",
    "Taal: NL / FR / ENG / …",
    "",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken in totaal met de klant: `,
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildSocialAboBriefing(params: BriefingParams) {
  return toBriefingHtml([
    "BRIEFING SOCIAL (abonnement)",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "",
    "Eén visual: 1080 x 1440 px",
    "Meerdere visuals: in 1080 x 1440 px én 1080 x 1080 px",
    "Opvolgende visuals: voor LinkedIn ook nodig in PDF-formaat (vanaf meer dan 2 visuals)",
    "",
    "In SoMe abo: Ja",
    "Abonnement offerte: goedgekeurd",
    `x aantal post's per maand. ${params.quantity != null ? params.quantity : "x"} uur ontwerp afgesproken per maand: `,
    "",
    "Benaming NAS: ",
  ]);
}

function buildSocialExtraBriefing(params: BriefingParams) {
  return toBriefingHtml([
    "BRIEFING SOCIAL (extra post)",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "",
    "Eén visual: 1080 x 1440 px",
    "Meerdere visuals: in 1080 x 1440 px én 1080 x 1080 px",
    "Opvolgende visuals: voor LinkedIn ook nodig in PDF-formaat (vanaf meer dan 2 visuals)",
    "",
    "In SoMe abo: Nee",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant voor de eerste voorstellen: `,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "",
    "Benaming NAS: ",
  ]);
}

function buildProductieInternFolieBriefing(params: BriefingParams) {
  return toBriefingHtml([
    "BRIEFING PRODUCTIE INTERN (folie)",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / herstelling / …",
    "",
    "Info belettering: ",
    "Snijfolie: ",
    "Printfolie: ",
    "",
    "Afhandeling: ",
    "Afwerking: ",
    "",
    "Locatie belettering / plaatsing: Werkplaats / Tubize / In de garage / Bij klant",
    "Levering: Afhaling door klant / Meenemen bij klant / Verzenden naar klant",
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildProductieInternNietFolieBriefing(params: BriefingParams) {
  return toBriefingHtml([
    "BRIEFING PRODUCTIE INTERN",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / herstelling / …",
    "",
    "Info bedrukking: ",
    "Aantal stuks: ",
    "Formaat: B x H mm",
    "",
    "Afhandeling: ",
    "Afwerking: ",
    "",
    "Locatie belettering / plaatsing: Werkplaats / Tubize / In de garage / Bij klant",
    "Levering: Afhaling door klant / Meenemen bij klant / Verzenden naar klant",
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildAccountManagementBriefing(params: BriefingParams) {
  return toBriefingHtml([
    "BRIEFING ACCOUNT MANAGEMENT",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    "(Highlights = BOLD & ORANJE) >> strakke deadline / hou rekening met / …",
    "",
    "Status offerte: goedgekeurd",
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant in totaal: `,
    "In regie: ",
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
}

function buildFotoVideoBriefing(params: BriefingParams) {
  // Placeholder-template: naamgeving/structuur voor Foto & Video nog te bevestigen.
  return toBriefingHtml([
    "BRIEFING FOTO/VIDEO (voorlopig)",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    `Dealnummer TL: ${params.dealReference}`,
    "",
    `Opdracht: ${params.productDescription ?? ">> hier komt de uitleg vd briefing te staan"}`,
    `${params.quantity != null ? params.quantity : "x"} uur afgesproken met de klant: `,
    "",
    "Benaming NAS: ",
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "",
    "Extra info?: ",
  ]);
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
  fotovideo: buildFotoVideoBriefing,
  accountmanagement: buildAccountManagementBriefing,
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

// Vaste sjabloonzin die op zowat elke offerte staat (geldigheidsclausule) —
// géén echte opmerking, altijd wegfilteren vóór we iets vergelijken/posten.
// FR-variant: "Cette offre / Ce devis est valable 7 jours à partir de ...".
const BOILERPLATE_QUOTATION_TEXT =
  /(?:deze offerte is 7 dagen geldig vanaf|(?:cette offre|ce devis) est valable 7 jours)[^.\n]*\.?/gi;

function stripBoilerplate(text: string): string {
  return text
    .replace(BOILERPLATE_QUOTATION_TEXT, "")
    .replace(/<[^>]+>/g, "") // eventuele HTML-tags (CloudSign-tekst komt soms als HTML binnen)
    .replace(/\n{2,}/g, "\n")
    .trim();
}

// Teamleader heeft geen "quotation.updated"-webhook — enkel "deal.updated" bestaat.
// Die vuurt bij élke wijziging aan de deal, dus we filteren hier zelf: enkel iets
// doen als (a) de offerte al verwerkt is via deal.won, en (b) het vrije "text"-veld
// van de offerte (waar opmerkingen/CloudSign-feedback in terechtkomen) gewijzigd is
// t.o.v. de vorige keer. Bij een wijziging: nieuwe update op het bestaande Monday-item.
async function handleDealUpdated(req: NextRequest, dealId: string, account: TeamleaderAccount) {
  const secretParam = req.nextUrl.searchParams.get("secret");
  if (!process.env.WEBHOOK_SECRET || secretParam !== process.env.WEBHOOK_SECRET) {
    console.warn("[teamleader/webhook] deal.updated: ongeldige/ontbrekende secret, geweigerd.");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const accessToken = await getValidAccessToken(account);
    const deal = await getDeal(accessToken, dealId);
    const quotationId: string | undefined = deal?.quotations?.[0]?.id;
    if (!quotationId) {
      return NextResponse.json({ received: true, skipped: "geen offerte gekoppeld" });
    }

    const processed = await getProcessedQuotation(quotationId);
    if (!processed) {
      return NextResponse.json({ received: true, skipped: "offerte nog niet verwerkt via deal.won" });
    }
    if (processed.mondayItemIds.length === 0) {
      return NextResponse.json({ received: true, skipped: "offerte wordt nog verwerkt" });
    }

    const quotation = await getQuotation(accessToken, quotationId);
    const rawText = (quotation?.text ?? "").trim();

    if (rawText === (processed.lastRemark ?? "")) {
      return NextResponse.json({ received: true, skipped: "geen wijziging in offerte-tekst" });
    }

    // lastRemark bijwerken gebeurt hieronder ongeacht of er een echte opmerking
    // overblijft na het strippen — zo vergelijken we bij de volgende wijziging
    // weer tegen de volledige raw tekst, niet tegen een al-gestripte versie.
    const remark = stripBoilerplate(rawText);

    if (!remark) {
      await updateQuotationRemark(quotationId, rawText);
      return NextResponse.json({ received: true, skipped: "enkel standaardtekst, geen echte opmerking" });
    }

    console.log(`[teamleader/webhook] Nieuwe opmerking op offerte ${quotationId}:`, remark);

    const responsibleUserId: string | undefined = deal?.responsible_user?.id;
    let mondayApiToken: string | undefined;
    if (responsibleUserId) {
      mondayApiToken = (await getMondayTokenForTeamleaderUser(responsibleUserId)) ?? undefined;
    }

    const updateText = toBriefingHtml(["NIEUWE OPMERKING OP OFFERTE", escapeHtml(remark)]);
    for (const itemId of processed.mondayItemIds) {
      try {
        await createMondayUpdate(itemId, updateText, mondayApiToken);
      } catch (err) {
        console.error(`[teamleader/webhook] Opmerking posten op item ${itemId} mislukt:`, err);
      }
    }

    await updateQuotationRemark(quotationId, rawText);

    return NextResponse.json({ received: true, remarkPosted: true, itemIds: processed.mondayItemIds });
  } catch (err) {
    console.error(`[teamleader/webhook] deal.updated verwerking mislukt voor deal ${dealId}:`, err);
    return NextResponse.json({ error: "Verwerking mislukt", details: `${err}` }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// Stiksel (zusterbedrijf, eigen Teamleader-account): een gewonnen deal wordt
// precies 1 item op het TEXTIEL-bord, met alle offerteregels (kledij, aantallen,
// bedrukking) als lijst in de briefing — geen board-mapping per regel zoals bij
// Castaar. Template: "Stiksel - Briefing textiel" op het BRIEFING TEMPLATES-bord.
// ---------------------------------------------------------------------------
const TEXTIEL_ACCOUNT_COLUMN = "person";

function buildStikselBriefing(params: {
  customerName: string;
  dealReference: string;
  customer?: CustomerDetails;
  lines: string[];
}) {
  return toBriefingHtml([
    "BRIEFING STIKSEL",
    "-------------------------------------------",
    `Contact klant: ${params.customerName}${params.customer?.email ? ` (${params.customer.email})` : ""}`,
    "",
    "Offerteregels: ",
    ...(params.lines.length > 0 ? params.lines.map((l) => `- ${l}`) : ["- (geen regels gevonden)"]),
    "",
    "Uitleg bedrukking: verduidelijken indien opsplitsing technieken / kleuren borduurdraad",
    "",
    "Benaming NAS: ",
    "",
    `Dealnummer Teamleader: ${params.dealReference}`,
    "",
    `Telefoonnr: ${params.customer?.phone ?? ""}`,
    "-------------------------------------------",
  ]);
}

async function handleStikselDealWon(req: NextRequest, dealId: string) {
  const secretParam = req.nextUrl.searchParams.get("secret");
  if (!process.env.WEBHOOK_SECRET || secretParam !== process.env.WEBHOOK_SECRET) {
    console.warn("[teamleader/webhook] stiksel deal.won: ongeldige/ontbrekende secret, geweigerd.");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const boardId = process.env.MONDAY_BOARD_TEXTIEL;
  const groupId = process.env.MONDAY_GROUP_TEXTIEL;
  if (!boardId || !groupId) {
    console.error("[teamleader/webhook] MONDAY_BOARD_TEXTIEL / MONDAY_GROUP_TEXTIEL niet gezet.");
    return NextResponse.json({ error: "Server niet correct geconfigureerd" }, { status: 500 });
  }

  let claimedQuotationId: string | undefined;
  let completed = false;

  try {
    const accessToken = await getValidAccessToken("stiksel");
    console.log(`[teamleader/webhook] Stiksel-deal ${dealId} ophalen bij Teamleader...`);
    const deal = await getDeal(accessToken, dealId);

    const quotationId: string | undefined = deal?.quotations?.[0]?.id;
    if (!quotationId) {
      console.error(`[teamleader/webhook] Stiksel-deal ${dealId} heeft geen gekoppelde offerte.`);
      return NextResponse.json({ error: "Geen offerte gekoppeld aan deze deal" }, { status: 422 });
    }

    if (!(await claimQuotation(quotationId))) {
      console.log(`[teamleader/webhook] Stiksel-offerte ${quotationId} is al verwerkt (of in verwerking), sla over.`);
      return NextResponse.json({ received: true, skipped: "already processed" });
    }
    claimedQuotationId = quotationId;

    const quotation = await getQuotation(accessToken, quotationId);
    const lineItems = extractLineItems(quotation);
    const { name: customerName, details: customerDetails } = await resolveCustomerDetails(accessToken, deal);
    const dealReference = deal?.reference ?? dealId;

    const responsibleUserId: string | undefined = deal?.responsible_user?.id;
    let mondayApiToken: string | undefined;
    let mondayUserId: string | undefined;
    if (responsibleUserId) {
      try {
        mondayApiToken = (await getMondayTokenForTeamleaderUser(responsibleUserId)) ?? undefined;
        if (mondayApiToken) mondayUserId = await getMe(mondayApiToken);
      } catch (err) {
        console.error(`[teamleader/webhook] Kon Monday-gebruiker voor ${responsibleUserId} niet bepalen:`, err);
      }
    }

    console.log("[teamleader/webhook] Stiksel opgehaalde data:", {
      dealTitle: deal?.title,
      dealReference,
      customerName,
      lineItems,
      heeftEigenMondayToken: !!mondayApiToken,
    });

    if (process.env.WEBHOOK_LOG_ONLY === "true") {
      console.log("[teamleader/webhook] WEBHOOK_LOG_ONLY actief, geen Monday-item aangemaakt.");
      return NextResponse.json({ received: true, logOnly: true, account: "stiksel", customerName, lineItems });
    }

    if (!customerName) {
      console.error("[teamleader/webhook] Kon geen klantnaam bepalen (Stiksel).");
      return NextResponse.json({ error: "Geen klantnaam gevonden" }, { status: 422 });
    }

    const itemName = deal?.title
      ? `${customerName.toUpperCase()} - ${deal.title}`
      : `${customerName.toUpperCase()} - Textiel`;
    const columnValues = mondayUserId
      ? { [TEXTIEL_ACCOUNT_COLUMN]: { personsAndTeams: [{ id: Number(mondayUserId), kind: "person" }] } }
      : undefined;

    console.log(`[teamleader/webhook] TEXTIEL-item '${itemName}' aanmaken op board ${boardId}, groep ${groupId}...`);
    const result = await createMondayItem({ boardId, groupId, itemName, columnValues }, mondayApiToken);
    const mondayItemId: string | undefined = result?.create_item?.id;
    if (!mondayItemId) {
      return NextResponse.json({ error: "Monday-item niet aangemaakt" }, { status: 502 });
    }

    const lines = lineItems.map((i) => {
      const desc = escapeHtml(i.description);
      return i.quantity != null ? `${i.quantity} x ${desc}` : desc;
    });
    const briefingText = buildStikselBriefing({
      customerName: escapeHtml(customerName),
      dealReference,
      customer: sanitizeCustomerForHtml(customerDetails),
      lines,
    });

    try {
      await createMondayUpdate(mondayItemId, briefingText, mondayApiToken);
    } catch (err) {
      console.error(`[teamleader/webhook] Stiksel-briefing plaatsen mislukt (item wel aangemaakt):`, err);
    }

    await markQuotationProcessed(quotationId, mondayItemId, boardId, (quotation?.text ?? "").trim() || null);
    completed = true;

    return NextResponse.json({ received: true, account: "stiksel", createdItems: [{ itemId: mondayItemId, boardId }] });
  } catch (err) {
    console.error(`[teamleader/webhook] Verwerking van Stiksel-deal ${dealId} mislukt:`, err);
    return NextResponse.json({ error: "Verwerking mislukt", details: `${err}` }, { status: 500 });
  } finally {
    if (claimedQuotationId && !completed) {
      await releaseQuotationClaim(claimedQuotationId).catch((err) =>
        console.error(`[teamleader/webhook] Claim vrijgeven mislukt voor ${claimedQuotationId}:`, err)
      );
    }
  }
}

// Een deal telt als "net aanvaard" als hij nog niet verwerkt is, nu in de fase
// "Aanvaard" staat en die fase voor het eerst recent betrad. Status won of een
// aanvaarde offerte volstaat bewust niet: afgewerkte deals die naar een volgende
// fase schuiven hebben die ook, en zijn vaak manueel in Monday aangemaakt (dus
// niet gekend in processed_quotations). Echte goedkeuringen lopen via deal.won.
const ACCEPT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const ACCEPT_CUTOFF_MS = new Date("2026-11-05T00:00:00Z").getTime();

async function checkRecentlyAccepted(
  account: TeamleaderAccount,
  dealId: string
): Promise<{ accepted: boolean; reason: string }> {
  const accessToken = await getValidAccessToken(account);
  const deal = await getDeal(accessToken, dealId);
  const quotationId: string | undefined = deal?.quotations?.[0]?.id;
  if (!quotationId) return { accepted: false, reason: "geen offerte gekoppeld" };

  if (await getProcessedQuotation(quotationId)) return { accepted: false, reason: "al verwerkt" };

  const phaseId: string | undefined = deal?.current_phase?.id;
  if (!phaseId) return { accepted: false, reason: "geen huidige fase" };

  const phases = await listDealPhases(accessToken);
  const phaseName = phases.find((p) => p.id === phaseId)?.name ?? "";
  if (!/aanvaard/i.test(phaseName)) return { accepted: false, reason: `fase "${phaseName}"` };

  // De eerste keer in deze fase telt: een deal die eerder al aanvaard was en
  // terug naar "Aanvaard" gesleept wordt, is geen nieuwe aanvaarding.
  const phaseStarts = (deal?.phase_history ?? [])
    .filter((p: any) => p?.phase?.id === phaseId && p?.started_at)
    .map((p: any) => new Date(p.started_at).getTime());
  if (phaseStarts.length === 0) return { accepted: false, reason: "fasestart onbekend" };

  const firstAccepted = Math.min(...phaseStarts);
  if (firstAccepted < ACCEPT_CUTOFF_MS) return { accepted: false, reason: "aanvaard vóór startdatum" };
  if (Date.now() - firstAccepted > ACCEPT_WINDOW_MS) return { accepted: false, reason: "niet recent aanvaard" };

  return { accepted: true, reason: `fase "${phaseName}"` };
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

  if (!dealId) {
    console.error("[teamleader/webhook] Geen deal-ID gevonden in webhook payload.");
    return NextResponse.json({ error: "Geen deal-ID in payload" }, { status: 400 });
  }

  // Elk Teamleader-account registreert zijn webhook met ?account=... in de URL
  // (Castaar zonder parameter, voor de bestaande registratie).
  const account = parseAccount(req.nextUrl.searchParams.get("account"));
  if (!account) {
    console.warn("[teamleader/webhook] Onbekend account in webhook-URL, geweigerd.");
    return NextResponse.json({ error: "Onbekend account" }, { status: 400 });
  }

  // Secret vóór alles controleren: een call met een ongeldige/verouderde secret
  // mag geen offerte claimen (anders verliest de geldige call de claim).
  if (!process.env.WEBHOOK_SECRET || req.nextUrl.searchParams.get("secret") !== process.env.WEBHOOK_SECRET) {
    console.warn("[teamleader/webhook] Ongeldige of ontbrekende webhook secret, request geweigerd.");
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (eventType === "deal.updated" || eventType === "deal.moved") {
    // Accounts slepen een deal soms manueel naar de fase "Aanvaard" i.p.v. de
    // offerte via CloudSign te laten tekenen. Dan vuurt geen deal.won, enkel
    // deal.moved/deal.updated. Is de deal net aanvaard en nog niet verwerkt,
    // dan behandelen we dit als deal.won (claimQuotation voorkomt dubbels).
    const check = await checkRecentlyAccepted(account, dealId).catch((err) => {
      console.error(`[teamleader/webhook] Aanvaard-check mislukt voor deal ${dealId}:`, err);
      return { accepted: false, reason: "check mislukt" };
    });
    if (!check.accepted) {
      if (eventType === "deal.updated") return handleDealUpdated(req, dealId, account);
      return NextResponse.json({ received: true, skipped: `deal.moved: ${check.reason}` });
    }
    console.log(`[teamleader/webhook] ${eventType} voor deal ${dealId} behandeld als deal.won (${check.reason}).`);
  } else if (eventType && eventType !== "deal.won") {
    console.log(`[teamleader/webhook] Event type '${eventType}' genegeerd (verwacht: deal.won).`);
    return NextResponse.json({ received: true, skipped: "wrong event type" });
  }

  // Vanaf hier is het een deal.won. Stiksel heeft een eigen, eenvoudiger flow.
  if (account === "stiksel") {
    return handleStikselDealWon(req, dealId);
  }

  let quotationId: string | undefined;
  let claimed = false;
  let completed = false;
  let quotationTextForMark: string | null = null;
  const createdItems: { itemId: string; boardId: string }[] = [];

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

    // --- 2. Idempotency: atomisch claimen (zie claimQuotation) ---
    if (!(await claimQuotation(quotationId))) {
      console.log(`[teamleader/webhook] Offerte ${quotationId} is al verwerkt (of in verwerking), sla over.`);
      return NextResponse.json({ received: true, skipped: "already processed" });
    }
    claimed = true;

    // --- 3. Offerte + klant ophalen ---
    console.log(`[teamleader/webhook] Offerte ${quotationId} ophalen bij Teamleader...`);
    const quotation = await getQuotation(accessToken, quotationId);
    quotationTextForMark = (quotation?.text ?? "").trim() || null;
    const lineItems = extractLineItems(quotation);
    const { name: customerName, details: customerDetails } = await resolveCustomerDetails(accessToken, deal);
    const dealReference = deal?.reference ?? dealId;

    // --- 3b. Monday-token van de dealeigenaar opzoeken (proxy voor "wie maakte de offerte") ---
    // Teamleader kent geen "offerte gemaakt door"-veld, enkel de dealeigenaar (responsible_user).
    // Staat die niet gekoppeld via /link-monday, dan valt terug op het gedeelde MONDAY_API_TOKEN.
    const responsibleUserId: string | undefined = deal?.responsible_user?.id;
    let mondayApiToken: string | undefined;
    let mondayUserId: string | undefined;
    let responsibleUserName: string | undefined;
    if (responsibleUserId) {
      try {
        const responsibleUser = await getUser(accessToken, responsibleUserId);
        responsibleUserName =
          [responsibleUser?.first_name, responsibleUser?.last_name].filter(Boolean).join(" ") || undefined;
        mondayApiToken = (await getMondayTokenForTeamleaderUser(responsibleUserId)) ?? undefined;
        if (mondayApiToken) {
          mondayUserId = await getMe(mondayApiToken);
        }
      } catch (err) {
        console.error(`[teamleader/webhook] Kon dealeigenaar ${responsibleUserId} niet ophalen:`, err);
      }
    }
    console.log("[teamleader/webhook] Dealeigenaar:", {
      responsibleUserId,
      responsibleUserName,
      heeftEigenMondayToken: !!mondayApiToken,
      mondayUserId,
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
    // FR-offertes: sectie "IMPRESSION".
    const isPrintSection = (title: string) => /print|impression/.test(title.toLowerCase());
    const printItems = lineItems.filter((i) => isPrintSection(i.sectionTitle)).map((i) => i.description);
    const nonPrintItems = lineItems.filter((i) => !isPrintSection(i.sectionTitle));

    if (printItems.length > 0) {
      console.log(`[teamleader/webhook] PRINT-regels (geen eigen item, enkel in briefing):`, printItems);
    }

    // Plugin-regels ("Plugin website: ...") worden geen eigen item, maar een
    // subitem op het hoofd-website-item van dezelfde offerte. Eerst alle
    // andere regels verwerken (zodat het hoofd-item al bestaat), dan de plugins.
    const isPluginLine = (desc: string) => resolveBoardForProduct(desc)?.isPlugin === true;
    const itemsToProcess = mergeHostingLines(nonPrintItems.filter((i) => !isPluginLine(i.description)));
    const pluginItems = nonPrintItems.filter((i) => isPluginLine(i.description));

    let mainWebsiteItemId: string | undefined;

    // Bij precies 1 ontwerp-item in de offerte is er geen ambiguïteit: alle
    // PRINT-regels horen daarbij, ongeacht of de woorden overeenkomen (bv.
    // "Ontwerp: cutcontour" + PRINT-regel "reclamebord" horen samen). Enkel bij
    // meerdere ontwerp-items (bv. roll-up + brochure) is keyword-matching nodig
    // om te bepalen welke PRINT-regel bij welk ontwerp-item hoort.
    const ontwerpItemCount = itemsToProcess.filter(
      (i) => resolveBoardForProduct(i.description)?.briefingKinds.includes("ontwerp")
    ).length;

    for (const { description: productDescription, quantity } of itemsToProcess) {
      const boardMatch = withBoardId(resolveBoardForProduct(productDescription));
      if (!boardMatch) {
        console.log(
          `[teamleader/webhook] Geen board-mapping voor regel '${productDescription}', overgeslagen.`
        );
        continue;
      }

      // Naamgeving per categorie (feedback van account-team):
      // - Ontwerp: al opdracht-specifiek (projectType = "Flyer", "Logo", ...) -> KLANT - OPDRACHT
      // - Advertising/Digital/Social: KLANT - OPDRACHT (geen categorie-label in de naam)
      // - Copy: KLANT - OPDRACHT - COPY (categorie-label helemaal achteraan)
      // - Website/Domeinnaam/Webhosting/E-mailhosting: KLANT - CATEGORIE - OPDRACHT (ongewijzigd)
      const isOntwerp = boardMatch.briefingKinds.includes("ontwerp");
      const isCopy = boardMatch.briefingKinds.includes("copy");
      const isNoLabelCategory = ["advertising", "digital", "social_abo", "social_extra", "fotovideo", "accountmanagement"].some((k) =>
        boardMatch.briefingKinds.includes(k as BriefingKind)
      );
      const opdrachtNaam = extractOpdrachtNaam(productDescription);
      const klant = customerName.toUpperCase();
      let itemName: string;
      if (isOntwerp || !opdrachtNaam) {
        itemName = `${klant} - ${boardMatch.projectType}`;
      } else if (isCopy) {
        itemName = `${klant} - ${opdrachtNaam} - COPY`;
      } else if (isNoLabelCategory) {
        itemName = `${klant} - ${opdrachtNaam}`;
      } else {
        itemName = `${klant} - ${boardMatch.projectType} - ${opdrachtNaam}`;
      }

      // OFFERTE-kolom = aantal uren/eenheden van de offerteregel (kolom-ID/type verschilt per board).
      // ACCOUNT-kolom = de dealeigenaar, als die een gekoppeld Monday-account
      // heeft via /link-monday (kolom-ID verschilt ook per board: "person" vs "mensen").
      const columnValuesObj: Record<string, unknown> = {};
      const offerteColumn = OFFERTE_COLUMN_BY_BOARD[boardMatch.boardEnvVar];
      if (offerteColumn && quantity != null) {
        columnValuesObj[offerteColumn.id] = offerteColumn.type === "text" ? String(quantity) : quantity;
      }
      const accountColumnId = ACCOUNT_COLUMN_BY_BOARD[boardMatch.boardEnvVar];
      if (accountColumnId && mondayUserId) {
        columnValuesObj[accountColumnId] = { personsAndTeams: [{ id: Number(mondayUserId), kind: "person" }] };
      }
      const columnValues = Object.keys(columnValuesObj).length > 0 ? columnValuesObj : undefined;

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
        // Briefing-body is HTML (Monday's create_update ondersteunt <b>/<br>), dus
        // externe tekst (klantnaam, offerte-omschrijving, ...) hier html-escapen.
        const fullParams = {
          customerName: escapeHtml(customerName),
          dealReference,
          productDescription: escapeHtml(productDescription),
          quotationTotal,
          customer: sanitizeCustomerForHtml(customerDetails),
          quantity,
        };
        // Enkel de print-regels die bij DIT ontwerp-item horen (bv. enkel de
        // roll-up-regel bij "Ontwerp: roll-up"), niet alle print-regels van de offerte.
        const matchedPrintItems = isOntwerp
          ? (ontwerpItemCount <= 1 ? printItems : matchPrintItemsForOntwerp(printItems, boardMatch.projectType)).map(
              (p) => escapeHtml(p)
            )
          : [];

        const briefingText = boardMatch.briefingKinds
          .map((kind) => {
            if (kind === "web") return buildWebBriefing(fullParams);
            if (kind === "ontwerp") return buildOntwerpBriefing({ ...fullParams, printItems: matchedPrintItems });
            return BRIEFING_BUILDERS[kind](fullParams);
          })
          .join("<br><br>");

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
        if (!mainWebsiteItemId && boardMatch.briefingKinds.includes("web")) {
          mainWebsiteItemId = mondayItemId;
        }
      }
    }

    // --- 5b. Plugin-regels als subitem op het hoofd-website-item ---
    for (const { description: productDescription, quantity } of pluginItems) {
      const boardMatch = withBoardId(resolveBoardForProduct(productDescription));
      if (!boardMatch) continue;

      const subitemName = extractOpdrachtNaam(productDescription) ?? "Plugin";

      if (mainWebsiteItemId) {
        // Subitem-boards hebben andere kolommen dan het hoofdbord (geen OFFERTE-kolom
        // hier) — dus geen columnValues meesturen, enkel de naam.
        console.log(`[teamleader/webhook] Subitem '${subitemName}' aanmaken op item ${mainWebsiteItemId}...`);
        try {
          const subResult = await createMondaySubitem(mainWebsiteItemId, subitemName, undefined, mondayApiToken);
          console.log(`[teamleader/webhook] Subitem aangemaakt: ${subResult?.create_subitem?.id}`);
        } catch (err) {
          console.error(`[teamleader/webhook] Subitem aanmaken mislukt voor '${subitemName}':`, err);
        }
        continue;
      }

      // Geen hoofd-website-item in deze offerte -> fallback: gewoon top-level item.
      console.log(
        `[teamleader/webhook] Geen hoofd-website-item gevonden, '${subitemName}' als los item aanmaken.`
      );
      const offerteColumn = OFFERTE_COLUMN_BY_BOARD[boardMatch.boardEnvVar];
      const fallbackColumnValues =
        offerteColumn && quantity != null
          ? { [offerteColumn.id]: offerteColumn.type === "text" ? String(quantity) : quantity }
          : undefined;
      const itemName = `${customerName.toUpperCase()} - Website - ${subitemName}`;
      const result = await createMondayItem(
        { boardId: boardMatch.boardId, groupId: boardMatch.groupId, itemName, columnValues: fallbackColumnValues },
        mondayApiToken
      );
      const mondayItemId = result?.create_item?.id;
      if (mondayItemId) createdItems.push({ itemId: mondayItemId, boardId: boardMatch.boardId });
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
      createdItems.map((i) => i.boardId).join(","),
      quotationTextForMark
    );
    completed = true;

    return NextResponse.json({ received: true, createdItems });
  } catch (err) {
    console.error(`[teamleader/webhook] Verwerking van deal ${dealId} mislukt:`, err);
    return NextResponse.json(
      { error: "Verwerking mislukt", details: `${err}` },
      { status: 500 }
    );
  } finally {
    // Niet afgerond na een claim: wat al aangemaakt is vastleggen (anders maakt
    // een retry dubbels), en enkel bij niets aangemaakt de claim vrijgeven.
    if (claimed && !completed && quotationId) {
      const qid = quotationId;
      const settle =
        createdItems.length > 0
          ? markQuotationProcessed(
              qid,
              createdItems.map((i) => i.itemId).join(","),
              createdItems.map((i) => i.boardId).join(","),
              quotationTextForMark
            )
          : releaseQuotationClaim(qid);
      await settle.catch((err) => console.error(`[teamleader/webhook] Claim afhandelen mislukt voor ${qid}:`, err));
    }
  }
}
