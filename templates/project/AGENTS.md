# __APP_NAME__

__APP_DESCRIPTION__

- `README.md` is for the person who installs it. Keep "Install" and "Use" as headings, replace both placeholders, and name the real files, menus and commands. Launchpad shows it on the project's page, so write headings, numbered steps and lists, and no tables or HTML.
- `node scripts/check.mjs` is the gate. It reads every JSON file, checks the syntax of JavaScript, Python and shell files, checks a browser extension's manifest, opens a Godot project if Godot is installed, runs `npm run typecheck`, `build` and `test` where package.json has them, runs `test/*.test.mjs` with Node and `test_*.py` with Python's unittest, and says what it couldn't check. Launchpad resets it.
- Commands can write only inside this folder. Whatever installs the result into another program is a step for the person, so give them one command or one short list for it, and the way to take it out again.
- Never commit what the person's own data, license or login is in.
