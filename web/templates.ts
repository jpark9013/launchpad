import type { Kind } from "../server/types.ts";

/** Something to choose before starting. Each option: its label, and what it adds to the request. */
export interface Question { ask: string; options: Record<string, [label: string, says: string]> }
export interface Template {
  id: string;
  name: string;
  group: string;
  about: string;
  /** What the request says first. */
  says: string;
  kind: Kind;
  questions: Record<string, Question>;
  /** What's chosen to begin with, where it isn't the first option. */
  picks: Record<string, string>;
}

const GAME: Record<string, Question> = {
  view: { ask: "Dimensions", options: {
    "2d": ["2D", "It's 2D, built with Phaser, or with plain React if it's a board, card or word game."],
    "2.5d": ["2.5D, from an angle", "It's 2D seen from an angle (isometric), built with Phaser, with things sorted by depth."],
    "3d": ["3D", "It's 3D, built with three.js, with Rapier for physics. Keep it at 100 frames a second or more on a computer that can show them, and 60 on an ordinary phone: share geometry, use instancing, and lower the detail when frames get slow."],
    text: ["Text only", "It's played in text, with clear type and large choices to tap."],
  } },
  camera: { ask: "Camera", options: {
    any: ["Whatever suits it", ""],
    first: ["First person", "You see through the character's eyes."],
    third: ["Third person", "The camera follows behind the character and doesn't pass through walls."],
    side: ["From the side", "You see it from the side."],
    top: ["From above", "You see it from above."],
    fixed: ["Whole field at once", "The whole field is on screen at once."],
  } },
  players: { ask: "Players", options: {
    solo: ["One player", "It's for one player."],
    computer: ["Against the computer", "You play against computer opponents. They are ordinary code inside the game (search, pathfinding, behaviour trees), never an AI model, so nobody signs in to play. Offer Easy, Medium and Hard, which differ in how well they play and not by cheating, and run long thinking in a web worker so the screen never freezes."],
    allies: ["With computer teammates", "Computer teammates play beside you against computer opponents. Both are ordinary code inside the game, never an AI model, with Easy, Medium and Hard."],
    same: ["Two on one device", "Two people play on the same device, each with their own controls or taking turns."],
    turns: ["Online, taking turns", "Friends play online by sending a link, one turn at a time. The server keeps the game and checks every move, so nobody can cheat, and you can leave and come back."],
    live: ["Online, at the same time", "Two to four friends play online at the same time by joining a room with a short code. Build it on common/rooms from the common library: the host's game runs the rules and settles disputes, the others send what they want to do, and whoever becomes host next carries on from what the room keeps. Someone who drops out gets back into the same game."],
    choice: ["Computer or a friend", "Choose between playing the computer and playing a friend on the same device. The computer opponent is ordinary code inside the game, never an AI model, with Easy, Medium and Hard."],
  } },
  world: { ask: "World", options: {
    rounds: ["One screen, in rounds", "It's played in short rounds on one screen or board."],
    levels: ["Closed: levels", "It has separate levels that get harder, at least ten, each with a clear start and end."],
    open: ["Open: roam a finished map", "It has one large, hand-made map you can roam freely, with places worth finding and nothing forcing an order."],
    infinite: ["Infinite: made as you go", "The world never ends. Make it from a seed in chunks around the player, in a web worker, drop chunks that are far away, and save only what the player changed. The same seed always gives the same world."],
    random: ["New every time", "Every run gets a newly generated map from a seed, always one that can be finished."],
  } },
  look: { ask: "Look", options: {
    any: ["Whatever suits it", ""],
    pixel: ["Pixel art", "It looks like crisp pixel art."],
    flat: ["Clean and flat", "It looks clean and flat, with few colours."],
    lowpoly: ["Low-poly", "It's low-poly with soft light."],
    voxel: ["Blocks", "Everything is made of blocks."],
    drawn: ["Hand-drawn", "It looks drawn by hand."],
    neon: ["Neon", "It's dark with glowing neon lines."],
    dark: ["Dark and moody", "It's dark and moody, with light used to guide the player."],
  } },
  pace: { ask: "How it feels", options: {
    any: ["Balanced", ""],
    calm: ["Calm", "It's calm: no timers, no way to lose."],
    quick: ["A few minutes at a time", "A game takes a few minutes, and starting again is instant."],
    hard: ["Hard but fair", "Hard maps should require combining learned skills under pressure. Telegraph hazards, close skip routes and let me retry immediately."],
    deep: ["Long and deep", "It's meant for many hours, with things to unlock over time."],
  } },
  keep: { ask: "Progress", options: {
    device: ["Saved on this device", "Progress and settings are saved on the device."],
    account: ["Follows your account", "Progress is saved to your account and follows you between devices."],
    board: ["Shared leaderboard", "There's a shared leaderboard. The server checks scores for being possible before it takes them."],
    none: ["Not saved", ""],
  } },
};
const GAME_ALWAYS = "It plays well with touch, and with keyboard and mouse. It has a start screen, pause, sound with a mute button, and explains itself while you play. Use finished free (CC0) models and sounds where some fit, make the rest in code, and don't copy the names, characters or art of existing games.";

