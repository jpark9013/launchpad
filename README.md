# Launchpad

A local control room for your repos. Describe an app in a couple of sentences; it gets built, checked, pushed to a private GitHub repo and deployed to a public address, with a QR code to open it on your phone. It also makes things that run on your own computer, such as browser extensions, MATLAB scripts, plugins for other programs and games in Unreal, Unity or Godot, and it tracks and edits repos you already have.

The desktop app runs on Apple silicon Macs with macOS 13.5 or newer.

## Install

Download the disk image from [Releases](https://github.com/jpark9013/launchpad/releases/latest) and drag Launchpad into Applications. It needs [Git](https://git-scm.com) 2.40 or newer. Node and npm come with it. The build uses an ad hoc signature, so macOS may ask you to choose **Open Anyway** in System Settings under Privacy & Security on first launch.

Connect GitHub in Settings for updates. Launchpad checks the download against GitHub’s checksum, verifies the app signature and version, and replaces the whole app when you quit. **Restart to update** waits for active work to finish. If you quit during a run, Launchpad offers to keep working. Interrupted runs resume from the current files on the next launch. Turn automatic downloads off under **Updates** in Settings.

The previous Electron version can install the Tauri version directly. Projects, settings and keys stay in the same database and Mac Keychain. The new window uses WebKit, so browser preferences such as the theme may need to be selected again. Enable notifications under **Appearance**. Older Windows and Linux installers remain available in the release history.

You can also run the server from source on a Mac with Node 24 or newer. Run `npm install` followed by `npm start`. On a clean `main` branch, **Update** brings in the newest commits, rebuilds and restarts. The desktop app can share a server started in a terminal. If the versions differ, you can choose which to use.

## Resource use

Run `node scripts/startup.mjs` on an idle machine to compare revisions. It starts five separate Node processes on ephemeral loopback ports with empty data directories. It records server import time, CPU time through the first 350 ms after import and a garbage collection, and resident and heap memory at that point. The desktop window, external tools and app builds are outside the measurement.

| Apple silicon development measurement | Before | After |
| --- | ---: | ---: |
| Median server import | 341 ms | 161 ms |
| Median CPU time | 567 ms | 303 ms |
| Median resident memory | 166 MiB | 119 MiB |
| Median JS heap | 38 MiB | 17 MiB |
| First web bundle, uncompressed | 577 KiB | 446 KiB |
| Unpacked macOS app, before optional downloads | 922 MiB | 486 MiB |

The packaging comparison uses the same app and dependencies with the two sets of packaging rules. It excludes npm caches and downloaded tools. The Codex install adds roughly 370 MiB on a Mac that uses ChatGPT.

The new Tauri window uses the Mac’s WebKit. The first local Apple silicon test package measured 247 MiB unpacked, compared with 475 MiB for Electron 1.10.0. The installer excludes source maps. At startup and when the last job finishes, Launchpad clears temporary sandbox folders and keeps up to 512 MiB of npm caches across projects, preferring recently used ones. Installed app dependencies and project files stay in place.

The server now imports provider SDKs, passkeys and MCP transports when used. Hidden windows pause recurring UI polls. The overview reads a short summary from SQLite and the run page loads details. The web entry defers Markdown and the template picker. Keep these boundaries when adding features. For the next round, profile active builds and the WebKit process separately. A server rewrite would still need the Node toolchain to build generated apps.

## Connect

Open **Settings → AI & GitHub** for model accounts and source control. **Settings → Marketplace** has hosting, databases, sign-in and email for your apps, and two shelves for the models: **Plugins** and **MCPs**. Search covers both, and **Installed** shows what you have.

The Mac desktop app downloads a pinned Codex CLI when you first choose ChatGPT. If you used a version that included Codex and ChatGPT is shown as disconnected, choose it again to install the tool.

| Service | Needed for | How |
|---|---|---|
| ChatGPT plan | Building (any one model is enough) | Sign in |
| Claude plan (Pro or Max) | Building | Sign in |
| Google AI plan | Building with Gemini | Sign in |
| Claude, OpenAI or Gemini API | Building, paid per use | Under **Pay per use instead**: a key, or for Claude a Console sign-in |
| GitHub | Private repos | Sign in |
| Vercel | Going online | Sign in, or a token |
| Neon | Apps with accounts or saved data | Sign in, or a key |
| Fly.io | Programs that keep running, such as a bot or scraper | Sign in, or a token |

**Claude and Google plans** work through those companies' own programs, Claude Code and Antigravity. Launchpad downloads a fixed version of each when you first sign in, and you sign in to that program on its maker's page. Launchpad never sees the sign-in. Each program runs in an empty folder with its own tools for files and commands switched off or refused, and works on your app only through Launchpad's, which are sandboxed and can't open `.env` files. If you already use Claude Code here, that sign-in is found and shared. Which Gemini models you get depends on your Google plan.

**Google sign-in, Discord sign-in and email** come to all your apps with accounts through one small endpoint on your Vercel ([templates/endpoint](templates/endpoint)). None of the three can be set up by program for each app, so you do each once, in Settings → Marketplace, and only the ones you want:

- **Google** and **Discord** need a client you make for the endpoint's address. They put "Continue with Google" and "Continue with Discord" on the sign-in pages.
- **Email** needs a Gmail address and an app password for it. It adds "Forgot your password?", and lets shared apps email an invitation. Gmail allows about 500 a day for all your apps together. An app can only send a password reset, an invitation or a reminder, in fixed words, with a link to itself.

An app gets them the next time you ship it. One made before they came with new apps needs a request on its page first. You can change what they use without shipping anything.

**Live rooms** let friends play or work together at the same moment. Direct connections between two phones often fail, so all your apps share one small server on your Fly.io ([templates/rooms](templates/rooms)), which you set up with one press in Settings → Marketplace. It passes messages on, keeps who's there and a few values for whoever joins later, and stops when nobody is in a room: about $2.20 a month if someone always is. One player's device runs a game's rules, so rooms are fair among friends, not among strangers.

**Nothing to set up** for these: photos and files (a private Vercel Blob store for each app that needs one), phone notifications and reminders, dates in people's own calendar, maps, weather, and messages to a Discord channel. Shared everyday apps have the first few built in. The others are pieces in the common library that models use when you ask for them.

**Google Chrome or Microsoft Edge**, if installed, is what Launchpad tries your live apps out with. Without either, it can still tell when an app goes down, but not when a button in it stops working.

**Appearance**, on its own page in Settings, has light and dark themes, text size and the button color.

## Starting from a template

**New app** has about 150 templates: games, games in an engine, browser extensions, scripts, add-ons for other apps, everyday life, money, learning, work, community, creative tools, data and maps, AI, websites, developer tools and always-on programs. Pick one and answer a few questions. For a game those are 2D or 3D, camera, players (alone, against the computer, or friends on one device or online), world (rounds, levels, an open map, endless, or new every time), look, pace and how progress is kept. Launchpad writes the request in the box, where you can change every word before building.

You can also choose a session when you write your own prompt. **Memory only** starts fresh on reload. **Save on device** keeps data in the browser. **Persistent · sign in** adds an account, a private database workspace and a choice of open or invite-only registration. Select email and password alone or include the shared Google connection. These choices take priority over the template text.

Try the **Personal workspace** template for a working account flow, a paged task list and per-user preferences. Development uses embedded Postgres. Publishing uses Neon. **Include personal AI settings** adds a page where visitors connect their own provider and choose an OpenRouter model. Credentials belong to the browser session. After signing out and back in, reconnect the provider to use it again. The saved model preference survives. Launchpad's desktop AI sign-ins stay on the builder's machine.

Some templates begin from a small finished app instead of an empty page, which is why they come out better and sooner:

- **3D games** ([templates/starters/game-3d](templates/starters/game-3d)): an engine on three.js and Rapier with menus, touch, gamepad, sound and saving, and one of four small games that already play well: on foot, driving, flying, or surfing ramps. Models and sounds come from a kit of about 1,300 CC0 pieces. The first game downloads it (24 MB) to `~/.launchpad/assets`, and each app gets copies of only what it uses. `scripts/assets.mjs` builds the kit and says where every piece is from.
- **Everyday apps** ([templates/starters/everyday](templates/starters/everyday)): a phone-first kit with seven looks, and records that show at once, can be undone and work offline. With accounts, people join a group through a link by giving a name, and changes reach everyone within a few seconds. What an app keeps is one shape in `data/kinds.ts`, so there are no tables or routes to write.

What makes each of these good, and what to try with it, is in [server/checklists.ts](server/checklists.ts). Whoever builds the app and whoever tries it out both get that list.

**Updating games you already have.** When Launchpad's way of making games has improved, Home lists the games it made that don't have it yet. Tick some and press **Update**: each gets an ordinary change that keeps its idea, look, levels and saves, is checked and put online like any other, and uses your AI plan. Two are worked on at a time, nothing starts by itself, and the list goes away when it's empty (`server/refresh.ts`; raise `GAMES` in `server/instructions.ts` when there's something new to bring).

