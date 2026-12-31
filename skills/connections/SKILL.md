---
name: connections
description: Photos and files, phone notifications, reminders, email, calendars, maps, weather and Discord messages. Read before adding any of them.
---

# What apps can connect to

Each is a piece in the common library, and Launchpad makes the keys. Don't add another service, an account or a key for these. Read the piece's `piece.json` first. The shared everyday starter already has files, push and calendars built in: fill in `due` and `dates` in `data/kinds.ts` there instead of starting over.

- **Photos and files**: `common/files`, server only. Shrink pictures in the browser first (1600 px, WebP or JPEG), check size, type and who's asking in the route, and serve them through a route that checks again. While `canStore` is false, keep small pictures in the database. Remove the file with the thing it belongs to.
- **Notifications**: `common/push`. Ask only when someone presses a switch, never on arrival. The service worker needs `push` and `notificationclick` handlers, and an iPhone needs the app on the home screen (`state` is "install"). Save each device with its person, and delete the ones `push()` gives back. One message for a burst of changes, and none to whoever is looking.
- **Reminders**: a route that checks `Authorization: Bearer ${CRON_SECRET}`, and `"schedules"` in `vercel.json`, once an hour (`"0 * * * *"`, `requestMethod` GET). A run can come late or twice, so write down what was sent before sending it. Times are in the person's own time zone, which the browser knows.
- **Email**: `sendMail` in `lib/mail.ts`, in apps with accounts. It sends a password reset, an invitation or a reminder someone asked for, and nothing else.
- **Calendars**: `common/calendar-feed`. A feed's address is its key, so make it unguessable, one for each person, and end it when they leave.
- **Maps**: `common/map`. Give it a height. Keep the credit in its corner. Offer the same places as a list too.
- **Weather and finding towns**: `common/weather`, from the browser. Show `CREDIT` as a link beside it. Not for apps with ads or subscriptions. Ask for someone's location only when they press for it, and let them type a town instead.
- **Discord messages**: `common/discord`, server only. Someone pastes the channel's webhook address. Check it with `isDiscordHook`, keep it on the server, show only that it's set, and forget it when a post comes back "gone". Never let the page choose the address to send to.
- Everything else goes on working when one of these is down or was never set up.
- In a project where TypeScript complains about `.ts` in a piece's imports, turn on `allowImportingTsExtensions`.
