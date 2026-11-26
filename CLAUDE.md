# weok

A personal routine web app (PWA) for a couple, designed to also host a few other couples ("homes").

Sections: Meals (weekly meal plan, food collection, optional recipes), Shopping (staples + one-off items), Exercise (personal sports, weekly targets, comparisons), Events (+ a calendar page and a "weeks of my life" view). The home screen shows four circles on a horizon line that grow, press the line, sink (red) or jump depending on each section's state.

## Principles

- As few vendors as possible. Everything runs on ONE server we write ourselves.
- No hosted backends (no Supabase/Firebase), no email service, no third-party auth.
- Ask before adding any dependency that is not listed in the stack below.

## Stack

- `server/`: Node.js + TypeScript, Fastify, better-sqlite3, numbered SQL migrations applied on startup, zod validation, WebSocket for real-time sync, node-cron for scheduled jobs
- `web/`: React + Vite + TypeScript, installable PWA (manifest + service worker), mobile-first for iPhone
- `shared/`: shared types and the pure function `homeState()` that computes the four home-screen circles
- Auth (later milestone): passkeys only (WebAuthn), invite links, single-use new_home invites created by the admin
- Later: Caddy in front (HTTPS), one VPS in Europe, domain weok.app

## Design tokens

- Background cream `#EEEBE4`, ink `#1A1A1A`, single accent red `#D7261E` (only for "needs attention").
- Typeface: system UI (SF on iPhone). No web fonts are loaded.
- Wordmark: an SVG file with outlined paths (Outfit 800), provided by the owner later. Until then `web/src/Wordmark.tsx` renders a placeholder text wordmark.
- Minimal, almost no text, perfect circles only.

## Milestones

1. Skeleton (done)
2. Accounts (passkeys, homes, invites)
3. Home screen + homeState
4. Shopping
5. Meals
6. Exercise
7. Events + iCloud ICS polling + our own ICS feed
8. Web push + Sunday reset + reminders
9. Deploy

Work on one milestone at a time, only when asked. Commit to git at the end of every milestone.

## Commands

- `npm run dev` — server on http://127.0.0.1:3000 (reloads on change) + Vite on http://localhost:5173 (proxies `/health` and `/api` to the server)
- `npm run typecheck` — type-check all three workspaces
- `npm run build` — production build of `web/` into `web/dist`
- `npm run icons` — regenerate the PNG app icons in `web/public`

## Conventions

- npm workspaces monorepo; all dependencies are installed from the root (`npm install <pkg> -w server`).
- No build step for TypeScript on the server or in `shared/`: Node runs the `.ts` files directly (type stripping). Never use TypeScript features that need transformation — `enum`, `namespace`, constructor parameter properties (`erasableSyntaxOnly` enforces this). Write relative imports with the `.ts` extension and use `import type` for types.
- Migrations live in `server/migrations/NNN_name.sql`. Never edit one that has been applied; add a new numbered file. They run on server startup, each in a transaction, tracked in `schema_migrations`.
- The SQLite file is `server/data/weok.db` (override with `WEOK_DB`); `PORT` and `HOST` override the listen address.
- The PWA manifest, service worker (`web/public/sw.js`) and icons are hand-written — no PWA plugin. The service worker is registered in production builds only.