**Frame rate.** Games aim for 100 or more frames a second on a computer and have a setting that shows the frame rate. On a screen faster than 60 Hz, Launchpad's window lets a preview draw that fast too, where macOS allows it.

Computer opponents are ordinary code in the game, never an AI model, so nobody has to sign in to play. The templates are in [web/templates.ts](web/templates.ts).

## Things that aren't websites

Say what you want, or choose it under **What to build**. None of these are hosted: Launchpad builds and checks them, keeps them in a private GitHub repo, and the **Use it** tab on the project's page shows how to install and use the result.

- **Browser extension** for Chrome, Edge and Firefox.
- **Script or automation** in MATLAB, Python, PowerShell, AppleScript or whatever the job calls for.
- **Extension for another app**, such as Cider, VS Code, Obsidian, Figma, Blender or Excel.
- **Game in a game engine**: Godot, Unity or Unreal. Games for the browser are still made with Phaser and three.js.

Each starts from `templates/project`, which holds a guide for its kind (`guides/`) and the check. That check reads the manifest of an extension, the syntax of JavaScript, Python and shell files, and runs the project's own build and tests. It opens a Godot project if Godot is installed. It can't run MATLAB, Unity, Unreal or the program an add-on is for, and says so, so try those yourself. To let a model work in one of them while it's open, install its server from the Marketplace.

