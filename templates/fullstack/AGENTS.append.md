
## Data and accounts

- Tables live in `db/schema.ts`. After changing it run `npm run db:generate` and keep the generated SQL in `drizzle/`. Migrations run during the Vercel build. Without `DATABASE_URL` the app uses an embedded Postgres in `.data/`.
- Sign-in, sign-up, sessions and invite codes are done (`lib/auth.ts`, `components/auth-form.tsx`, `/sign-in`, `/sign-up`). Restyle the forms to match the app; don't rebuild or weaken them.
- "Continue with Google", "Continue with Discord" and "Forgot your password?" are done too. They go through one endpoint that Launchpad runs for all of the person's apps (the `SIGN_IN_` and `MAIL_` variables), and each shows once it's set up in Launchpad's Marketplace and the app is shipped again. Never add a client or a mail service of the app's own.
- `sendMail()` in `lib/mail.ts` also sends an invitation or a reminder. Only offer it where `canMail` is true, and call `limit()` first.
- Call `requireUser()` in every private page, server action and route handler, and filter every query by that user's id. A record id from the client is never proof of ownership.
- Call `limit("action-name", { max, seconds, who: user.id })` from `lib/guard.ts` before every write. Public forms also need `<Honeypot />` with `looksAutomated(form)`.
- Pages that read the session or the database are dynamic: never cache one user's data for another.
- Adapt the working task list in components/workspace.tsx and app/api/workspace/route.ts to the requested domain. Reuse its ownership filters, pagination, validation, errors and preferences. Remove the sample task UI if it doesn't belong. Each record belongs to the authenticated account.
- Launchpad tests the workspace v1 contract with two accounts. If the request calls for a different API, provide equivalent tests for the new contract, then replace the v1 marker on the route. Cover signed-out access, spoofed owners, cross-account reads and writes, and persistence.
- When present, /assistant uses the current user's saved model and their own connection. Keep credentials in the managed helpers and keep private records out of the model input unless the user explicitly chooses to share them.
