
## Data and accounts

- Tables live in `db/schema.ts`. After changing it run `npm run db:generate` and keep the generated SQL in `drizzle/`. Migrations run during the Vercel build. Without `DATABASE_URL` the app uses an embedded Postgres in `.data/`.
- Sign-in, sign-up, sessions and invite codes are done (`lib/auth.ts`, `components/auth-form.tsx`, `/sign-in`, `/sign-up`). Restyle the forms to match the app; don't rebuild or weaken them.
- "Continue with Google" is done too. It goes through one endpoint that Launchpad runs for all of the person's apps (the `SIGN_IN_` variables), and the button shows once they've set up Google sign-in in Launchpad's Settings and pressed Ship. Never add a Google client of the app's own.
- Call `requireUser()` in every private page, server action and route handler, and filter every query by that user's id. A record id from the client is never proof of ownership.
- Call `limit("action-name", { max, seconds, who: user.id })` from `lib/guard.ts` before every write. Public forms also need `<Honeypot />` with `looksAutomated(form)`.
- Pages that read the session or the database are dynamic: never cache one user's data for another.