## Your list of apps

- **Ready to ship.** A yellow number beside an app counts its changes that aren't online yet: commits since it was last shipped, plus one for uncommitted files. The total is on the Dock icon, and Launchpad notifies you when an app becomes ready while you're elsewhere. An app that was never online has no number.
- **Folders.** Press the folder button next to **Apps**, then press **+** on the folder and tick its apps. You can also drag apps onto it, or choose the folder in the app's **Options**. A closed folder shows its apps' total. Click the folder picture next to a name to change it or go back to Automatic. Removing a folder keeps its apps.
- **Icons.** An app shows its own icon if it has one, otherwise one that suits its name. Choose another in **Options**.

## What happens on "Build and launch"

Review the suggested services and plugins. Green means set up, red means setup is missing, and unknown means the status could not be loaded. The review uses your prompt, explicit choices and stored connection state. The planner may discover additional requirements. Open any row to configure it and return to your draft. A model is required to start. Publishing can wait, and tools are optional.

1. **Plan.** A small model names the app and decides whether it needs a backend and who may sign up.
2. **Set up.** Copies `templates/base` (Next.js), plus `templates/fullstack` (accounts, Postgres, rate limits) when there's a backend. 3D games and everyday apps get a starter from `templates/starters` on top (`sampleFor` and `kitFor` in `server/creation.ts` decide). A program that runs by itself, such as a chess bot or a scraper, gets `templates/service` instead, and what isn't hosted at all gets `templates/project` and skips steps 5 and 7.
3. **Build.** The chosen model writes the app, and can open it in a browser as it goes: every model gets a `look` tool that taps, types and plays at phone and desktop size and sees the picture (`server/look.ts`). For a game it also measures frames a second, without the 60 a hidden browser is normally held to, and the work per frame.
4. **Check.** Production build, types, a real boot, and for apps with accounts a refused and an accepted sign-up. The workspace starter also tests two accounts for data isolation, and shared everyday apps test groups with an owner, a guest and an outsider. New games asking for challenging levels run seeded simulations against the actual rules using the shared difficulty checker. Failures go back to the model twice, then to a stronger one. Nothing ships until this passes.
5. **Try it.** For new apps and larger changes. A browser goes through the finished app on a phone and a desktop, and finds pages that scroll sideways and buttons something else covers. Then a model that didn't build it uses it, scores it and says what's broken and what could be better. What's broken goes back to the builder, twice at most. If something still is, the app isn't put online unless you press **Ship anyway**.
6. **Ship.** Secret scan, private GitHub repo, its own Neon database, Vercel. Always-on programs go to one small machine on Fly.io, about $2 a month. A failed deploy goes back to be fixed (see below).
7. **Live.** Opens the public address the way a stranger's phone would before calling it done, then goes through it in a hidden browser to find what doesn't work.

