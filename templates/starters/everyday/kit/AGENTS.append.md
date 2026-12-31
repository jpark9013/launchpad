
## This app

It began as a finished small app: one list in sections, that keeps everything, undoes anything and works without a connection. Turn it into the app that was asked for. Read `data/kinds.ts`, `features/home.tsx` and `ui/shell.tsx` first.

- **`data/kinds.ts` is what the app keeps.** Every kind of thing is a zod shape there, with a sentence for the activity list. Add a kind and it can be added, changed, undone and kept offline. Never add a store, `localStorage` or a fetch of your own beside it.
- **`data/store.ts` is how screens use it.** `useAll("item")` gives every item, always up to date, with its fields and `id`, `by`, `at`, `edited`. `add`, `change`, `remove` and `together` (several changes, one undo) act at once. Give them a sentence and it's shown with Undo beside it. Never wait for anything, and never ask "are you sure" about what can be undone.
  - `place` with `between()` and `inOrder()` is for order made by hand. `null` clears a field.
  - Keep movements, votes, payments and messages as things of their own and count them. A total in one field goes wrong when two people change it.
  - Something about one person, such as what they've read, gets a kind of its own with their id in it. What only this device needs to know goes through `remember` and `recall` in `data/local.ts`.
- `data/photos.ts` with `Photo`, `PhotoField` and `PhotoView` from `ui/bits.tsx` handles pictures: made smaller, shown at once, kept offline. The field holds an id.
- **`ui/` is the kit. Use it before making anything of your own:**
  - `shell.tsx` title, tabs (under the thumb on a phone, down the side on a computer), a bar for the thing done most, `wide` for boards, maps and tables. `useTab` keeps the open screen in the address.
  - `controls.tsx` Button, IconButton, Field, Input, TextArea, Select, Choose, Chip, Switch, Tick, Stepper, Search. `sheet.tsx` Sheet for details and forms, Menu for what's seldom used, `ask()` for the few things undo can't bring back. `bits.tsx` Empty, Avatar, Avatars, `when()`. `toast.tsx` `say()`.
  - `sort.tsx` dragging within a list and between lists, by finger, mouse and keyboard: sections, board columns, days of a week. `month.tsx` a month, and days kept as "2026-03-09". `surface.tsx` a surface to drag and pinch, for boards, plans and trees.
- **`themes/` has seven looks**, told apart in its README. `app/globals.css` imports one, chosen for this kind of app. Take another if it suits better, then change its colours to fit the subject, light and dark both, and keep text readable (4.5 to 1). Colours, corners and lines come from the theme's names (`bg-surface`, `text-soft`, `border-line`, `rounded-(--radius)`, `box`), never from fixed values. Delete the themes that aren't used.
- `lib/app.ts` has the app's name, its icon's colour and what people share in it. `app/mark.tsx` is the icon: draw something from this subject.

How it gets good:

- The list is only the sample. Give this app the screens its subject needs, with the first one showing what matters today rather than a bare list. If it could be mistaken for a to-do list, it isn't done.
- What people do most takes one press or one line, near the thumb. Fill in what can be guessed: the last choice, today, the person using it.
- Try it with nothing in it, with three things, with sixty, and with one very long name.
- Delete the sample's kinds and features once they're not used.
