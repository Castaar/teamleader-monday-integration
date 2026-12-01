// Helper-functies om met de Teamleader API te praten (OAuth2)
// Docs: https://developer.teamleader.eu/

const TL_AUTH_URL = "https://focus.teamleader.eu/oauth2/authorize";
const TL_TOKEN_URL = "https://focus.teamleader.eu/oauth2/access_token";
const TL_API_BASE = "https://api.teamleader.eu";

// state = de account-key (castaar/stiksel), komt ongewijzigd terug op de callback
// zodat we weten in welke token-rij de tokens moeten.
export function getTeamleaderAuthUrl(state?: string) {
  const params = new URLSearchParams({
    client_id: process.env.TEAMLEADER_CLIENT_ID!,
    redirect_uri: process.env.TEAMLEADER_REDIRECT_URI!,
    response_type: "code",
  });
  if (state) params.set("state", state);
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

// Haalt de volledige offerte-info op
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

// Haalt een deal op. De deal.won webhook geeft enkel een deal-ID mee;
// de deal bevat op zijn beurt de gekoppelde offerte(s) (deal.quotations)
// en de klant (deal.lead.customer).
export async function getDeal(accessToken: string, dealId: string) {
  const res = await fetch(`${TL_API_BASE}/deals.info`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ id: dealId }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader deals.info failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  return data.data;
}

export async function listDealPhases(accessToken: string): Promise<{ id: string; name: string }[]> {
  const res = await fetch(`${TL_API_BASE}/dealPhases.list`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    throw new Error(`Teamleader dealPhases.list failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  return data.data ?? [];
}

export async function getCompany(accessToken: string, companyId: string) {
  const res = await fetch(`${TL_API_BASE}/companies.info`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ id: companyId }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader companies.info failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  return data.data;
}

export async function getContact(accessToken: string, contactId: string) {
  const res = await fetch(`${TL_API_BASE}/contacts.info`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ id: contactId }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader contacts.info failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  return data.data;
}

export async function listUsers(accessToken: string) {
  const res = await fetch(`${TL_API_BASE}/users.list`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ page: { size: 100 } }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader users.list failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  return data.data;
}

export async function getUser(accessToken: string, userId: string) {
  const res = await fetch(`${TL_API_BASE}/users.info`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ id: userId }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader users.info failed: ${res.status} ${await res.text()}`);
  }

  const data = await res.json();
  return data.data;
}

// Registreert de webhook-subscriptie bij Teamleader (eenmalig uit te voeren, bv. via een setup-script)
export async function registerWebhook(
  accessToken: string,
  webhookUrl: string,
  eventTypes: string[] = ["deal.won", "deal.updated", "deal.moved"]
) {
  const res = await fetch(`${TL_API_BASE}/webhooks.register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      url: webhookUrl,
      types: eventTypes,
    }),
  });

  if (!res.ok) {
    throw new Error(`Teamleader webhook registratie failed: ${res.status} ${await res.text()}`);
  }

  // webhooks.register geeft 204 No Content terug bij succes, geen JSON body.
  const text = await res.text();
  return text ? JSON.parse(text) : { status: res.status };
}
