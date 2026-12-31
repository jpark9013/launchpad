
### Shared with other people

Everything in `data/kinds.ts` is also sent to everyone in the group within a few seconds, and what was done offline follows later. That's finished and tested by `npm run check`; build on it and leave these as they are: `data/sync.ts`, `data/store.ts`, `lib/groups.ts`, `lib/changes.ts`, `lib/api.ts`, `lib/auth.ts`, `lib/alerts.ts`, `app/api/groups`, `app/api/join`, `app/api/remind`, `app/api/calendar`, and the tables in `db/schema.ts`.

- A group is whatever people share here: a household, a trip, an event. `lib/app.ts` says what it's called, and one app holds several. Anyone with its link joins by giving a name; an account comes later if they want one. A new account begins with a group of its own. Where the app can send email, someone with an account can also have the link emailed.
- `usePeople()` gives `me` (an id), `people` in the group and `nameOf(id)`. A field that names a person holds their id.
- Use the people: show who did, owns, pays for or is coming to something, with their Avatar, and make "mine" easy to find.
- `features/people.tsx` is the button at the top right: inviting, who's here, what happened, settings. `useActivity(id)` gives the earlier versions of one thing, with `was` holding the fields as they were; `change()` brings them back.
- Every kind reaches everyone in the group. For something that must stay private to one person, say so on the screen where it's shared, or leave it out.
- The server checks every change against the same shapes. A rule about who may do what goes into `lib/changes.ts`, in `apply`, because a rule only in the browser protects nothing.
- **Notifications, reminders and calendars are finished.** `features/alerts.tsx` in the settings has the switches. Others' changes are told in the sentences from `told`. When something in this app has a date or comes round again, fill in `due` in `data/kinds.ts`, and everyone can hear each morning what's due that day. Fill in `dates`, and they can follow it in Apple, Google or Outlook Calendar. Do both wherever they make sense; until then their settings don't show.
- Pictures go into the app's private store through `common/files`. For other files, copy how `app/api/groups/[id]/photos` does it: who may see it is checked first, and there's a limit for each and for all.
- For a route of your own use `route()` from `lib/api.ts` and `placeIn()` from `lib/groups.ts` first.
