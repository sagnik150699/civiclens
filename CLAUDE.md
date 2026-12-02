# CLAUDE.md

CivicLens: white-label civic issue reporting software. A public report form (category, description, address, map pin, optional photo) and a staff dashboard behind one staff sign-in. Next.js App Router API on Vite (vinext), one Cloudflare Worker with D1 (reports) and R2 (photos). No AI.

The repo is **public** and the code is **proprietary** (`LICENSE`): never commit a secret or an email address, and keep the README, commit messages and this file free of secret names, limits and other detail about the defences.

The site stands alone: apart from the owner's own name site it names and links to no other site or brand of his. Its parent domain appears only inside its own address.

## Commands

- `npm run dev` (port 9002), `npm run build`, `npm run deploy`
- `npm run typecheck`, `npm test` (Vitest), `npm run test:e2e` (Playwright; made-up staff account, empty local database)
- On Windows, run Vitest and Playwright from `C:\...` (upper-case drive letter).

## Rules

- The public form goes through `submitIssue` in `src/lib/issue-actions.ts`. Staff actions go through `asStaff(...)` in `src/lib/actions.ts`. Never throw to the client and never return raw error text.
- A server action is a public address: every staff action checks the session itself, never only the page.
- Database access goes through `src/lib/store.ts`, photo access through `src/lib/photos.ts`. A missing or failing database refuses the request; a check is never skipped because it could not be counted.
- A photo's type comes from its own bytes (`acceptablePhotoType`), never from the name or type sent with it. Photos leave storage only through `/admin/photos/[id]`.
- The visitor's address is `CF-Connecting-IP` only. Per-visitor limits are counted on `context.scope` (`src/lib/address.ts`: the /64 of an IPv6 address) and stored as a hash, never as the address.
- Text a visitor typed is rendered as React text only: never as HTML, never in a Leaflet HTML popup.
- Input schemas use `zod` (`src/lib/schemas.ts`); every action validates on the server.
- JSON-LD goes through `jsonLd()` in `src/lib/json-ld.ts`.
- Ask `isProduction()` in `src/lib/cf-env.ts` when a rule differs between the live site and a local run. Deploy with `npm run deploy` only.
- Page URLs are fixed: add routes, never move or rename one.
- The pages' text, their Markdown versions and agent search share one source: `src/lib/discovery.ts`.
- Keep pages compact: the tool first, little empty space. No visitor cookies, no analytics.

## Where things are

Request path: component -> `src/lib/issue-actions.ts` or `src/lib/actions.ts` -> `src/lib/store.ts`, `src/lib/photos.ts`.

- Guards: `src/lib/human-check.ts`, `turnstile-client.ts`, `rate-limit.ts`, `address.ts`, `auth.ts`
- Staff pages: `src/app/admin/`, `src/app/login/`, `src/proxy.ts`
- Agent search and Markdown versions of pages: `src/lib/agent-search.ts`, `src/proxy.ts`, `src/app/agent-search/`
- Config: `cloudflare.config.ts`, `vite.config.ts`, `next.config.ts` (headers, CSP)
- Tests: `src/**/__tests__/`, `src/test/` (stand-in database and photo storage), `e2e/`
