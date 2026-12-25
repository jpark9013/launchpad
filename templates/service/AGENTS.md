# __APP_NAME__

A program that runs all the time: Node (it runs the TypeScript files as they are) in one small machine on Fly.io, deployed by Launchpad.

- `src/main.ts` is where it starts. `src/service.ts` is the plumbing, and you rarely need to change it:
  - `every(name, "5m", async (signal) => …)` repeats a job. Runs never overlap, and a failure is logged and retried at the next turn. Return a short string to show it on the status page.
  - `keep(name, async (signal, up) => …)` holds something open, such as a socket or a game stream. Call `up()` once it's connected. When it ends or throws it is started again, waiting longer each time.
  - `store.get(key, fallback)`, `store.set(key, value)`, and `store.db` for your own SQLite tables. This is the only storage that survives a restart.
  - `need("API_KEY")` returns a setting, or `undefined` and says on the status page that it's missing. Start without it: skip the part that needs it.
  - `route("/path", handler)` adds a web page or endpoint. `start()` goes last.
- `npm run check` is the ship gate: types, tests, a real start with `/health` answering, and a clean stop. During it `LAUNCHPAD_CHECK=1` and there are no keys, so nothing may post, trade or message anyone then.
- Write tests in `test/*.test.ts` with `node:test` for the logic that matters (parsing, choosing a move, spotting duplicates). Keep that logic in functions that need no network.
- Its web address is public. Never show a key, a private message or personal data there. Anything that changes something must check a secret from `need()`.
- TypeScript here can't use enums, namespaces or parameter properties, and imports name the file: `./parse.ts`.
- Exactly one copy runs, and it is replaced on every deploy. Remember in `store` what was already handled, so nothing is done twice after a restart.
- Scrapers: honour robots.txt and the site's terms, send an honest `user-agent`, wait between requests, and prefer an official API or feed.
- Need a program such as Stockfish or a browser? Install it in the `Dockerfile`, and have the code explain itself when it isn't there, since the check runs outside that image.
- 256 MB costs about $2 a month. Raise `memory` in `fly.toml` only when the work needs it (a browser needs 1gb), and say so. Launchpad refuses more than 2 GB or a dedicated processor.
- No AI on the owner's account: anyone who can reach the program could spend their money, so Launchpad refuses to deploy code that reads an AI key. If the request needs AI, build the rest and say so at the end.
