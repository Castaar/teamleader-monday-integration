// Helper-functies om met de Teamleader API te praten (OAuth2)
// Docs: https://developer.teamleader.eu/

const TL_AUTH_URL = "https://focus.teamleader.eu/oauth2/authorize";
const TL_TOKEN_URL = "https://focus.teamleader.eu/oauth2/access_token";
const TL_API_BASE = "https://api.teamleader.eu";

export function getTeamleaderAuthUrl() {
  const params = new URLSearchParams({
    client_id: process.env.TEAMLEADER_CLIENT_ID!,
    redirect_uri: process.env.TEAMLEADER_REDIRECT_URI!,
    response_type: "code",
  });
  return `${TL_AUTH_URL}?${params.toString()}`;
}

export async function exchangeCodeForTokens(code: string) {
  const res = await fetch(TL_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: process.env.TEAMLEADER_CLIENT_ID,
      client_secret: process.env.TEAMLEADER_CLIENT_SECRET,
      code,
      grant_type: "authorization_code",
      redirect_uri: process.env.TEAMLEADER_REDIRECT_URI,
    }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader token exchange failed: ${res.status} ${await res.text()}`);
  }

  // Bevat: access_token, refresh_token, expires_in
  return res.json();
}

export async function refreshAccessToken(refreshToken: string) {
  const res = await fetch(TL_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: process.env.TEAMLEADER_CLIENT_ID,
      client_secret: process.env.TEAMLEADER_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader token refresh failed: ${res.status} ${await res.text()}`);
  }

  return res.json();
}

// Haalt de volledige offerte-info op (webhook geeft alleen een ID mee)
export async function getQuotation(accessToken: string, quotationId: string) {
  const res = await fetch(`${TL_API_BASE}/quotations.info`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ id: quotationId }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader quotations.info failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  return data.data;
}

// Registreert de webhook-subscriptie bij Teamleader (eenmalig uit te voeren, bv. via een setup-script)
export async function registerWebhook(accessToken: string, webhookUrl: string) {
  const res = await fetch(`${TL_API_BASE}/webhooks.register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      url: webhookUrl,
      types: ["quotation.accepted"], // exacte event-naam nog te bevestigen in de Teamleader docs
    }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader webhook registratie failed: ${res.status} ${await res.text()}`);
  }

  return res.json();
}
