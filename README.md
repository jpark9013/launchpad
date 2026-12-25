# Launchpad

A local control room for your repos. Describe an app in a couple of sentences; it gets built, checked, pushed to a private GitHub repo and deployed to a public address, with a QR code to open it on your phone. It also tracks and edits repos you already have.

Runs on macOS only, because isolation relies on Seatbelt and the Keychain.

## Start

```sh
npm install
npm start
```

A browser tab opens, already signed in. Then in **Settings** connect:

| What | Needed for | How |
|---|---|---|
| Claude, OpenAI, Gemini key, or your ChatGPT plan | Building anything (one is enough) | Paste a key, or press Sign in with ChatGPT |
| GitHub | Private repos | `gh auth login`, once |
| Vercel token | Going online | Paste a token |
| Neon key | Apps with accounts or saved data | Paste a key |

New repos are created in the folder that contains `launchpad/`. Set `LAUNCHPAD_PARENT` to change that.

## What happens on "Build and launch"

1. **Plan.** A small model names the app and decides whether it needs a backend and who may sign up.
2. **Set up.** Copies `templates/base` (Next.js), plus `templates/fullstack` (accounts, Postgres, rate limits) when there's a backend.
3. **Build.** The chosen model writes the app.
4. **Check.** Production build, types, a real boot, and for apps with accounts a refused and an accepted sign-up. Failures go back to the model twice, then to a stronger one. Nothing ships until this passes.
5. **Ship.** Secret scan, private GitHub repo, its own Neon database, Vercel. A failed Vercel build goes back to be fixed.
6. **Live.** Opens the public address the way a stranger's phone would before calling it done.

Imported repos behave differently: changes wait in the folder for you to review unless you turn on "Ship changes automatically".

## How the model is chosen

`server/router.ts` minimises the expected total cost of finishing the task:

```
score = (API dollars + minutes x value of a minute) / p  +  value of a follow-up x (1 - p) / p
```

`p` is the chance a model at a given effort finishes in one run, from its ability against the task's difficulty. Balanced, Best result, Lowest cost and Fastest change only what a minute and a follow-up prompt are worth. Results on your repos (checks passed, undo, thumbs, "it's still broken") update `p`.

Ability scores in `server/models.ts` start from published index results where they exist and my interpolation where they don't. Prices were read from the providers' pages on 25 December 2026. Update that file when either changes.

## Security

- **Secrets** are AES-256-GCM encrypted in `~/.launchpad`, with the key in the Keychain. Each is bound to one repo, so it can't be decrypted under another. The page can set secrets but never read them back, except the invite link.
- **Model commands and builds** run in a sandbox: writes only inside the repo; no reading your home folder, other tracked repos, `.env` files or the Keychain; no changing `.git`; no Docker or ssh-agent. They do have internet access (Codex's don't, and they can see the names, not the contents, of files in the folders above the repo).
- **Before any push or upload**, changed files and unpushed commits are searched for every stored secret and for common key formats.
- **The local server** listens on 127.0.0.1 and needs a cookie, the exact host and origin, and a custom header.
- **Generated apps** share the same sign-in code but not data: each has its own users, database and keys. They come with security headers, rate-limited sign-in and sign-up, a honeypot, and invite-only sign-up by default.

Limits: there's no email service, so generated apps can't verify addresses or reset passwords. Sandboxed commands can reach other servers on your Mac and local network.

## Development

```sh
npm test            # about 40 s; every outside service is faked
npm run typecheck
```

`LAUNCHPAD_DATA`, `LAUNCHPAD_PORT` and `LAUNCHPAD_NO_OPEN=1` let a second copy run beside the first.
