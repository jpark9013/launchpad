---
name: realtime
description: Multiplayer, chat, presence, live updates and streaming: live rooms, authority, reconnecting and limits. Read when two screens have to agree.
---

# Live and multiplayer

- For a list that others change too, asking every few seconds with `swr` is enough. For one-way updates, use server-sent events. For games, typing, cursors and buzzers, use `common/rooms` from the common library. Vercel functions share no memory, so don't build a room on them, and don't add another service or WebRTC.
- `common/rooms` needs two routes. `app/api/rooms/route.ts` holds only `export const { GET, POST } = localRooms;`. The app's own route, say `POST /api/room`, decides whether this person may enter this room, then returns `Response.json(pass({ room, person, name }))`. If `canMeet` is false it says live rooms aren't set up yet.
- `person` is the account's id, or in an app without accounts a random value the device keeps. Never take it from what others can see. Make codes with `roomCode()`, take them in lower case too, and put the code in a link to share.
- In the page: `const { room, standing, people, me, host, kept } = useRoom(code, getPass)`. Show every `standing`: joining, lost (it comes back by itself), full, elsewhere, refused with `reason`, failed with a way to try again.
- One player's game is the host and runs the rules (`room.hosting`). The others `say()` what they want to do, `room.say(x, "host")`, never the result, and check what they get. Positions go out 15 to 20 times a second in one small message for everything that moved. Draw others about 100 ms late, between two updates, and your own player at once.
- The host can leave at any moment. `keep()` what the next one needs to go on: the map's seed, scores, the round, whose turn it is. When `host` becomes you, go on from `kept`. Keep on a change or once a second, not every frame.
- Rounds and countdowns start at an agreed `room.time()`, not when a message arrives.
- It's fair among friends, not among strangers: a host could cheat. Where that matters, such as turns, money or a ranking, the server and the database decide.
- Try it with `look` in one window, and test the rules with two players in plain code: a late joiner, the host leaving in the middle, the same person twice.
- Leave the room on unmount, and stop what moves while the tab is hidden, except on the host.
