// Gekoppelde Teamleader-accounts. Castaar is het oorspronkelijke account (alles
// zonder ?account=... valt daarop terug); Stiksel is het zusterbedrijf, waarvan
// gewonnen deals op het TEXTIEL-bord in Monday terechtkomen.
// tokenRowId = de rij in teamleader_tokens (Castaar bleef op 1, zo is er geen
// migratie nodig voor de bestaande koppeling).
export const TEAMLEADER_ACCOUNTS = {
  castaar: { tokenRowId: 1, label: "Castaar" },
  stiksel: { tokenRowId: 2, label: "Stiksel" },
} as const;

export type TeamleaderAccount = keyof typeof TEAMLEADER_ACCOUNTS;

export const DEFAULT_ACCOUNT: TeamleaderAccount = "castaar";

// Leeg/ontbrekend -> Castaar. Onbekende waarde -> null (aanroeper weigert dan).
export function parseAccount(value: string | null | undefined): TeamleaderAccount | null {
  if (!value) return DEFAULT_ACCOUNT;
  const key = value.trim().toLowerCase();
  return key in TEAMLEADER_ACCOUNTS ? (key as TeamleaderAccount) : null;
}
