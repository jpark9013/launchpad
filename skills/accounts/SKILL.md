---
name: accounts
description: Sign-in, sessions, permissions, invites and private data: what Launchpad already does and what to check. Read before touching accounts, roles or anything only some people may see.
---

# Accounts and private data

## What's there already
- Apps made here use `better-auth`: `lib/auth.ts`, `components/auth-form.tsx`, `/sign-in`, `/sign-up`, and `/reset` for a forgotten password. Restyle the forms and don't rebuild them.
- Launchpad sets these at Ship, so don't add screens, files or keys for them: `ACCESS_MODE` (`open` or `invite`, from the app's Options page), `INVITE_CODE`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `DATABASE_URL`, `SIGN_IN_URL`, `SIGN_IN_ID`, `SIGN_IN_SECRET` and `SIGN_IN_WITH` for "Continue with Google" and "Continue with Discord", and `MAIL_URL`, `MAIL_ID` and `MAIL_SECRET` for email.
- The code has to work for both values of `ACCESS_MODE`: with `open` nobody is asked for an invite code, on either way of signing up.

## Email
- `sendMail()` in `lib/mail.ts` sends three kinds: a password reset, an invitation and a reminder. The words are fixed, and the button can only lead to a page of this app. Newsletters and messages people write to each other don't go by email.
- Show anything that needs it only where `canMail` is true. Launchpad sets it up in its Marketplace, once for all apps.
- Reminders only go to people who turned them on, and the page they lead to has the switch to turn them off.
- `limit()` before every email, by person and by day. All of the owner's apps share about 500 a day.

## Every private page, action and route
- Ask the server who it is (`requireUser()`), then filter by that id in the query itself. An id sent by the browser proves nothing.
- Check the role where the data is read or changed, not only where the button is shown.
- Validate input with `zod`, use the ORM's parameters, never build SQL from strings.
- `limit(...)` from `lib/guard.ts` before every write and every attempt to sign in.

## Never
- Your own password hashing, tokens or encryption.
- A secret in `NEXT_PUBLIC_`, a log, a URL or an error message.
- One person's data in a shared cache.

## Check
Signed out, as another person, and with another person's id in the address. All three must fail in the same words.