const WHO: Question = { ask: "Who it's for", options: {
  me: ["Just me, on one device", "It's just for me, and everything stays on my device."],
  synced: ["Just me, on all my devices", "It's just for me, and it follows my account between devices."],
  shared: ["Me and people I invite", "I share it with people I invite, and everyone sees changes within seconds."],
  anyone: ["Anyone can join", "Anyone can make an account, and people only see their own things unless they share them."],
} };
const STYLE: Question = { ask: "Look", options: {
  any: ["Whatever suits it", ""],
  minimal: ["Minimal", "It looks minimal, with lots of space."],
  bold: ["Bold", "It looks bold, with strong type and colour."],
  warm: ["Warm and friendly", "It looks warm and friendly."],
  dense: ["Compact, for heavy use", "It's compact, showing a lot at once, with keyboard shortcuts."],
} };
const OFTEN: Question = { ask: "How often", options: {
  hour: ["Every hour", "It checks every hour."],
  quarter: ["Every 15 minutes", "It checks every 15 minutes."],
  day: ["Once a day", "It checks once a day, in the morning."],
  live: ["All the time", "It stays connected and reacts at once."],
} };
const TELL: Question = { ask: "How it tells you", options: {
  discord: ["Discord", "It sends a message to a Discord channel."],
  telegram: ["Telegram", "It sends a Telegram message."],
  email: ["Email", "It sends an email."],
  page: ["Only its status page", "It shows what it found on its status page."],
} };

const BROWSER: Record<string, Question> = {
  sites: { ask: "Where it works", options: {
    click: ["On the page I'm on, when I click it", "It acts on the page I'm on when I click its icon, and reads nothing otherwise."],
    some: ["By itself, on sites I name", "It works by itself, only on [these sites]."],
    all: ["By itself, on every site", "It works by itself on every site."],
  } },
  keep: { ask: "Settings", options: {
    local: ["On this computer", "Its settings stay in this browser."],
    sync: ["In my browser account", "Its settings follow my browser account through the browser's own sync."],
  } },
};
const SYSTEM: Question = { ask: "Runs on", options: {
  any: ["Any computer", "It runs on macOS, Windows and Linux."],
  mac: ["Mac", "It runs on a Mac."],
  windows: ["Windows", "It runs on Windows."],
} };
const STARTED: Question = { ask: "Started", options: {
  hand: ["By me", "I start it myself."],
  schedule: ["On a schedule", "It runs on a schedule I choose. Set that up with the system's own scheduler, and give me a command to add it and one to remove it."],
} };
const ENGINE: Record<string, Question> = {
  engine: { ask: "Engine", options: {
    godot: ["Godot", "It's made in Godot with GDScript."],
    unity: ["Unity", "It's made in Unity with C#."],
    unreal: ["Unreal Engine", "It's made in Unreal Engine 5, with C++ where speed matters and the level built by a Python script the editor runs."],
  } },
  view: { ask: "Dimensions", options: {
    "3d": ["3D", "It's 3D."],
    "2d": ["2D", "It's 2D."],
  } },
  target: { ask: "Plays on", options: {
    desktop: ["Computers", "It's for computers, with keyboard, mouse and controller."],
    phone: ["Phones", "It's for phones, played by touch."],
    both: ["Both", "It's for computers and phones, with controls that suit each."],
  } },
};

type Row = [id: string, name: string, about: string, says: string, picks?: Record<string, string>];
const make = (group: string, rows: Row[], questions: Record<string, Question>, more: Partial<Template> = {}): Template[] =>
  rows.map(([id, name, about, says, picks = {}]) => ({ id, name, group, about, says, kind: "web", questions, picks, ...more }));

