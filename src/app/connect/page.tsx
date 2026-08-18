import { getTeamleaderAuthUrl } from "@/lib/teamleader";

// Ga naar /connect om de OAuth-koppeling met Teamleader te starten.
// Enkel bedoeld voor eenmalige/interne setup, niet voor eindgebruikers.
export default function ConnectPage() {
  const authUrl = getTeamleaderAuthUrl();

  return (
    <main style={{ padding: 40, fontFamily: "sans-serif", maxWidth: 600 }}>
      <h1>Teamleader ↔ Monday.com koppeling</h1>
      <p>
        Klik hieronder om in te loggen bij Teamleader en toestemming te geven
        voor deze integratie. Dit hoeft maar één keer per omgeving.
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
        Verbind met Teamleader
      </a>

      <p style={{ marginTop: 40, fontSize: 14, color: "#666" }}>
        Als de integratie nog in &quot;draft&quot; staat op Teamleader, krijg
        je mogelijk een waarschuwingsscherm dat de app niet gepubliceerd is —
        dat is normaal, gewoon bevestigen.
      </p>
    </main>
  );
}
