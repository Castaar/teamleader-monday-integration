import { listUsers } from "@/lib/teamleader";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import { parseAccount, TEAMLEADER_ACCOUNTS } from "@/lib/accounts";
import LinkMondayForm from "./form";

export const dynamic = "force-dynamic";

// Elk teamlid koppelt hier eenmalig zijn eigen Monday API-token aan zijn
// Teamleader-account. Zo wordt een Monday-item/briefing straks aangemaakt
// namens de persoon die de deal beheert, niet altijd via 1 gedeeld account.
// Het token wordt rechtstreeks naar de server gestuurd en enkel in de
// database bewaard — het komt nergens anders terecht.
// Stiksel-medewerkers gebruiken /link-monday?account=stiksel (andere Teamleader-gebruikers).
export default async function LinkMondayPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const raw = (await searchParams).account;
  const account = parseAccount(typeof raw === "string" ? raw : undefined);
  if (!account) {
    return <main style={{ padding: 40, fontFamily: "sans-serif" }}>Onbekend account.</main>;
  }
  const accessToken = await getValidAccessToken(account);
  const users = await listUsers(accessToken);

  const options = (users ?? []).map((u: any) => ({
    id: u.id,
    label: [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email,
  }));

  return (
    <main style={{ padding: 40, fontFamily: "sans-serif", maxWidth: 600 }}>
      <h1>Monday-token koppelen ({TEAMLEADER_ACCOUNTS[account].label})</h1>
      <p>
        Kies jezelf, plak je persoonlijke Monday API-token (Monday avatar
        &gt; Ontwikkelaars &gt; Mijn tokens), en klik op opslaan. Enkel nodig
        als je zelf offertes/deals beheert in Teamleader.
      </p>
      <LinkMondayForm options={options} account={account} />
    </main>
  );
}