export const TEMPLATES: Template[] = [
  ...make("Games", [
    ["game", "Your own game", "Start from the choices and describe the rest yourself", "Make a game. [Say what you do in it and how you win.]"],
    ["sandbox", "Block sandbox", "Dig, build and craft in an endless block world", "Make a sandbox survival game: dig up blocks, place them anywhere, gather materials, craft tools and shelter, with day and night, weather, caves, animals and creatures that come out in the dark. Let me choose between surviving and building freely.", { view: "3d", camera: "first", world: "infinite", look: "voxel", pace: "deep" }],
    ["ramps", "Ramp course", "Surf, chain jumps and race against a ghost", "Make an original 3D momentum game with surf ramps and precision jumps. Teach each move on easy maps. Hard maps chain speed gates, bank changes and offset landings. Missing an approach costs the jump. Provide split times, a personal ghost and a practice mode separate from clean finishes.", { view: "3d", camera: "first", world: "levels", pace: "hard" }],
    ["platformer", "Platformer", "Run, jump and get to the end", "Make a platformer with tight, forgiving jumps (a moment's grace at edges, jump height by how long you press), enemies, moving platforms, secrets and checkpoints.", { camera: "side", world: "levels", look: "pixel" }],
    ["roguelike", "Dungeon crawler", "A new dungeon each run, and losing is final", "Make a dungeon crawler with rooms, enemies that behave differently, a boss on every third floor, and items that combine in surprising ways. When you die you start over, but unlock something new.", { camera: "top", world: "random", look: "pixel", pace: "hard" }],
    ["shooter", "Shooter", "Aim, dodge and survive", "Make a shooter with a few weapons that feel different, enemies that take cover and flank, and clear hits.", { view: "3d", camera: "first", players: "computer", world: "levels", look: "lowpoly" }],
    ["survivors", "Swarm survival", "Hold out against ever larger waves", "Make a survival game where you move and your weapons fire by themselves, waves keep growing, and each level offers three upgrades that build on each other. Hundreds of enemies on screen must stay smooth.", { camera: "top", world: "infinite", pace: "quick" }],
    ["rpg", "Role-playing game", "Quests, characters and choices that matter", "Make a role-playing game with a short original story, characters to talk to, quests, equipment, levelling up, and choices that change what happens later.", { camera: "top", world: "open", look: "pixel", pace: "deep" }],
    ["strategy", "Real-time strategy", "Gather, build and command", "Make a real-time strategy game: gather resources, build a base, train units that counter each other, explore through fog, and destroy the enemy's base.", { view: "2.5d", camera: "top", players: "computer", world: "rounds" }],
    ["tactics", "Turn-based tactics", "Small squads on a grid", "Make a turn-based tactics game on a grid with a small squad, terrain and cover, abilities that combine, and enemy intentions shown before you move.", { view: "2.5d", camera: "top", players: "computer", world: "levels" }],
    ["empire", "Civilisation builder", "From one village to an empire, a turn at a time", "Make a turn-based empire game: explore, found cities, research a technology tree, trade, make treaties and wage war, with several ways to win.", { camera: "top", players: "computer", world: "random", pace: "deep" }],
    ["tower", "Tower defence", "Place towers and stop the waves", "Make a tower defence game with towers that upgrade along two paths, enemies with different weaknesses, and a button to speed up.", { camera: "top", world: "levels" }],
    ["city", "City builder", "Zone, build and keep people happy", "Make a city builder with roads, homes, shops, industry, power, water, traffic and a budget, where citizens react to how you run it.", { view: "2.5d", camera: "top", world: "open", pace: "deep" }],
    ["factory", "Factory builder", "Belts, machines and automation", "Make an automation game: mine, move things on belts, build machines that make parts for other machines, and work towards one big goal. Thousands of items must stay smooth.", { camera: "top", world: "infinite", pace: "deep" }],
    ["farm", "Farm life", "Grow, raise and make friends", "Make a farming game with seasons, crops, animals, fishing, a village with people to befriend, and a farm to arrange as you like.", { camera: "top", world: "open", look: "pixel", pace: "calm" }],
    ["racing", "Racing", "Laps, drifting and ghosts", "Make a racing game with cars that handle differently, drifting, several tracks, and a ghost of your best lap.", { view: "3d", camera: "third", players: "computer", world: "levels", look: "lowpoly" }],
    ["flight", "Flight and space", "Fly somewhere far", "Make a flying game with believable but easy controls, places to land, and missions such as deliveries, races and rescues.", { view: "3d", camera: "third", world: "infinite", look: "lowpoly" }],
    ["fighting", "Fighting", "One against one", "Make a fighting game with at least four fighters who play differently, blocks, throws, combos and a training mode.", { camera: "side", players: "choice", world: "rounds" }],
    ["sports", "Sports", "Football, tennis, golf and others", "Make a sports game. The sport is [football, basketball, tennis, golf, or another]. Include a quick match and a small tournament.", { view: "3d", camera: "third", players: "computer", world: "rounds", look: "lowpoly" }],
    ["chess", "Chess and board games", "The classics, with a good opponent", "Make a board game. The game is [chess, draughts, Go, reversi, backgammon, or another]. Follow the full rules, show legal moves, and add undo, a clock and a record of the moves.", { camera: "fixed", players: "choice", world: "rounds", look: "flat" }],
    ["cards", "Card game", "Solitaire, poker, or a deck you build", "Make a card game. The game is [solitaire, hearts, poker with play chips, or a deck-building game of your own]. Cards move smoothly and the rules are one tap away.", { camera: "fixed", players: "computer", world: "rounds" }],
    ["puzzle", "Puzzle", "One idea, many clever levels", "Make a puzzle game around one simple rule that keeps leading to new ideas. Every level must be proven solvable by code, with undo and hints.", { camera: "fixed", world: "levels", look: "flat", pace: "calm" }],
    ["blocks", "Falling blocks and matching", "Quick to learn, hard to stop", "Make a falling-block or matching game with chains, rising speed and satisfying effects.", { camera: "fixed", world: "rounds", look: "neon", pace: "quick", keep: "board" }],
    ["word", "Daily word game", "One a day, the same for everyone", "Make a word game with one new puzzle a day, the same for everyone, a streak, and a result you can share without giving it away. Check guesses against a proper word list.", { camera: "fixed", world: "rounds", look: "flat", pace: "quick" }],
    ["trivia", "Quiz party", "Questions, buzzers and scores", "Make a quiz game with categories, difficulty, and rounds that change the rules. Get questions from a free source that needs no key and keep a set built in.", { camera: "fixed", players: "live", world: "rounds" }],
    ["rhythm", "Rhythm", "Hit the beat", "Make a rhythm game with original music made in code, several songs and difficulties, timing that is judged by the audio clock, and a way to correct for sound delay.", { camera: "fixed", world: "levels", look: "neon" }],
    ["runner", "Endless runner", "One button, no end", "Make an endless runner that gets faster, with obstacles that always leave a way through, and daily goals.", { camera: "side", world: "infinite", pace: "quick", keep: "board" }],
    ["idle", "Idle and clicker", "Numbers that go up, even while you're away", "Make an idle game that keeps earning while closed, with upgrades that change how you play and a reason to start over stronger.", { camera: "fixed", world: "rounds", pace: "deep" }],
    ["horror", "Horror", "Something is in the house", "Make a horror game built on tension rather than gore: limited light, sounds you can place, things to hide from, and a story told by what you find.", { view: "3d", camera: "first", world: "levels", look: "dark" }],
    ["stealth", "Stealth", "Don't be seen", "Make a stealth game with guards who see, hear, search and talk to each other, clear signs of what they know, and several ways through every place.", { camera: "top", players: "computer", world: "levels" }],
    ["story", "Interactive story", "Choices, consequences, several endings", "Make an interactive story. It's about [a setting and a problem]. Choices are remembered and lead to at least five endings, with a map of the paths you've found.", { view: "text", camera: "any", world: "levels" }],
    ["physics", "Physics playground", "Build it, then watch it fall over", "Make a physics game where you build machines or bridges from simple parts and test whether they work, with goals and a free mode.", { camera: "side", world: "levels" }],
    ["pet", "Virtual pet", "Look after something small", "Make a virtual pet that grows depending on how you treat it, with small games and things to collect. It never dies from being ignored.", { camera: "fixed", world: "rounds", pace: "calm" }],
    ["simulation", "Life simulation", "Ecosystems, colonies and rules", "Make a simulation of living things with needs, families and evolution. Let me change the rules while it runs and see charts of what happens.", { camera: "top", world: "random", pace: "calm" }],
  ], GAME),

  ...make("Games in an engine", [
    ["engine-game", "Your own game", "In Godot, Unity or Unreal", "Make a game in a game engine. [Say what you do in it and how you win.]"],
    ["engine-platformer", "Platformer", "Run, jump and get to the end", "Make a platformer with forgiving jumps, enemies, moving platforms, checkpoints, secrets and at least six levels that each add an idea.", { view: "2d" }],
    ["engine-shooter", "First-person shooter", "Weapons, cover and clever enemies", "Make a first-person shooter with three weapons that feel different, enemies that use cover and flank, and a level with several ways through."],
    ["engine-racer", "Racing game", "Tracks, rivals and drifting", "Make a racing game with cars that have weight and grip, drifting, three tracks, rivals that race fairly, and a ghost of my best lap."],
    ["engine-explore", "Exploration game", "A world with things to find", "Make an exploration game in a landscape with weather, day and night, places worth finding, a journal that fills up, and a short story."],
    ["engine-horror", "Horror game", "Dark, tense and hunted", "Make a horror game in a building with one creature that hears and searches, a torch, things to hide in, puzzles and two endings."],
    ["engine-prototype", "Physics playground", "To try out a mechanic", "Make a small level in a game engine to try out [a mechanic], with its numbers in one place so I can tune them while it runs."],
  ], ENGINE, { kind: "engine" }),

  ...make("Browser extensions", [
    ["extension", "Your own extension", "Say what it does to a page or a tab", "Make a browser extension that [does what, on which pages]."],
    ["page-tools", "Page clean-up", "Hide what gets in the way", "Make a browser extension that hides parts of a page I point at, remembers that for the site, and can show them again.", { sites: "some" }],
    ["clipper", "Save for later", "Pages and quotes, kept and searchable", "Make a browser extension that saves the page or the text I've selected with a note and tags, and has a page to search, export and delete what's saved."],
    ["tabs", "Tab keeper", "Close them without losing them", "Make a browser extension that saves all open tabs as a named set, finds duplicates, and opens a set again."],
    ["focus", "Focus timer", "Blocks what distracts you", "Make a browser extension that blocks sites I list during focus times, with a calm page in their place and a way to pause that takes a moment's thought.", { sites: "all" }],
    ["highlighter", "Highlighter", "Mark up any page", "Make a browser extension to highlight text on pages in a few colours with notes. Highlights are back when I return, even if the page has changed a little.", { sites: "all" }],
    ["price-notes", "Shopping helper", "Unit prices and past prices", "Make a browser extension that shows the price per unit on shop pages, and the prices I saw on earlier visits.", { sites: "some" }],
    ["form-filler", "Form filler", "The same answers, once", "Make a browser extension that fills in forms from profiles I write myself. It never submits, and it leaves out passwords and card numbers."],
    ["devtools", "Page inspector", "Fonts, colours, spacing, contrast", "Make a browser extension that shows the font, colours, spacing and contrast of whatever I point at, and copies them as CSS."],
  ], BROWSER, { kind: "extension" }),

  ...make("Scripts and automation", [
    ["script", "Your own script", "Say what goes in and what comes out", "Make a script that [takes what] and [makes what of it]."],
    ["matlab", "MATLAB script", "From raw data to figures", "Make a MATLAB script that reads [my data files], cleans and analyses them, and saves the results as a table and as figures ready for a paper."],
    ["matlab-batch", "MATLAB batch run", "Many files or settings, unattended", "Make a MATLAB program that runs [my analysis or Simulink model] over every file in a folder or every combination of settings I list. It carries on after a failure, picks up where it stopped, and writes a summary."],
    ["excel", "Excel reports", "Many workbooks into one", "Make a script that reads the Excel workbooks in a folder, checks and combines them, and writes one formatted report. The originals stay as they are."],
    ["files", "File organiser", "Sorted and renamed by rules", "Make a script that sorts and renames files in a folder by rules I can read and change. It shows what it would do first, and can undo the last run."],
    ["media", "Photo and video batches", "Resize, convert, rename", "Make a script that converts, resizes and renames many photos or videos with ffmpeg or ImageMagick, several at a time, into a new folder."],
    ["mac-automation", "Mac automation", "Apps that work together", "Make an automation for my Mac that [does what in which apps], with AppleScript or Shortcuts.", { system: "mac" }],
    ["windows-automation", "Windows automation", "PowerShell for dull jobs", "Make a PowerShell script that [does what]. It has a -WhatIf mode and keeps a log.", { system: "windows" }],
    ["command", "Command-line tool", "With help, options and tests", "Make a command-line tool that [does what], with clear help, sensible defaults, and output other programs can read."],
  ], { system: SYSTEM, started: STARTED }, { kind: "script" }),

  ...make("Add-ons for other apps", [
    ["addon", "Your own add-on", "Name the app and what's missing in it", "Make an extension for [which app] that [does what]."],
    ["cider", "Cider plugin", "More in your Apple Music player", "Make a plugin for Cider, the Apple Music player, that [adds what]. It follows Cider's look and comes with a settings page."],
    ["vscode", "VS Code extension", "Commands, views and hints", "Make a VS Code extension that [does what], with commands in the palette and settings that explain themselves."],
    ["obsidian", "Obsidian plugin", "For your notes", "Make an Obsidian plugin that [does what] with my notes. It never changes a note without showing what it will do."],
    ["figma", "Figma plugin", "For repeated design work", "Make a Figma plugin that [does what] to what I've selected, as one step I can undo."],
    ["blender", "Blender add-on", "A tool in the sidebar", "Make a Blender add-on with a panel in the sidebar that [does what] to the selected objects, with undo."],
    ["office", "Excel or Word add-in", "In the ribbon", "Make an Office add-in for [Excel or Word] that [does what], in a side panel."],
    ["editor-tool", "Unity or Unreal tool", "For building levels faster", "Make an editor tool for [Unity or Unreal Engine] that [does what], with undo and a window that remembers its settings."],
    ["minecraft", "Minecraft mod", "Blocks, items and rules", "Make a Minecraft mod for Fabric that [adds what], with its own textures, recipes and settings."],
  ], {}, { kind: "addon" }),

  ...make("Everyday life", [
    ["groceries", "Shared list", "Groceries or anything else, together", "Make a shared grocery list where people add items and tick them off, grouped by aisle, that remembers what we buy most.", { who: "shared" }],
    ["habits", "Habit tracker", "Streaks without guilt", "Make a habit tracker with flexible schedules, streaks that survive a missed day, and a year at a glance."],
    ["meals", "Meal planner", "Recipes to a week to a shopping list", "Make a meal planner: save recipes from a link, drag them onto a week, and get one combined shopping list."],
    ["workout", "Workout log", "Sets, records and rest timers", "Make a workout log with routines, a rest timer, what I lifted last time beside each set, and progress charts."],
    ["trip", "Trip planner", "Days, places and bookings in one plan", "Make a trip planner with a day-by-day plan, a map, bookings, a packing list and shared costs. It must open without a connection.", { who: "shared" }],
    ["chores", "Chores and house", "Whose turn it is", "Make a household app with chores that rotate fairly, reminders for repairs, and a calendar.", { who: "shared" }],
    ["journal", "Journal", "A few lines a day", "Make a private journal with a daily prompt, photos, moods and 'on this day'. Search must be instant."],
    ["family", "Family tree", "People, stories and photos", "Make a family tree that can be explored by dragging and zooming, with photos, stories and dates for each person.", { who: "shared" }],
    ["plants", "Plants and pets", "When to water, feed or see the vet", "Make an app for looking after plants and pets, with schedules, photos over time and notes."],
    ["events", "Event invitations", "Who's coming, and what they bring", "Make event pages with invitations by link, replies without an account, a list of what to bring and updates to guests.", { who: "shared" }],
  ], { who: WHO, style: STYLE }),

  ...make("Money", [
    ["budget", "Budget", "Where the money goes", "Make a budget app: import bank files (CSV), sort spending by rules I can correct, and show what's left this month."],
    ["subscriptions", "Subscription tracker", "What renews, and when", "Make a subscription tracker with renewal dates, yearly totals, price rises and reminders before free trials end."],
    ["split", "Bill splitter", "Who owes whom", "Make a bill splitter for groups with uneven shares, several currencies, and the fewest payments to settle up.", { who: "shared" }],
    ["portfolio", "Investment tracker", "What you hold and how it's doing", "Make an investment tracker with purchases, dividends, real returns and comparison with an index. Use free price data and show how old it is. It gives no advice."],
    ["exchange", "Market simulator", "Practise trading with pretend money", "Make a market simulator with an order book, computer traders that follow simple rules in ordinary code, news events, and pretend money only."],
    ["invoices", "Invoices", "Send them, and see who has paid", "Make an invoice app with clients, items, tax, numbered PDF invoices, and what's overdue."],
    ["calculator", "Money calculator", "Loans, rent or buy, retirement", "Make a calculator for [a loan, renting or buying, or retirement] that shows how the answer changes as sliders move, and explains the formula."],
  ], { who: WHO, style: STYLE }),

  ...make("Learning", [
    ["flashcards", "Flashcards", "Remember for good", "Make a flashcard app with spaced repetition, images, sound, import from text files, and a forecast of coming reviews."],
    ["language", "Language practice", "Words, listening and grammar", "Make a language app for [language], with short lessons, spoken words, sentence building, and review of what I get wrong."],
    ["visualizer", "Algorithm visualizer", "See how it works, step by step", "Make a visualizer for [sorting, graphs, trees, or another topic] that can be stepped forwards and back, with the code line highlighted and my own input."],
    ["coding", "Coding practice", "Problems, tests and progress", "Make a coding practice app with problems, an editor, and tests that run safely in the browser inside a worker with a time limit."],
    ["course", "Course", "Lessons, quizzes and progress", "Make a course site about [topic] with lessons, quizzes that explain wrong answers, and progress."],
    ["timeline", "History map", "Places and time together", "Make an interactive map of [period or topic] with a time slider, events, and sources for every claim."],
    ["typing", "Typing trainer", "Faster, with fewer mistakes", "Make a typing trainer that finds my weakest keys and builds exercises from them, with speed over time."],
    ["science", "Science experiment", "Change things, see what happens", "Make an interactive experiment about [gravity, waves, circuits, evolution, or another topic] with things to change, live charts and short explanations."],
  ], { who: WHO, style: STYLE }),

  ...make("Work", [
    ["workspace", "Personal workspace", "Private CRUD, sign-in and saved AI settings", "Build a personal task workspace. After sign-in, take me straight to my private list. Let me add, edit, complete, filter and delete tasks. Save my display and OpenRouter model preferences. Include an assistant that only receives what I submit.", { who: "synced" }],
    ["board", "Task board", "Columns, cards and due dates", "Make a task board with columns, drag and drop, due dates, comments and filters.", { who: "shared" }],
    ["customers", "Customer list", "Who you know and what's next", "Make a simple customer database with companies, contacts, deals, notes and reminders to follow up.", { who: "shared", style: "dense" }],
    ["booking", "Booking page", "Let people pick a time", "Make a booking page: I set when I'm free, visitors pick a time in their own time zone without an account, and double bookings are impossible.", { who: "anyone" }],
    ["stock", "Stock and orders", "What's there and what's running out", "Make a stock app with items, barcode scanning by camera, movements in and out, and warnings when something runs low.", { who: "shared", style: "dense" }],
    ["time", "Time tracker", "Hours by project", "Make a time tracker with one-tap start, projects, corrections, and reports to export."],
    ["wiki", "Team notes", "Pages that link to each other", "Make a small wiki with a good editor, links between pages, search and earlier versions.", { who: "shared" }],
    ["forms", "Forms and surveys", "Ask, then see the answers", "Make a form builder with several question types, questions that depend on answers, protection against spam, and results as charts and CSV.", { who: "anyone" }],
    ["dashboard", "Dashboard", "Your numbers in one place", "Make a dashboard from files I drop in (CSV or Excel), with filters, charts that suit the data, and views I can save.", { style: "dense" }],
    ["jobs", "Job applications", "Every application and its next step", "Make a job application tracker with stages, dates, contacts, versions of my CV and reminders."],
  ], { who: WHO, style: STYLE }),

  ...make("Community", [
    ["forum", "Forum", "Topics, replies and moderation", "Make a forum with topics, replies, votes, reports, and tools for moderators.", { who: "anyone" }],
    ["chat", "Group chat", "Rooms and messages", "Make a group chat with rooms, pictures, replies, reactions and unread counts.", { who: "shared" }],
    ["links", "Links worth sharing", "Post, vote, discuss", "Make a site where people post links, vote and discuss, with ranking by votes and age.", { who: "anyone" }],
    ["reviews", "Places and reviews", "The best ones, on a map", "Make a directory of [cafés, climbing spots, or something else] with a map, photos, ratings and filters.", { who: "anyone" }],
    ["polls", "Polls", "Ask a group and decide", "Make polls that are shared by link, with ranked choices, live results, and one vote per person.", { who: "anyone" }],
    ["market", "Swap and sell", "Listings and messages", "Make a local marketplace with listings, photos, search, messages between people and reports. Payment happens in person.", { who: "anyone" }],
  ], { who: WHO, style: STYLE }),

  ...make("Creative tools", [
    ["draw", "Drawing", "A canvas with layers", "Make a drawing app with pressure, layers, undo, shapes and export."],
    ["pixel", "Pixel art editor", "Sprites and animations", "Make a pixel art editor with palettes, layers, animation frames, onion skin, and export to PNG and GIF."],
    ["whiteboard", "Whiteboard", "Endless space to think", "Make an endless whiteboard with notes, arrows that stay attached, shapes, drawing and export.", { who: "shared" }],
    ["photo", "Photo editor", "Crop, correct, export", "Make a photo editor that works entirely on the device: crop, curves, filters, text, batch resizing, and removal of location data."],
    ["music", "Music maker", "Beats and synths in the browser", "Make a music maker with a step sequencer, synths, drums, effects and export to WAV."],
    ["generative", "Generative art", "Art from rules", "Make a generative art tool with several systems, sliders, a seed to come back to, and large exports."],
    ["model", "3D scene builder", "Arrange a scene and light it", "Make a 3D scene builder with three.js: shapes, imported GLB files, materials, lights, and export."],
    ["memes", "Poster and card maker", "Words on pictures", "Make a maker for posters and cards with templates, my own pictures, fonts and print-ready export."],
  ], { who: WHO, style: STYLE }),

  ...make("Data and maps", [
    ["weather", "Weather", "Only what you want to know", "Make a weather app from free data without a key: the next hours at a glance, rain, wind and a week, for places I save."],
    ["mapdata", "Map explorer", "Any data, on a map", "Make a map of [topic] from open data, with filters, search, and details for each place. Say where the data comes from and how old it is."],
    ["news", "News reader", "Your sources, no algorithm", "Make a news reader for feeds I choose (RSS), with folders, saved articles and keyboard control."],
    ["stats", "Sports statistics", "Tables, form and comparisons", "Make a statistics site for [sport or league] from free data, with tables, form, and comparison of teams and players."],
    ["compare", "Comparison finder", "Narrow down the choice", "Make a comparison site for [laptops, cities, universities, or something else] with filters, side by side view, and weights for what matters to me."],
    ["live", "Live tracker", "Flights, transit or satellites", "Make a live tracker for [flights, public transport, satellites, or earthquakes] on a map, from free data, showing how old each position is."],
  ], { who: WHO, style: STYLE }),

  ...make("AI", [
    ["assistant", "Assistant for one subject", "A chat that knows its field", "Make a chat assistant for [subject] that keeps to it, shows sources, and says when it doesn't know."],
    ["documents", "Ask your documents", "Answers with the page they came from", "Make an app where I add documents and ask questions. Every answer quotes the passage and page it came from."],
    ["tutor", "Tutor", "Explains, then checks you understood", "Make a tutor for [subject] that gives hints before answers, adapts to mistakes, and sets short exercises."],
    ["writing", "Writing helper", "Better drafts in your own voice", "Make a writing helper that suggests changes one at a time, says why, and learns the style I accept."],
    ["translator", "Translator", "Meaning, tone and grammar", "Make a translator for [languages] that explains word choice and grammar, offers formal and casual versions, and saves words to review."],
    ["summary", "Summaries", "The point, and what to do", "Make an app that turns long text, meetings or articles into a summary, decisions and next steps, each linked to the original."],
    ["roleplay", "Conversation practice", "Interviews, languages, hard talks", "Make an app to practise [job interviews, a language, or difficult conversations] with a character, and get specific feedback afterwards."],
  ], { who: WHO, style: STYLE }),

  ...make("Websites", [
    ["portfolio-site", "Portfolio", "Your work, well shown", "Make a portfolio for [name, what they do], with projects, an about page and a way to get in touch."],
    ["landing", "Product page", "One page that explains and convinces", "Make a landing page for [product]: what it does, for whom, how it works, questions, and a waiting list. Don't invent quotes, customers or numbers."],
    ["blog", "Blog", "Write, publish, subscribe", "Make a blog with posts in Markdown, tags, search, an RSS feed and good pictures when shared."],
    ["restaurant", "Restaurant or shop", "Menu, hours and where to find it", "Make a site for [business] with a menu or price list, opening hours, a map, photos and booking by phone. I'll fill in the real details."],
    ["docs", "Documentation", "Guides people can find things in", "Make a documentation site with a sidebar, search, code samples to copy, and earlier versions."],
    ["wedding", "Wedding or celebration", "Details, replies and photos", "Make a site for a celebration with the schedule, travel, replies from guests and shared photos."],
    ["club", "Club or charity", "News, events and joining in", "Make a site for a [club or charity] with news, events, people and how to join or help."],
  ], { style: STYLE }),

  ...make("Developer tools", [
    ["toolbox", "Small tools", "JSON, dates, colours, regex", "Make a set of small developer tools that work entirely in the browser: JSON, regular expressions, time stamps, colours, encoding and diffs."],
    ["api", "API tester", "Send, look, save", "Make an API tester with saved requests, variables, readable responses and code to copy. Keys stay on the device."],
    ["playground", "Code playground", "Write and see it run", "Make a playground for HTML, CSS and JavaScript with a live preview in a sandboxed frame, a console, and links to share."],
    ["diagram", "Diagrams from text", "Type it, see it", "Make a tool that turns text into diagrams, with a live view, themes, and export to SVG and PNG."],
    ["snippets", "Snippet library", "Find that thing you wrote", "Make a library for code snippets with tags, highlighting, search and keyboard shortcuts."],
  ], { who: WHO, style: STYLE }),

  ...make("Always-on programs", [
    ["price", "Price watcher", "Know when it gets cheaper", "Make a program that watches the prices of products I list and tells me when one drops below my price. Keep the history and respect each site's rules for robots."],
    ["scraper", "Page watcher", "Know when a page changes", "Make a program that watches web pages I list and tells me what changed, ignoring adverts and dates. Respect each site's rules for robots and go gently."],
    ["uptime", "Uptime monitor", "Know before your visitors do", "Make a monitor for my sites that checks they answer, how fast, and when certificates expire. It tells me when one goes down and when it's back, once each.", { often: "quarter" }],
    ["discord-bot", "Discord bot", "Commands and moderation", "Make a Discord bot that [does what]. Use slash commands and only the permissions it needs.", { often: "live", tell: "discord" }],
    ["telegram-bot", "Telegram bot", "A helper in your chats", "Make a Telegram bot that [does what], and answers only people I allow.", { often: "live", tell: "telegram" }],
    ["chess-bot", "Chess bot", "Plays on Lichess all day", "Make a bot that plays chess on Lichess through its bot API, with its own engine in ordinary code, an opening book, good use of the clock, and a record of its games.", { often: "live", tell: "page" }],
    ["digest", "Morning digest", "One message instead of ten apps", "Make a program that gathers weather, headlines from feeds I choose and events from my calendar link into one short message.", { often: "day" }],
    ["archive", "Backup and archive", "Keep a copy, just in case", "Make a program that keeps dated copies of [feeds, pages or public repos], removes duplicates, and warns me when a copy fails.", { often: "day" }],
    ["alerts", "Event alerts", "Tickets, releases, earthquakes", "Make a program that watches [ticket sales, new releases, earthquakes, or something else] from a public source and tells me about those that match my rules.", { often: "quarter" }],
  ], { often: OFTEN, tell: TELL }, { kind: "service" }),
];

