---
name: service
description: Bots, scrapers, monitors, schedules and queue workers that run for months: retries, restarts, storage and memory. Read for any program without screens.
---

# Always-on programs

- Every request has a time limit. Retry only what can work next time, with a growing, random wait, and do what `Retry-After` says.
- Write down what's done in the same transaction as doing it, so that a restart half-way neither repeats nor skips.
- Use the maintained client for the service (`discord.js`, `grammy`, `@octokit/rest`, `cheerio`, `playwright`) instead of calling its API by hand.
- An official API or feed before scraping. Honour robots.txt, say honestly who's asking, and leave time between requests.
- Memory stays flat for weeks: a limit on every map, queue and cache, and nothing that grows with uptime.
- On `SIGTERM` stop taking work, finish or put back what's in hand, close the database, exit.
- Never invent data when a source fails. Keep the last real value, say how old it is, and log why.
- Test the deciding part (parsing, choosing, spotting duplicates) without a network.
