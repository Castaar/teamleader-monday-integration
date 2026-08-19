import { listUsers } from "@/lib/teamleader";
import { getValidAccessToken } from "@/lib/teamleader-auth";
import LinkMondayForm from "./form";

export const dynamic = "force-dynamic";

// Elk teamlid koppelt hier eenmalig zijn eigen Monday API-token aan zijn
// Teamleader-account. Zo wordt een Monday-item/briefing straks aangemaakt
// namens de persoon die de deal beheert, niet altijd via 1 gedeeld account.
// Het token wordt rechtstreeks naar de server gestuurd en enkel in de
// database bewaard — het komt nergens anders terecht.
export default async function LinkMondayPage() {
  const accessToken = await getValidAccessToken();
  const users = await listUsers(accessToken);

  const options = (users ?? []).map((u: any) => ({
    id: u.id,
    label: [u.first_name, u.last_name].filter(Boolean).join(" ") || u.email,
  }));

  return (
    <main style={{ padding: 40, fontFamily: "sans-serif", maxWidth: 600 }}>
      <h1>Monday-token koppelen</h1>
      <p>
        Kies jezelf, plak je persoonlijke Monday API-token (Monday avatar
        &gt; Ontwikkelaars &gt; Mijn tokens), en klik op opslaan. Enkel nodig
        als je zelf offertes/deals beheert in Teamleader.
      </p>
      <LinkMondayForm options={options} />
    </main>
  );
}