Imported repos behave differently: changes wait in the folder for you to review unless you turn on "Ship changes automatically".

**Several chats in one app.** The **+** beside the chat's name starts another, in every app and in Edit Launchpad. Each keeps its own conversation; the app still does one request at a time.

**Chats side by side** shows up to four apps' conversations next to each other, each working on its own. Add an app from its page or from the menu there.

**New app** at the top left starts one. **Import a repo** at the bottom left adds code you already have.

An app's page has the conversation on the left: each request, what came of it, and **Go back to here** to return the whole folder to that point. On the right is the live app, at phone or full width, with tabs for its deployment history, reviewer, secrets, services and options. Drag the line between them to resize, or double-click it to reset. Across the top is where the latest work stands: Plan, Build, Check, Try it, GitHub, then each service it goes to. Runs that only put the app online are listed there and under **Deploy**, not in the conversation.

A message you haven't sent is kept for each app, on this computer, until you send or clear it. Unsent attachments are kept for a day.

A request that was stopped or failed has a **Continue** button. The model gets the request again, what was added to it, the files it had changed and where it had got to. Undo then covers both halves.

## Editing Launchpad itself
**Edit Launchpad** appears in the menu when you're signed in to GitHub with an account that may change this repo. Ask for changes there like in any app. They're made in a separate copy of the source (`~/.launchpad-source`), checked, and sent as a pull request; further requests join it while it's open. Launchpad then merges it with the newest `main` in a clean copy, runs every test, builds the app and tries it by itself, all on your Mac, which takes a few minutes and no AI. The request is only done once that has passed. If something fails, a model gets the telling part of the log and fixes it, the cheapest likely to manage first and a stronger one after that, and then it's tested again. After two tries it stops and shows what's left. A full disk or a lost connection never goes to a model, and **Debug automatically** in Settings turns the fixing off. **Release it** appears once that has passed, nothing is running and everything you asked for is in the change. A request that failed or was stopped is listed with **Continue** and **Leave it out**, and there's no release until you choose. The button stays for as long as `main` stays the same, and only updates GitHub: it merges the pull request and publishes the version that was built. Launchpad then offers to update itself. Both keep going when Launchpad is closed or restarted. What you add during the tests stops them and is tested with the rest; one asked for during a release waits and gets a pull request of its own. If `main` and the change touch the same lines, both versions are left in the separate copy and a model puts them together. If you stop the tests, **Continue** starts them again without doing the work again. The full tests and the build run outside the sandbox, as soon as the change passes the quick checks, so code a model wrote runs with your own permissions before you've looked at it. A change to `.github` is refused, since that decides what GitHub runs.

## Working by itself

Launchpad watches live apps on this computer while it's running. If you used the old GitHub schedule, Launchpad asks GitHub to stop it when you open this version. The private `launchpad-watch` repo and its issues stay in place. Check **Settings → Local checks** for any problem stopping the schedule.

**Debug automatically** is one switch in Settings, on by default. Launchpad looks for trouble without using a model:

- a deploy that fails, times out or doesn't answer
- a live app that goes down, looked at every few minutes
- something in a live app that doesn't work. After each deploy and every six hours, a hidden browser with none of your data opens the app as a new visitor, presses its links and buttons for up to a minute, and notes server errors, page errors and failure messages. It skips anything named like deleting, paying, sending or publishing, and doesn't fill in forms, so what's behind a sign-in isn't covered.

Only when something is found does it act, cheapest first. A crashed program is restarted. An app that Launchpad would now set up differently is deployed again as it is. Then a low-cost model gets the few lines of the log that matter, and if its fix doesn't hold, a stronger one that hears what the first tried. It stops after two tries, doesn't work on the same fault twice, and doesn't touch your code while the folder has changes that aren't online yet. A missing secret is reported without asking a model at all. With the switch off you still see what was found, with a **Debug** button.

**Going back** is one click. Launchpad remembers the last ten versions that were online and worked. **Go back a version**, under **More** at the top of an app's page, puts the previous one online again. **Deploy** lists every deployment, with **Put back online** next to those the host still has. Nothing is built, so it takes seconds on Vercel and about a minute on Fly.io, and you can go forward the same way. The folder follows, as a new commit, unless it has changes you haven't committed. The database isn't touched: if a newer version changed its tables, an older one may not get along with them.

It also happens by itself while **Debug automatically** is on. If a deploy takes down an app that was working, the last good version goes back online while your new code stays in the folder. If a fix nobody asked for breaks something that worked, both the app and the folder go back, and that fault isn't tried again. Such a fix can spend at most $1.

