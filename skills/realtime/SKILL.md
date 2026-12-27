---
name: realtime
description: Multiplayer, chat, presence, live updates and streaming: transport choice, authority, reconnecting and limits. Read when two screens have to agree.
---

# Live and multiplayer

- Vercel functions can hold a WebSocket but not shared memory between them. State that players share lives in the database, a hosted service, or an always-on program.
- Simplest thing that fits: polling every few seconds with `swr` for lists, server-sent events for one-way updates, WebSockets for games and typing. `partysocket` reconnects by itself; `yjs` merges edits to one document.
- The server decides. Clients send what they want to do, never the result, and every message is validated with `zod`.
- Games: the server runs a fixed tick and sends changes. The client predicts its own player and draws others about 100 ms late, between two updates.
- Reconnect with a growing, random wait. After reconnecting, ask for everything again instead of guessing what was missed.
- A limit on message size, messages per second, queue length and room size. Drop slow clients.
- Presence expires by itself, since a closed laptop never says goodbye.
- Close sockets, streams and timers on unmount, and slow down in a hidden tab.