/** What each kind that isn't hosted has to get right, whatever it's for. */
const ALWAYS: Partial<Record<Kind, string>> = {
  extension: "It works in Chrome, Edge and Firefox, asks for as few permissions as it can, and sends nothing anywhere. Its popup and settings work by keyboard and in light and dark.",
  script: "It checks what it's given before it starts, never changes the only copy of a file, says plainly what it did, and comes with a small sample to try it on.",
  addon: "Use the app's own plugin system and its current version, give me one command that builds and installs it, and make it easy to remove.",
  engine: "It opens in the engine and plays when I press Play, with menus, pause, settings and sound. Nothing floats, overlaps or falls through the ground. Use free (CC0) models and sounds where some fit, and list them in the credits.",
};

export const GROUPS = [...new Set(TEMPLATES.map((t) => t.group))];
export const firstPicks = (t: Template) => Object.fromEntries(Object.entries(t.questions).map(([k, q]) => [k, t.picks[k] ?? Object.keys(q.options)[0]]));

/** The whole request, in words the person can read and change. */
export function requestFor(t: Template, picks: Record<string, string>) {
  const chosen = Object.entries(t.questions).map(([k, q]) => q.options[picks[k]]?.[1]).filter(Boolean);
  const extra = t.group === "Games"
    ? [GAME_ALWAYS, picks.pace !== "calm" && "Playtest the real rules with realistic input mistakes and default assists. Report first-try clears and fix shortcuts or impossible sections."]
    : t.kind === "web" ? ["Design the main workflow from the first visit through a successful result. Include an empty state, validation, loading, retry and a way to undo or correct mistakes.",
      picks.who && picks.who !== "me" && "Use the built-in account workflow. Test sign-out, return visits and isolation between two accounts. Share only what the user explicitly allows."]
    : ALWAYS[t.kind] ? [ALWAYS[t.kind]]
    : ["Handle restarts, duplicate events, missing credentials, retries with backoff and clear health reports."];
  return [t.says, chosen.join("\n"), ...extra].filter(Boolean).join("\n\n");
}
/** Who may sign up follows from who it's for. */
export const accessFor = (picks: Record<string, string>) => (picks.who === "anyone" ? "open" : picks.who === "shared" ? "invite" : "");

export function findTemplates(words: string, group: string) {
  const w = words.toLowerCase().split(/\s+/).filter(Boolean);
  return TEMPLATES.filter((t) => (!group || t.group === group) && w.every((x) => `${t.name} ${t.group} ${t.about} ${t.says} ${Object.entries(t.picks).map(([k, v]) => t.questions[k].options[v][0]).join(" ")}`.toLowerCase().includes(x)));
}