**Launchpad debugs itself too.** It notes its own crashes and errors without a model and lists them in Settings under Launchpad itself. An installed copy asks a model about one that crashed it or came back: once per fault, at most one a day, for at most $1. The model works in a separate copy of the source, `~/.launchpad-self`, and a fix that passes becomes a pull request. Review it and use the local publisher described below. The release tests also open each of Launchpad's screens in a browser at three widths and fail on errors, sideways scrolling and gaps above what should stick to the top.

**Reviewer**, per app or for all of them in Settings, has a model other than the one that built the app look it over for bugs, security, ease of use and simplicity. After the first look it only reads what changed since, at most every few hours, day or week, and skips small changes. It uses your ChatGPT plan if you're signed in; otherwise a look stops at 50¢, and so does making the changes. It either suggests or makes them, and holds off when your AI limits are low. Pause it on the app's page, or all of them under **Settings → Automation**.

**Settings → Instructions** shows a compact list of rules. Search by title, contents or scope. Expand a row to edit it or use its checkbox to turn it on or off.

**Instructions** are standing rules every model follows. Those for every app are in Settings, and each app has its own on its page, which win where they conflict. They come in separate blocks with a name and a switch, so one can be turned off without deleting it. A block can be for every agent, only for those building or debugging, or, in Settings, only for games. Settings starts with a set you can edit: look up how it's done first, use libraries and game engines, keep it light on processor and memory, smooth and detailed games, and how to debug. When a new version of Launchpad brings another block it's added once, and one you delete stays deleted.

**Skills** are short guides in [skills](skills) that a model opens only when the work calls for one, such as 3D games, accounts or debugging, so they cost almost nothing otherwise. A repo's own `.claude/skills` or `.agents/skills` come first, then yours in `~/.claude/skills`. Models on a Claude or ChatGPT plan can also search the web.

**Plugins** in **Settings → Marketplace** are packs of skills for one program or job, such as Unreal Engine, MATLAB, Blender or Figma. **Install** copies one from its maker's public repo, at the commit named in `server/market.json`, and a request pays one line for it until a model opens it. Somebody else wrote it, so install only what you trust. `node scripts/market.mjs` builds the shelf again from `scripts/market-picks.mjs` and the public lists named there.

**MCPs** give every model more tools: Stripe, Notion, Slack, Blender, MATLAB and a couple of hundred others, and a search also looks through the official MCP registry. You sign in on the service's own page or paste a key. Where one works on your account, models first get only the tools it marks as changing nothing, and its page has a switch for the rest. Signing in this way works only in the Launchpad on your own computer. Servers with many tools don't make every request dearer: past about 6,000 characters of descriptions, models search for the tool they need instead of being sent all of them.

**Add another MCP server**, below that list, takes an address, a command or the `mcpServers` block from a server's instructions. An address that wants a sign-in opens its page. Servers and plugins run outside the sandbox, so add only ones you trust. One that `npx` downloads is fixed to the exact version it had when you added it, so new code doesn't arrive by itself; to update it, remove it and add it again.

## Writing a prompt

The same box is on the home page, a repo's page and under every finished run.

- **Pictures and files:** paste, drop or use the paperclip, up to 25 MB each. Models see pictures directly, and PDFs too except through a ChatGPT plan, where they can only be opened as files. Attachments sit in a folder git ignores while the run goes, so a model can put your logo in the app, and are cleared away after. `.env` files are refused.
- **`@`** points at a file in the repo. A picture named this way is shown to the model.
- **`/`** lists commands: `/plan`, `/ask`, `/review`, `/ship`, and any you've saved for Claude Code or Cursor in `.claude/commands` or `.cursor/commands`, in the repo or your home folder.
- **Plan** gets you a plan to change or approve before any file is touched.
- **Auto**, beside Build, Plan and Ask, can be changed to another way of choosing or to one model. Press the line under the box to also choose the number of agents and how hard the model thinks.
- **Enter** sends, Shift+Enter starts a new line, and the up arrow brings back earlier prompts.

**While it runs**, add to the request or edit it, on the run's page, the repo's page or **Running**. The model reads it after its current step; until then you can change it or take it back. In a team, the lead hears it once the parts are back. Something added after the model has finished starts the next request by itself.

## Running and limits

