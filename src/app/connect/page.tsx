import { getTeamleaderAuthUrl } from "@/lib/teamleader";
import { parseAccount, TEAMLEADER_ACCOUNTS } from "@/lib/accounts";

// Ga naar /connect (Castaar) of /connect?account=stiksel om de OAuth-koppeling
// met Teamleader te starten. Enkel bedoeld voor eenmalige/interne setup, niet
// voor eindgebruikers.
export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const raw = (await searchParams).account;
  const account = parseAccount(typeof raw === "string" ? raw : undefined);
  if (!account) {
    return <main style={{ padding: 40, fontFamily: "sans-serif" }}>Onbekend account.</main>;
  }
  const label = TEAMLEADER_ACCOUNTS[account].label;
  const authUrl = getTeamleaderAuthUrl(account);

  return (
    <main style={{ padding: 40, fontFamily: "sans-serif", maxWidth: 600 }}>
      <h1>Teamleader ({label}) ↔ Monday.com koppeling</h1>
      <p>
        Klik hieronder om in te loggen bij het Teamleader-account van{" "}
        <b>{label}</b> en toestemming te geven voor deze integratie. Dit hoeft
        maar één keer per account. Ben je in deze browser al ingelogd op een
        ander Teamleader-account, log dan eerst uit (of gebruik een
        privévenster).
      </p>
      <a
        href={authUrl}
        style={{
          display: "inline-block",
          marginTop: 20,
          padding: "12px 24px",
          background: "#FF5B5B",
          color: "white",
          borderRadius: 8,
          textDecoration: "none",
          fontWeight: 600,
        }}
      >
        Verbind met Teamleader ({label})
      </a>

      <p style={{ marginTop: 40, fontSize: 14, color: "#666" }}>
        Als de integratie nog in &quot;draft&quot; staat op Teamleader, krijg
        je mogelijk een waarschuwingsscherm dat de app niet gepubliceerd is —
        dat is normaal, gewoon bevestigen.
      </p>
    </main>
  );
}
