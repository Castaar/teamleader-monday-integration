# Teamleader → Monday.com integratie

Automatisch taken aanmaken in Monday.com wanneer een offerte in Teamleader wordt goedgekeurd.

## Status
- [x] Next.js project opgezet
- [x] OAuth callback route (`/api/teamleader/callback`)
- [x] Webhook ontvangst route (`/api/teamleader/webhook`) — nog te implementeren
- [x] Monday.com API helper (`src/lib/monday.ts`)
- [x] Teamleader API helper (`src/lib/teamleader.ts`)
- [ ] Database voor tokens + verwerkingslog
- [ ] Mapping-logica product → board
- [ ] Deployen naar Vercel

## Setup

### 1. Lokaal draaien
```bash
npm install
cp .env.example .env.local
# vul .env.local aan met je eigen tokens/IDs
npm run dev
```

### 2. Deployen naar Vercel
1. Push deze repo naar GitHub.
2. Ga naar vercel.com -> New Project -> importeer de repo.
3. Vul de environment variables in (zelfde als `.env.example`) in de Vercel projectinstellingen.
4. Deploy. Je krijgt een URL zoals `https://jouwapp.vercel.app`.

### 3. Redirect URI
Zodra je Vercel-URL bekend is, is je Teamleader Redirect URI:
```
https://jouwapp.vercel.app/api/teamleader/callback
```
Dit vul je in bij het aanmaken van de integratie op marketplace.teamleader.eu.

### 4. Board-structuur opvragen
Gebruik `getBoardStructure()` uit `src/lib/monday.ts` om de group-IDs en kolom-IDs
van je Monday boards op te vragen (nodig voor de mapping-config).