Any number of apps can be worked on at once, with one request at a time in each. **Running** shows everything that's being worked on, with the limit of the account each is using. **Settings → Usage and limits** shows how much is left everywhere:

| Account | What it shows |
|---|---|
| ChatGPT plan, Claude plan | The 5-hour and weekly allowances; Claude reports its own after a request |
| Google AI plan | Nothing here: Google shows it only in Antigravity |
| Claude and OpenAI API | Requests and tokens per minute, what Launchpad spent this month, and a monthly budget you can set |
| Gemini API | The month's spending and budget; Google doesn't report the rest |
| Vercel | Every allowance on your plan |
| Neon | Compute, storage and data sent for the fullest databases |
| GitHub | This month's Actions credit, once you allow one extra permission |
| Fly.io | An estimate from the machines Launchpad runs, since Fly.io doesn't share usage |

## Pausing and removing

Both are under **More** at the top of the page of any app that's online. The **Services** tab does the same for one service at a time. **Pause** is immediate and keeps everything: Vercel shows visitors a paused page, Fly.io's machine stops, Neon refuses connections, and GitHub archives the repo. Nothing ships until you resume. An app also can't be shipped while a request in it was stopped or failed: **Continue** it, or **Leave it out**. **Remove** has you pick the services and type the app's name, then deletes it from them for good. Your folder is never touched. Deleting a GitHub repo needs a permission the normal sign-in doesn't have, so Launchpad may point you to its settings page instead.

## The common library

Your apps share one library, so the same thing isn't written twice. Before a model writes something general it looks there, and what it writes that another app could use goes back. **Settings → Common library** lets you search by piece or app, filter to pieces in use and expand one to see its description and users.

Every app gets its own copy, in `common/<name>`, so it builds anywhere without a private package. When Launchpad next changes an app, copies the app hasn't altered are brought up to date first, and the app's check runs against them. Nothing that's online changes by itself. A piece is only taken in when the run passed the app's check and the piece stands alone, holds nothing that looks like a secret and doesn't reach an AI account. Copies a run didn't touch, such as ones that came with a repo you imported, are never taken in.

When a new version of Launchpad improves a piece it came with, yours is replaced too, unless one of your apps or you changed it.

The library is a git repo on your computer, at `~/.launchpad/library`.

## AI inside your apps

An app doesn't use AI on your account, because then strangers could spend your money. Only generated web apps that use the AI helper get the **AI** tab and visitor sign-in (`lib/ai.ts`) with two choices and nothing to paste:

- **ChatGPT** uses the plan a visitor already has, and is used first when they're signed in with both. OpenAI has to [approve each public website](https://openai.com/form/sign-in-with-chatgpt-interest/) before it may offer this, so the button stays hidden until you save the client ID OpenAI gives you as `CHATGPT_CLIENT_ID` under Secrets.
- **OpenRouter** works right away. It covers Claude, OpenAI and Gemini models, and the visitor pays there for what they use. It also takes over when a visitor's ChatGPT plan is at its limit, if they signed in with both.

In other repos, models are told to offer the same two choices rather than ask people for keys, unless you ask for something else.

When you check or ship an older web app, Launchpad removes AI sign-in files that nothing in the app uses.

The one exception is **free uses**, off until you turn them on in the app's **AI** tab: a few a day for visitors who haven't signed in, on your OpenRouter credit. You approve a key for that app on OpenRouter's page, and Launchpad keeps it only if OpenRouter itself will stop it at the amount you chose. That amount is a total, unless you set the key to renew monthly in OpenRouter's settings. The daily count per visitor is a courtesy that someone determined can get around; the amount isn't.

It holds in the other direction too: you can't use a visitor's AI account for anything but answering what they just asked. Their sign-in stays encrypted on their own device, Launchpad keeps no copy of the secret that opens it, and it runs out after 30 days. AI refuses to run from a page load, another site or a schedule. On OpenRouter, one request can't ask for more than 16,000 tokens and each visitor sets a spending limit when signing in. In web apps made here, code that touches the sign-in, or reaches an AI service any way but `lib/ai.ts`, isn't deployed.

`server/guardrail.ts` enforces the first rule for every repo, imported ones too: Launchpad won't store an AI key for an app, sends a model's work back if it uses one, and won't deploy code that reads one or relies on Vercel's AI Gateway. It works by recognising names, key formats and common libraries, so code that hides a key on purpose could get past it, and so could an app you deploy without Launchpad.

## How Auto decides

