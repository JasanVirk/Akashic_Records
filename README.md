# Akashic Records

Multi-user manhwa discovery, library and progress tracking, with a Story Finder (Phase 2). Master plan: [plan.md](plan.md). Tagline: "Every story has a place."

## Layout

- `apps/web` React + Vite
- `apps/api` Express + Prisma
- `packages/shared` shared types and logic
- `docs/` architecture, database, data sources, backups

## Setup

```powershell
npm install
copy .env.example .env   # then fill in values
npm test
npm run dev:api
npm run dev:web
```

Requires Node 22+ and Docker. Start the database with `docker compose up -d` (pgvector/Postgres 16), then `npm run prisma:deploy -w @akashic/api`. Set `DATABASE_URL` in `.env` to the credentials in `docker-compose.yml` (local dev values only).

## Status

Phase 0 docs, Phase 1A foundation and Phase 1B auth/profile done. Auth, catalogue and library follow the order in plan.md. Not a chapter reader; no chapter content is hosted.