`server/router.ts` minimises the expected total cost of finishing the task, for every model, thinking level and team size:

```
score = (API dollars + minutes x value of a minute) / p  +  value of a follow-up x (1 - p) / p
```

`p` is the chance of finishing in one run, from the model's ability against the task's difficulty. Balanced, Best result, Lowest cost and Fastest change only what a minute and a follow-up prompt are worth, and Auto picks among those four from the request: words like "quickly" or "carefully", whether it touches payments or sign-in, and how big it is. Results on your repos (checked and tried out without anything broken, undo, thumbs, "it's still broken") update `p`. To choose for yourself, pick a model in the same menu and how hard it should think; each app remembers it. Auto never uses the highest thinking level unless you choose Best result, except when a model already failed at the task.

**Going on from before.** A new request in the same chat carries on the last conversation while the provider still has it cached (under an hour on a Claude plan, 5 to 15 minutes elsewhere), so the model doesn't read the app again. Auto counts that as a saving, so it changes model only when that is worth starting over. A finished request shows how much of what it read came from the cache.

**Small changes.** A change at one spot, such as a wording, a colour or moving a button, is recognised from its words without asking a model. Launchpad looks for those words in the repo itself and hands over the likeliest lines. The model gets about half the usual instructions, goes straight there and doesn't read the rest of the app, and after 15 steps it's told to wrap up. This holds for your apps and for Launchpad itself. Something broken, attached, planned or wider always gets the full treatment (`smallByWords` in `server/triage.ts`, `server/places.ts`).

**Why a request can cost more than in an editor.** The instructions and tool descriptions sent with each step are not the cause: they're about 5,000 tokens. The extra goes to work an editor leaves to you. Launchpad sends failed checks back to the model, has a second model try the app and look at pictures of it, runs reviewers and automatic debugging, and may use a team. To spend less, choose **Lowest cost** beside the box, set the largest team and a limit per run in **Settings → Run setup**, and turn off reviewers or automatic debugging in **Automation**.

**Limits.** An account that's being used up faster than it refills counts as dearer, steeply so in its last fifth, and one that has run out or turned a request away for its limits is left out until it refills. What's left on a plan about to refill counts as cheap. Choosing a model by hand ignores all this.

**Waiting for a good model.** When a plan runs out in the middle of a request, another model takes over only if it's about as likely to manage. Otherwise the request waits until the plan refills and carries on by itself, also after a restart. **Use a weaker model now** goes on without waiting. If the plan needs more than six hours, the request stops and tells you, and **Continue** picks it up later. Only one team at a time works on each plan; others wait their turn.

**Teams.** When work splits into independent parts, a lead lays the groundwork and divides it, up to six agents build their parts at the same time in private copies of the repo, and the lead merges and finishes the result. If two change the same lines, the lead resolves it; if one fails, the lead does its part. The whole team shares one spending limit. Small or step-by-step work stays with one agent, since a team costs more and only sometimes saves time.

Ability scores in `server/models.ts` start from published index results where they exist and my interpolation where they don't. Prices were read from the providers' pages on 25 December 2026. Update that file when either changes.

## On the internet

Launchpad can also run on a machine of your own at Fly.io, so you can use it from a phone or any computer. It's the same program behind a stricter door, and separate from the one on your computer: it has its own sign-ins and settings, and works on the apps you clone from GitHub or make there.

```sh
fly auth login
node scripts/web.mjs create          # prints a link that works once, to make your passkey
node scripts/web.mjs update <name>   # puts a newer version there
node scripts/web.mjs recover <name>  # a new link, if you lose every passkey
```

- **Only you get in,** with a passkey: Touch ID, Face ID, Windows Hello or a security key. There's no password. A stranger sees the sign-in page and nothing else. Settings lists your passkeys and signed-in devices. A sign-in ends after a week unused, or 30 days.
- **Nothing runs without your own AI.** It comes with none. ChatGPT, GitHub, Vercel and Fly.io sign in on their own pages. Claude, OpenAI, Gemini and Neon take a key there, because their other sign-ins only work on your own computer.
- **Your passkey is asked for again** before adding a tool that runs outside the sandbox, or pausing or removing a project.
- **Your keys are stored on that machine,** encrypted, with the encryption key kept apart as a Fly.io secret. Some sign-in tools (GitHub, Vercel, ChatGPT) keep their own files on its disk, which Fly.io encrypts. Anyone who controls your Fly.io account controls this Launchpad, so protect that account with two-factor sign-in.
- **It stops after 20 minutes** with nobody there and nothing running, and starts at the next visit. While stopped it doesn't watch your apps or debug them.

What isn't there: importing a folder, opening files in an editor, updating itself, and the preview beside an app.

## Security

- **Secrets** are AES-256-GCM encrypted in `~/.launchpad`, with the key in the Mac Keychain. Each is bound to one repo, so it can't be decrypted under another. The page can set secrets but never read them back, except the invite link.
- **Model commands and builds** run under Seatbelt on the Mac. Commands may write in the project and its sandbox home. They cannot read other projects or the Keychain, change `.git`, or access Docker or ssh-agent. Only a project build may read its own `.env` files. They do have internet access (Codex's don't, and they can see the names, not the contents, of files in the folders above the repo).
- **Before any push or upload**, changed files and unpushed commits are searched for every stored secret and for common key formats.
- **The local server** listens on 127.0.0.1 and needs a cookie, the exact host and origin, and a custom header.
- **Sign-ins** go through each service's own command-line tool, downloaded at a fixed version and checked against a known hash if you don't have it. Launchpad never sees a password.
- **Generated apps** share the same sign-in code but not data: each has its own users, database and keys. They come with security headers, rate-limited sign-in and sign-up, a honeypot, and invite-only sign-up by default. Say "anyone can join" in a request, or change it in **Options**, to open it.
- **The endpoint for sign-in and email** stores nothing. Each app has credentials that only work for its own address, and what it gets back about a person can't be used by another. An invite-only app still asks newcomers for the code. Google's and Discord's client secrets and the Gmail app password are kept only on your Vercel. When you turn all of it off, Launchpad keeps the address until no app uses it, because whoever took it over could sign in as anyone.

- **Live rooms** let in only who an app has let in: its server signs a ticket for one person and one room, which lasts a minute. The room server keeps nothing on disk and knows apps by a number.
- **An app's files** are private. They're read only through the app, which checks who's asking.

Limits: generated apps don't verify email addresses, and can reset passwords only once email is set up. Sandboxed commands can reach other servers on your computer and local network.

## Development

For the desktop window and local releases, install Apple’s Command Line Tools and Rust via rustup. The pinned toolchain in `desktop/rust-toolchain.toml` applies only inside that directory. Launchpad builds the window with Cargo and signs the app locally. Run `npm run package -- --dir` to skip creating the disk image when checking the window alone.

```sh
npm test            # about a minute; every outside service is faked
npm run typecheck
npm run desktop     # run the Tauri window from source
npm run package     # Apple silicon app and disk image in release/
node scripts/smoke.mjs
node scripts/smoke-update.mjs
```

**Settings → Local checks → Turn off GitHub Actions** lists the tracked repos you own, including Launchpad for its owner. Confirming disables all their workflows, including any custom deployments. Launchpad also disables Actions before pushing to repos owned by that account, including new apps. Other owners and organizations are untouched. Check that any required workflows have local replacements before confirming.

In a regular Launchpad checkout, `npm install` enables `.githooks`. Commits check for keys, types and quick tests. A push runs the build and full suite. Inside Launchpad, Git hooks are disabled so untrusted app code can't run outside the sandbox. `server/run/build.ts` runs local checks on edits and before manual Ship. Templates use `npm run check`. For imports, set **Options → Check command**. Live checks run in `server/tracker.ts` and `server/keeper.ts`.

Launchpad checks its own edits with `npm run quick` (types and the router, release, repo and token use tests) before updating a pull request. `server/source.ts` supplies this context to editing sessions. Commit messages start with a type. `scripts/release.mjs` uses `feat` for a minor release and `fix` or `perf` for a patch.

Merging on GitHub alone does not publish an installer. Use **Release it** in Edit Launchpad, which publishes what was already tested and built, or run `node scripts/publish.mjs <number>` on a Mac to do it all at once. It tests, builds, starts and updates the app from a clean copy, then merges and publishes, numbered from the commit messages. That takes a few minutes and about 4 GB of free disk space.

Smoke tests use disposable data, a test key and a private pasteboard. To verify an upgrade from Electron, build a higher version locally and run `node scripts/smoke-update.mjs /Applications/Launchpad.app`. It updates a temporary copy. The installed app stays in place.

`LAUNCHPAD_DATA`, `LAUNCHPAD_PORT` and `LAUNCHPAD_NO_OPEN=1` let a second copy run beside the first.
