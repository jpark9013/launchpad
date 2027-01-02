// @ts-check
/** What scripts/market.mjs puts on the Marketplace's shelf, chosen and worded by hand. Change it here, then run that. */

/** Directories in the format Claude Code and Codex share: one file that lists many plugins. */
export const MARKETS = [
  ["anthropics/claude-plugins-official", ".claude-plugin/marketplace.json"], ["openai/plugins", ".agents/plugins/marketplace.json"], ["anthropics/knowledge-work-plugins", ".claude-plugin/marketplace.json"],
  ["matlab/matlab-agentic-toolkit", ".claude-plugin/marketplace.json"], ["matlab/simulink-agentic-toolkit", ".claude-plugin/marketplace.json"], ["microsoft/power-platform-skills", ".claude-plugin/marketplace.json"],
  ["wshobson/agents", ".claude-plugin/marketplace.json"], ["phuryn/pm-skills", ".claude-plugin/marketplace.json"],
];
/** Repos that are one plugin. */
export const SINGLE = {
  "gamedev-skills/awesome-gamedev-agent-skills": ["Game development", "Unity, Unreal, Godot, Roblox and web games: gameplay, art, sound and performance."],
  "jame581/GodotPrompter": ["Godot", "GDScript, scenes, signals, physics, shaders and exports for Godot 4."],
  "arjun988/blender-skills": ["Blender", "Modelling, materials, geometry nodes, animation, rendering and add-ons for Blender."],
  "obsidianmd/obsidian-skills": ["Obsidian", "Obsidian's own guide to its notes, canvases, bases and command line."],
  "K-Dense-AI/scientific-agent-skills": ["Scientific research", "Biology, chemistry, physics, statistics and the Python libraries for them."],
  "coreyhaines31/marketingskills": ["Marketing", "Copy, search, ads, launches, pricing and experiments."],
  "addyosmani/agent-skills": ["Engineering habits", "Specs, tests, reviews, performance and shipping, from Addy Osmani."],
  "timescale/pg-aiguide": ["Postgres guide", "Schemas, indexes, search and time series in Postgres, from Timescale."],
  "emilkowalski/skills": ["Interface motion", "Animation and detail in interfaces, from Emil Kowalski."],
  "pbakaus/impeccable": ["Impeccable", "A vocabulary for better looking interfaces: type, colour, layout and polish."],
  "0x0funky/agent-sprite-forge": ["Sprite Forge", "2D game art: pixel characters, sprite sheets and tiles."],
  "googleworkspace/cli": ["Google Workspace", "Gmail, Calendar, Drive, Docs and Sheets from the command line."],
};
/** Repos where each skill stands by itself. */
export const EACH = [["anthropics/skills", "skills"], ["openai/skills", "skills/.curated"]];
/** These only steer Claude Code or Codex themselves, or need a part of them that Launchpad doesn't have. */
export const NOT = /^(claude-code-setup|claude-md-management|hookify|ralph-loop|session-report|fakechat|imessage|telegram|discord|commit-commands|remember|receipts|plugin-eval|plugin-dev|postiz|project-artifact|explanatory-output-style|learning-output-style|cwc-makers|mcp-tunnels|claude-security|codex-security|plugin-creator|skill-installer|champion-kit|setup-agent-analytics|agent-teams|protect-mcp|signed-audit-trails|review-agent-governance|figma-.*|notion-.*|vercel-deploy|cloudflare-deploy|hatch-pet|migrate-to-codex|deja-vu|pensyve|ship-mate|block-no-verify|before-you-build|vanta-mcp-plugin|monday-crm|alloydb-omni|discernment-nudge|academy-guide|skill-forge-essentials|ai-firstify|qodo-standards|conductor|context-management|plugin-management|cowork-plugin-management)$/;

/** Programs for what people have on their computer, and hosted servers worth finding first. [id, name, about, category, where it's from] */
export const PICKS = /** @type {[string, string, string, string, {npm?: string, pypi?: string, args?: string[], tool?: string, by?: string, env?: Record<string, string>, home: string, note?: string, fields?: object[]}][]} */ ([
  ["matlab", "MATLAB", "MathWorks' own server: runs code, scripts and tests in your MATLAB and checks their style.", "Desktop apps and engines", { tool: "matlab", by: "MathWorks", args: ["--disable-telemetry=true"], home: "https://www.mathworks.com", note: "Needs MATLAB R2021a or newer on this computer. It's found by itself if it's in the Applications folder." }],
  ["blender", "Blender", "Builds and changes scenes in an open Blender.", "Desktop apps and engines", { pypi: "blender-mcp", home: "https://www.blender.org", note: "Blender needs the add-on from github.com/ahujasid/mcp-for-blender, switched on in its sidebar." }],
  ["unity-editor", "Unity Editor", "Scenes, objects, scripts and tests in an open Unity project.", "Desktop apps and engines", { pypi: "mcpforunityserver", home: "https://unity.com", note: "The project needs the MCP for Unity package from github.com/CoplayDev/unity-mcp." }],
  ["unreal-editor", "Unreal Editor", "Actors, blueprints, levels and materials in an open Unreal project.", "Desktop apps and engines", { npm: "unreal-engine-mcp-server", by: "ChiR24", home: "https://www.unrealengine.com", note: "The project needs the plugin from github.com/ChiR24/Unreal_mcp." }],
  ["godot", "Godot", "Opens the editor, runs the project and reads its errors.", "Desktop apps and engines", { npm: "@coding-solo/godot-mcp", home: "https://godotengine.org", note: "Needs Godot 4 on this computer." }],
  ["roblox-studio", "Roblox Studio", "Scripts, objects and properties in an open Roblox place.", "Desktop apps and engines", { npm: "robloxstudio-mcp", home: "https://www.roblox.com", note: "Studio needs the plugin from github.com/boshyxd/robloxstudio-mcp." }],
  ["photoshop", "Photoshop", "Layers, text, masks and export in an open Photoshop.", "Desktop apps and engines", { npm: "@alisaitteke/photoshop-mcp", home: "https://www.adobe.com" }],
  ["premiere-pro", "Premiere Pro", "Sequences, clips, effects and export in an open Premiere Pro.", "Desktop apps and engines", { npm: "premiere-pro-mcp", home: "https://www.adobe.com", note: "Premiere needs the panel from github.com/leancoderkavy/premiere-pro-mcp." }],
  ["after-effects", "After Effects", "Compositions, layers and keyframes in an open After Effects.", "Desktop apps and engines", { npm: "@kumoproductions/mcp-aftereffects", home: "https://www.adobe.com" }],
  ["ableton-live", "Ableton Live", "Tracks, clips, instruments and MIDI in an open Live set.", "Desktop apps and engines", { pypi: "ableton-mcp", home: "https://www.ableton.com", note: "Live needs the remote script from github.com/ahujasid/ableton-mcp." }],
  ["freecad", "FreeCAD", "Creates and edits parts in an open FreeCAD.", "Desktop apps and engines", { pypi: "freecad-mcp", home: "https://www.freecad.org", note: "FreeCAD needs the add-on from github.com/neka-nat/freecad-mcp." }],
  ["kicad", "KiCad", "Schematics, boards, rule checks and manufacturing files.", "Desktop apps and engines", { pypi: "kicad-mcp-pro", home: "https://www.kicad.org" }],
  ["openscad", "OpenSCAD", "Renders models from OpenSCAD code to pictures and STL.", "Desktop apps and engines", { npm: "openscad-mcp-server", home: "https://openscad.org" }],
  ["maya", "Maya", "Scenes, objects and scripts in an open Maya.", "Desktop apps and engines", { pypi: "maya-mcp", home: "https://www.autodesk.com" }],
  ["solidworks", "SolidWorks", "Parts, assemblies and drawings. Only on Windows.", "Desktop apps and engines", { pypi: "solidworks-mcp-python", home: "https://www.solidworks.com" }],
  ["comsol", "COMSOL", "Builds and solves models through COMSOL's Java interface.", "Desktop apps and engines", { pypi: "comsol-mcp", home: "https://www.comsol.com" }],
  ["stata", "Stata", "Runs Stata commands and reads the results.", "Desktop apps and engines", { pypi: "stata-mcp", home: "https://www.stata.com" }],
  ["qgis", "QGIS", "Makes, styles and renders maps.", "Desktop apps and engines", { pypi: "qgis-mcp", home: "https://qgis.org" }],
  ["gimp", "GIMP", "Inspects and edits GIMP 3 projects.", "Desktop apps and engines", { pypi: "gimp-mcp", home: "https://www.gimp.org" }],
  ["obs", "OBS Studio", "Scenes, sources, filters and recording in an open OBS.", "Desktop apps and engines", { pypi: "obs-mcp", by: "xDarkzx", home: "https://obsproject.com", note: "Turn on the WebSocket server in OBS under Tools first." }],
  ["comfyui", "ComfyUI", "Builds and runs image workflows on your own ComfyUI.", "Desktop apps and engines", { npm: "comfyui-mcp", home: "https://www.comfy.org" }],
  ["excel", "Excel files", "Reads, writes and formats workbooks without Excel.", "Planning and documents", { pypi: "excel-mcp-server", args: ["stdio"], home: "https://excel.cloud.microsoft" }],
  ["word", "Word files", "Creates and edits Word documents without Word.", "Planning and documents", { pypi: "office-word-mcp-server", home: "https://word.cloud.microsoft" }],
  ["powerpoint", "PowerPoint files", "Creates and edits slides without PowerPoint.", "Planning and documents", { pypi: "office-powerpoint-mcp-server", home: "https://powerpoint.cloud.microsoft" }],
  ["microsoft-365", "Microsoft 365", "Outlook, OneDrive, Teams, Excel and To Do.", "Planning and documents", { npm: "@softeria/ms-365-mcp-server", home: "https://www.microsoft.com" }],
  ["obsidian", "Obsidian", "Reads, searches and edits the notes in a vault.", "Planning and documents", { npm: "obsidian-mcp-server", home: "https://obsidian.md", note: "Obsidian needs the Local REST API plugin, which shows the key.", fields: [{ key: "OBSIDIAN_API_KEY", name: "Key from the Local REST API plugin", secret: true }] }],
  ["anki", "Anki", "Decks, cards and reviews in an open Anki.", "Everyday", { npm: "@ankimcp/anki-mcp-server", args: ["--stdio"], home: "https://apps.ankiweb.net", note: "Anki needs the AnkiConnect add-on." }],
  ["zotero", "Zotero", "Searches your library, its notes and papers.", "Research and science", { pypi: "zotero-mcp-server", args: ["--from", "{package}", "zotero-mcp", "serve"], env: { ZOTERO_LOCAL: "true" }, home: "https://www.zotero.org", note: "Zotero has to be open, with access for other programs allowed in its advanced settings." }],
  ["jupyter", "Jupyter", "Reads, writes and runs notebooks on your Jupyter server.", "Research and science", { pypi: "jupyter-mcp-server", home: "https://jupyter.org", fields: [{ key: "JUPYTER_URL", name: "Address, such as http://localhost:8888" }, { key: "JUPYTER_TOKEN", name: "Token", secret: true }] }],
  ["arxiv", "arXiv", "Finds papers and reads them.", "Research and science", { pypi: "arxiv-mcp-server", home: "https://arxiv.org" }],
  ["applescript", "Mac automation", "Runs AppleScript and JavaScript in any Mac app that can be scripted.", "Desktop apps and engines", { npm: "@steipete/macos-automator-mcp", home: "https://www.apple.com", note: "macOS asks before it may control each app." }],
  ["desktop-commander", "Desktop Commander", "Files, searches and long-running commands on this computer.", "Desktop apps and engines", { npm: "@wonderwhy-er/desktop-commander", home: "https://desktopcommander.app", note: "It can change any file you can, outside Launchpad's sandbox." }],
  ["xcode", "Xcode builds", "Builds, runs and tests iPhone and Mac apps.", "Coding", { npm: "xcodebuildmcp", args: ["mcp"], home: "https://www.xcodebuildmcp.com", note: "Needs Xcode." }],
  ["mobile", "Phones and simulators", "Drives iPhone and Android apps: taps, types and looks.", "Testing and monitoring", { npm: "@mobilenext/mobile-mcp", home: "https://mobilenexthq.com" }],
  ["chrome-devtools", "Chrome DevTools", "Performance traces, network and console of a page in Chrome.", "Testing and monitoring", { npm: "chrome-devtools-mcp", args: ["--isolated", "--headless"], home: "https://developer.chrome.com" }],
  ["firefox-devtools", "Firefox DevTools", "Opens and inspects pages in Firefox.", "Testing and monitoring", { npm: "@mozilla/firefox-devtools-mcp", home: "https://www.firefox.com" }],
  ["drawio", "draw.io", "Opens and edits diagrams in draw.io.", "Design and media", { npm: "@drawio/mcp", home: "https://www.drawio.com" }],
  ["charts", "AntV charts", "Turns data into more than 25 kinds of chart.", "Design and media", { npm: "@antv/mcp-server-chart", home: "https://antv.antgroup.com" }],
  ["shadcn", "shadcn/ui", "Finds and adds interface components.", "Coding", { npm: "shadcn", args: ["mcp"], home: "https://ui.shadcn.com" }],
  ["filesystem", "A folder of yours", "Reads and writes files in one folder you choose.", "Everyday", { npm: "@modelcontextprotocol/server-filesystem", args: ["{FOLDER}"], home: "https://modelcontextprotocol.io", fields: [{ key: "FOLDER", name: "Folder, such as /Users/you/Documents", where: "arg" }] }],
  ["memory", "Memory", "Keeps facts between requests in a small graph on this computer.", "Everyday", { npm: "@modelcontextprotocol/server-memory", home: "https://modelcontextprotocol.io" }],
  ["thinking", "Step-by-step thinking", "Breaks a hard problem into steps that can be revised.", "Everyday", { npm: "@modelcontextprotocol/server-sequential-thinking", home: "https://modelcontextprotocol.io" }],
  ["fetch", "Fetch", "Gets a web page as Markdown.", "Research and science", { pypi: "mcp-server-fetch", home: "https://modelcontextprotocol.io" }],
  ["time", "Time zones", "The time anywhere, and what it is elsewhere.", "Everyday", { pypi: "mcp-server-time", home: "https://modelcontextprotocol.io" }],
  ["markitdown", "MarkItDown", "Turns PDF, Office files, pictures and sound into Markdown.", "Planning and documents", { pypi: "markitdown-mcp", home: "https://www.microsoft.com" }],
  ["duckduckgo", "DuckDuckGo", "Searches the web without a key.", "Research and science", { pypi: "duckduckgo-mcp-server", home: "https://duckduckgo.com" }],
  ["database", "Any SQL database", "Looks through and queries Postgres, MySQL, SQL Server, MariaDB or SQLite.", "Data and databases", { npm: "@bytebase/dbhub", args: ["--transport", "stdio"], home: "https://www.bytebase.com", fields: [{ key: "DSN", name: "Connection address, such as postgres://…", secret: true }] }],
  ["mongodb", "MongoDB", "Collections, queries and indexes.", "Data and databases", { npm: "mongodb-mcp-server", home: "https://www.mongodb.com", fields: [{ key: "MDB_MCP_CONNECTION_STRING", name: "Connection string", secret: true }] }],
  ["kubernetes", "Kubernetes", "Looks at and changes what runs in a cluster.", "Cloud and hosting", { npm: "kubernetes-mcp-server", home: "https://kubernetes.io" }],
  ["airbnb", "Airbnb", "Searches places to stay, with prices and details.", "Everyday", { npm: "@openbnb/mcp-server-airbnb", home: "https://www.airbnb.com" }],
  ["flightradar24", "Flightradar24", "Flights in the air now, and where they've been.", "Everyday", { npm: "@flightradar24/fr24api-mcp", home: "https://www.flightradar24.com", fields: [{ key: "FR24_API_KEY", name: "API key", secret: true }] }],
  ["brave-search", "Brave Search", "Searches the web, news, pictures and places.", "Research and science", { npm: "@brave/brave-search-mcp-server", home: "https://brave.com", fields: [{ key: "BRAVE_API_KEY", name: "API key", secret: true }] }],
  ["perplexity", "Perplexity", "Answers from the web with sources.", "Research and science", { npm: "@perplexity-ai/mcp-server", home: "https://www.perplexity.ai", fields: [{ key: "PERPLEXITY_API_KEY", name: "API key", secret: true }] }],
  ["pubmed", "PubMed", "Searches medical papers and reads their summaries.", "Research and science", { npm: "@cyanheads/pubmed-mcp-server", home: "https://pubmed.ncbi.nlm.nih.gov" }],
  ["clinical-trials", "Clinical trials", "Searches ClinicalTrials.gov.", "Research and science", { npm: "clinicaltrialsgov-mcp-server", home: "https://clinicaltrials.gov" }],
  ["sec-filings", "SEC filings", "Company filings and figures from EDGAR.", "Money", { npm: "@cyanheads/secedgar-mcp-server", home: "https://www.sec.gov" }],
  ["browserstack", "BrowserStack", "Tests on real phones and browsers.", "Testing and monitoring", { npm: "@browserstack/mcp-server", home: "https://www.browserstack.com", fields: [{ key: "BROWSERSTACK_USERNAME", name: "User name" }, { key: "BROWSERSTACK_ACCESS_KEY", name: "Access key", secret: true }] }],
  ["nx", "Nx", "Understands the projects in an Nx workspace.", "Coding", { npm: "nx-mcp", home: "https://nx.dev" }],
  ["eslint", "ESLint", "Checks files with ESLint and explains its rules.", "Coding", { npm: "@eslint/mcp", home: "https://eslint.org" }],
  ["tauri", "Tauri", "Looks into and drives a running Tauri app.", "Coding", { npm: "@hypothesi/tauri-mcp-server", home: "https://tauri.app" }],
]);
/**
 * Servers that plugins bring or the official registry lists, by the name they have there: our id, name, category and words,
 * and what has to be typed in. What isn't here is left to the search.
 */
export const SHELF = `
Adobe|adobe|Adobe Creative Cloud|G|Edits pictures, video and designs with Adobe's tools.
aikido-mcp|aikido|Aikido|S|Scans code for security problems and leaked secrets.
airwallex-agentos|airwallex|Airwallex|M|Accounts, transfers, cards and invoices in many currencies.
aiven|aiven|Aiven|B|Managed Postgres, Kafka, OpenSearch and ClickHouse.
aws-mcp|aws|AWS|H|Every AWS service through Amazon's own server.||Needs AWS sign-in details on this computer, as the aws command uses them.
awsknowledge|aws-docs|AWS documentation|H|Amazon's guides, API references and architecture advice.
aws-serverless-mcp|aws-serverless|AWS Serverless|H|Builds and deploys Lambda functions and APIs with SAM.||Needs AWS sign-in details on this computer.
aws-transform-mcp|aws-transform|AWS Transform|H|Moves older code and systems to AWS.||Needs AWS sign-in details on this computer.
awsiac|aws-infrastructure|AWS infrastructure|H|Checks CloudFormation and CDK, and explains failed deployments.
awspricing|aws-pricing|AWS pricing|H|What AWS services cost.||Needs AWS sign-in details on this computer.
aurora-dsql|aurora-dsql|Aurora DSQL|B|Queries and schemas in Amazon Aurora DSQL.||Needs AWS sign-in details on this computer.
amplitude|amplitude|Amplitude|B|Charts, funnels, cohorts and experiments from your product analytics.
graphos-tools|apollo-graphql|Apollo GraphQL|K|Apollo's documentation and GraphQL schema guidance.
appwrite|appwrite|Appwrite|H|Databases, accounts, files and functions on Appwrite.
apollo|apollo-io|Apollo.io|C|Finds companies and people to sell to, and runs sequences.
atlan|atlan|Atlan|B|Finds data, its owners and where it came from.
azure|azure|Azure|H|Storage, databases, monitoring and more on Microsoft Azure.||Sign in first with the az command or Visual Studio Code.
bigquery|bigquery|BigQuery|B|Runs queries and looks through datasets in Google BigQuery.|BIGQUERY_PROJECT=Google Cloud project|Sign in first with gcloud auth application-default login.
browser-use|browser-use|Browser Use|T|Operates a real browser: clicks, types and reads pages.
catalyst-by-zoho|zoho-catalyst|Zoho Catalyst|H|Functions, data and hosting on Zoho Catalyst.
cds-mcp|sap-cds|SAP CAP|K|Models and documentation for SAP's Cloud Application Programming Model.
circle|circle|Circle|M|Code and guidance for USDC payments and wallets.
circleback|circleback|Circleback|C|Searches meetings, notes, emails and action items.
clickhouse|clickhouse|ClickHouse|B|Queries and services on ClickHouse Cloud.
cloud-sql-postgres|cloud-sql-postgres|Cloud SQL for Postgres|B|Queries a Postgres database on Google Cloud.|CLOUD_SQL_POSTGRES_PROJECT=Google Cloud project,CLOUD_SQL_POSTGRES_REGION=Region,CLOUD_SQL_POSTGRES_INSTANCE=Instance,CLOUD_SQL_POSTGRES_DATABASE=Database,CLOUD_SQL_POSTGRES_USER=User name,CLOUD_SQL_POSTGRES_PASSWORD=Password|Sign in first with gcloud auth application-default login.
cloud-sql-mysql|cloud-sql-mysql|Cloud SQL for MySQL|B|Queries a MySQL database on Google Cloud.|CLOUD_SQL_MYSQL_PROJECT=Google Cloud project,CLOUD_SQL_MYSQL_REGION=Region,CLOUD_SQL_MYSQL_INSTANCE=Instance,CLOUD_SQL_MYSQL_DATABASE=Database,CLOUD_SQL_MYSQL_USER=User name,CLOUD_SQL_MYSQL_PASSWORD=Password|Sign in first with gcloud auth application-default login.
cloud-sql-mssql|cloud-sql-server|Cloud SQL for SQL Server|B|Queries a SQL Server database on Google Cloud.|CLOUD_SQL_MSSQL_PROJECT=Google Cloud project,CLOUD_SQL_MSSQL_REGION=Region,CLOUD_SQL_MSSQL_INSTANCE=Instance,CLOUD_SQL_MSSQL_DATABASE=Database,CLOUD_SQL_MSSQL_USER=User name,CLOUD_SQL_MSSQL_PASSWORD=Password|Sign in first with gcloud auth application-default login.
alloydb-postgres|alloydb|AlloyDB|B|Queries a Google AlloyDB database.|ALLOYDB_POSTGRES_PROJECT=Google Cloud project,ALLOYDB_POSTGRES_REGION=Region,ALLOYDB_POSTGRES_CLUSTER=Cluster,ALLOYDB_POSTGRES_INSTANCE=Instance,ALLOYDB_POSTGRES_DATABASE=Database,ALLOYDB_POSTGRES_USER=User name,ALLOYDB_POSTGRES_PASSWORD=Password|Sign in first with gcloud auth application-default login.
spanner|spanner|Spanner|B|Queries and schemas in Google Spanner.|SPANNER_PROJECT=Google Cloud project,SPANNER_INSTANCE=Instance,SPANNER_DATABASE=Database|Sign in first with gcloud auth application-default login.
firestore|firestore|Firestore|B|Documents, collections and rules in Google Firestore.|FIRESTORE_PROJECT=Google Cloud project|Sign in first with gcloud auth application-default login.
dataproc|dataproc|Dataproc|B|Spark clusters and jobs on Google Cloud.|DATAPROC_PROJECT=Google Cloud project,DATAPROC_REGION=Region|Sign in first with gcloud auth application-default login.
cloud-storage|google-cloud-storage|Google Cloud Storage|H|Buckets and files on Google Cloud.|CLOUD_STORAGE_PROJECT=Google Cloud project|Sign in first with gcloud auth application-default login.
dataplex|google-data-catalog|Google data catalog|B|Finds and describes data across Google Cloud.|DATAPLEX_PROJECT=Google Cloud project|Sign in first with gcloud auth application-default login.
looker|looker|Looker|B|Explores, looks and dashboards in Looker.|LOOKER_BASE_URL=Address of your Looker,LOOKER_CLIENT_ID=Client ID,LOOKER_CLIENT_SECRET=Client secret
oracledb|oracle|Oracle Database|B|Queries an Oracle database.|ORACLE_CONNECTION_STRING=Host and service such as localhost:1521/XEPDB1,ORACLE_USERNAME=User name,ORACLE_PASSWORD=Password
cloudflare|cloudflare|Cloudflare|H|Workers, storage, DNS and security on Cloudflare.
cloudinary-asset-mgmt|cloudinary|Cloudinary|G|Uploads, finds and changes pictures and video.
CodSpeed|codspeed|CodSpeed|T|Benchmarks, and what made code slower.
confidence-flags|confidence|Confidence|T|Feature flags and experiments from Spotify.
firebase|firebase|Firebase|H|Firestore, sign-in, hosting and rules in Firebase.||Sign in first with npx firebase-tools login.
claude_app_mcp|dropbox|Dropbox|P|Finds, reads and shares files in Dropbox.
exa|exa|Exa|R|Searches the web, companies and code.
expo|expo|Expo|K|Documentation, builds and updates for Expo phone apps.
github|github|GitHub|K|Issues, pull requests, code search and Actions on GitHub.|Authorization=Personal access token from github.com/settings/tokens
gitlab|gitlab|GitLab|K|Issues, merge requests and pipelines on GitLab.
firecrawl|firecrawl|Firecrawl|R|Turns web pages and whole sites into clean text.
fullstory|fullstory|Fullstory|B|Session replays and where people get stuck.
gc-ai|gc-ai|GC AI|R|Legal research and contract review.
gitkraken|gitkraken|GitKraken|K|Git, issues and pull requests across services.
govtribe|govtribe|GovTribe|R|US government contracts, grants and agencies.
grafana-cloud|grafana|Grafana Cloud|T|Dashboards, metrics, logs and alerts.
greptile|greptile|Greptile|K|Reviews code with knowledge of the whole repository.
honeycomb|honeycomb|Honeycomb|T|Traces, queries and slow requests.
hostinger|hostinger|Hostinger|H|Websites, domains, DNS and servers on Hostinger.
huggingface-skills|hugging-face|Hugging Face|R|Models, datasets, papers and Spaces.
hunter|hunter|Hunter|C|Finds and checks work email addresses.
incident_io|incident-io|incident.io|T|Incidents, on-call and follow-ups.
linear|linear|Linear|P|Issues, projects and documents in Linear.
intercom|intercom|Intercom|C|Customer conversations and help articles.
Leadfeeder|leadfeeder|Leadfeeder|C|Which companies visit your website.
legalzoom|legalzoom|LegalZoom|R|Company formation, documents and attorneys.
linqalpha|linq-alpha|Linq Alpha|M|Research on listed companies for investors.
logrocket|logrocket|LogRocket|T|Session replays, errors and user problems.
lovable|lovable|Lovable|H|Builds and edits projects on Lovable.
lusha|lusha|Lusha|C|Contact details for people and companies.
mapbox|mapbox|Mapbox|E|Places, routes, travel times and map pictures.
mapbox-devkit|mapbox-devkit|Mapbox for developers|K|Map styles, tokens and previews for apps that use Mapbox.
mcp|mercado-pago|Mercado Pago|M|Payments in Latin America: setup, checks and documentation.
microsoft-learn|microsoft-learn|Microsoft Learn|K|Microsoft's official documentation and code samples.
temporal-docs|temporal-docs|Temporal docs|K|Documentation for long-running workflows on Temporal.
Mintlify Admin|mintlify|Mintlify|K|Edits and publishes documentation sites on Mintlify.
miro|miro|Miro|G|Reads and draws on Miro boards.
monday|monday|monday.com|P|Boards, items, dashboards and forms.
neon|neon|Neon|B|Postgres projects, branches and queries on Neon.
netlify|netlify|Netlify|H|Sites, deploys and settings on Netlify.
newrelic|new-relic|New Relic|T|Performance, errors, logs and alerts.
nimble|nimble|Nimble|R|Live data from websites and search engines.
pagerduty|pagerduty|PagerDuty|T|Incidents, schedules and who's on call.|Authorization=User API token
pendo-external|pendo|Pendo|B|How people use your product, and in-app guides.
paypal|paypal|PayPal|M|Invoices, orders, refunds and subscriptions.
planetscale|planetscale|PlanetScale|B|MySQL and Postgres databases, branches and slow queries.
posthog|posthog|PostHog|B|Analytics, feature flags, experiments and errors.
postman-mcp|postman|Postman|T|API collections, tests, mocks and documentation.
Prisma-Remote|prisma|Prisma Postgres|B|Creates and manages Prisma Postgres databases.
Prisma-Local|prisma-local|Prisma migrations|B|Migrations and Studio for a project that uses Prisma.
RevenueCat|revenuecat|RevenueCat|M|In-app purchases, products, entitlements and offerings.
qt-docs|qt-docs|Qt documentation|K|Searches the documentation of the Qt framework.
resend|resend|Resend|C|Sends email, and manages domains and contacts.
rootly|rootly|Rootly|T|Incidents, on-call and what was learned.
Sanity|sanity|Sanity|P|Content, schemas and queries in Sanity.
runway-dev|runway|Runway|G|Generates video and pictures with Runway.
hana-cli|sap-hana|SAP HANA|B|Databases and schemas in SAP HANA.
mdk-mcp|sap-mobile|SAP mobile kit|K|Builds apps with SAP's Mobile Development Kit.
sentry|sentry|Sentry|T|Errors, traces and releases, and what caused them.
shippo-mcp|shippo|Shippo|C|Shipping rates, labels and tracking.
sonatype-guide|sonatype|Sonatype Guide|S|Safe versions and known holes in open-source packages.|Authorization=Token from guide.sonatype.com
synthflow-docs|synthflow-docs|Synthflow docs|C|Documentation for voice agents on Synthflow.
ui5-mcp-server|sapui5|SAPUI5|K|Interfaces with UI5: guidelines, checks and API reference.
valtown|val-town|Val Town|H|Writes and runs small TypeScript programs on Val Town.
vanta-us|vanta|Vanta|S|Compliance tests, controls and risks. For accounts in the US.
vanta-eu|vanta-eu|Vanta (EU)|S|Compliance tests, controls and risks. For accounts in the EU.
windsor-ai|windsor|Windsor.ai|B|Marketing and sales figures from more than 300 sources.
wix-mcp|wix|Wix|H|Sites, stores and bookings on Wix.
you|you-com|You.com|R|Web search and research with sources.
zoominfo|zoominfo|ZoomInfo|C|Companies, contacts and buying signals.
wingspan|wingspan|Wingspan|M|Contractors, their payments and tax forms.
granola|granola|Granola|C|Notes and transcripts of your meetings.
supabase|supabase|Supabase|B|Databases, sign-in, storage and functions on Supabase.
datadog|datadog|Datadog|T|Logs, metrics, traces, monitors and incidents.
clickup|clickup|ClickUp|P|Tasks, docs, time and chat in ClickUp.
consensus|consensus|Consensus|R|Answers from peer-reviewed papers.
higgsfield|higgsfield|Higgsfield|G|Generates pictures and video with many models.
guru|guru|Guru|P|Answers from your company's knowledge in Guru.
salesforce|salesforce|Salesforce|C|Accounts, opportunities and reports in Salesforce.
close|close|Close|C|Leads, calls and deals in Close.
clay|clay|Clay|C|Finds and enriches companies and contacts.
outreach|outreach|Outreach|C|Sequences, calls and deals in Outreach.
similarweb|similarweb|Similarweb|B|Traffic, keywords and rivals of any website.
gong|gong|Gong|C|Sales calls, and what was said in them.
otter-ai|otter|Otter|C|Searches transcripts of your meetings.
calendly|calendly|Calendly|P|Event types, free times and bookings.
hex|hex|Hex|B|Questions and notebooks on your company's data.
egnyte|egnyte|Egnyte|P|Finds and reads files in Egnyte.
ahrefs|ahrefs|Ahrefs|C|Search rankings, backlinks and rivals.
klaviyo|klaviyo|Klaviyo|C|Email and text campaigns, flows and profiles.
supermetrics|supermetrics|Supermetrics|B|Marketing figures from ads, search and social.
biorender|biorender|BioRender|G|Scientific figures, icons and templates.
synapse|synapse|Synapse|R|Shared research data from Sage Bionetworks.
wiley|wiley|Wiley Scholar Gateway|R|Peer-reviewed papers from Wiley.
ot|open-targets|Open Targets|R|Genes, diseases and drugs, and how they're linked.
common-room|common-room|Common Room|C|Signals from your community and customers.
emergent|emergent|Emergent|H|Builds apps on Emergent.
expensify|expensify|Expensify|M|Expenses, receipts and reports.
gusto|gusto|Gusto|M|Payroll, people and time off.
intuit-mailchimp|mailchimp|Mailchimp|C|Campaigns, audiences and reports.
ramp|ramp|Ramp|M|Company cards, spending and bills.
ringex-chat|ringcentral|RingCentral|C|Team messages in RingCentral.
square|square|Square|M|Payments, orders, products and customers.
tiktok|tiktok-ads|TikTok ads|C|Ad campaigns and their results on TikTok.
trello|trello|Trello|P|Boards, lists and cards.
zoho-books|zoho-books|Zoho Books|M|Invoices, bills and accounts in Zoho Books.
zoho-crm|zoho-crm|Zoho CRM|C|Leads, deals and contacts in Zoho.
zoho-desk|zoho-desk|Zoho Desk|C|Support tickets in Zoho Desk.
zoho-projects|zoho-projects|Zoho Projects|P|Projects, tasks and time in Zoho.
pdf|pdf|PDF viewer|P|Opens, marks up and fills in PDF files.
adspirer|adspirer|Adspirer|C|Google, Meta, LinkedIn and TikTok ads in one place.
daloopa|daloopa|Daloopa|M|Checked financial figures of listed companies.
lseg|lseg|LSEG|M|Market data: bonds, currencies, options and rates.
spglobal|sp-global|S&P Global|M|Company financials, estimates and earnings calls.
grasp|grasp|Grasp|M|Market and company research for advisers.
tinyfish|tinyfish|TinyFish|R|Agents that work through websites and bring back data.
maven-bio|maven-bio|Maven Bio|R|Drugs, trials, companies and deals in biotech.
addepar|addepar|Addepar|M|Portfolios and performance for wealth managers.
factset|factset|FactSet|M|Company, market and estimate data.
morningstar|morningstar|Morningstar|M|Funds, stocks and ratings.
icapital|icapital|iCapital|M|Alternative investments for advisers.
msci|msci|MSCI|M|Index, risk and sustainability data.
com.ifttt/mcp|ifttt|IFTTT|E|Applets that connect more than a thousand services.
com.make/mcp-server|make|Make|E|Scenarios that connect apps, run from a request.
com.jotform/mcp|jotform|Jotform|P|Creates forms and reads what was sent in.
com.typeform/typeform|typeform|Typeform|P|Creates forms and reads the answers.
com.deepl/deepl|deepl|DeepL|E|Translates and rewords text.
com.apify/apify-mcp-server|apify|Apify|R|Thousands of ready-made scrapers for websites.
com.mux/mcp|mux|Mux|G|Video hosting, streaming and its statistics.
com.evernote/mcp|evernote|Evernote|P|Finds and edits notes in Evernote.
net.todoist/mcp|todoist|Todoist|P|Tasks, projects and due dates in Todoist.
ai.fireflies/fireflies|fireflies|Fireflies|C|Transcripts, summaries and tasks from meetings.
app.lucid.mcp/lucid|lucid|Lucid|G|Diagrams in Lucidchart and boards in Lucidspark.
com.whimsical/mcp|whimsical|Whimsical|G|Flowcharts, wireframes, mind maps and docs.
com.pandadoc.mcp/mcp|pandadoc|PandaDoc|P|Proposals, contracts and signatures.
io.fly/fly-mcp|fly|Fly.io|H|Apps, machines and logs on Fly.io.
com.digitalocean/mcp|digitalocean|DigitalOcean|H|Apps, servers and databases on DigitalOcean.
com.clerk/mcp|clerk|Clerk|S|Sign-in for apps: code and guidance.
com.workos/mcp|workos|WorkOS|S|Company sign-in, directories and permissions.
org.typesense/typesense-cloud|typesense|Typesense|B|Fast search for a site or app.
ai.scite/mcp|scite|Scite|R|Whether later papers support or dispute a claim.
com.pagespool/game-builder-for-godot|pagespool-godot|Pagespool for Godot|D|Plays a Godot project, shows its errors and makes 3D models.
com.pagespool/inkscape|inkscape|Inkscape|D|Vector drawings in Inkscape, from Pagespool.
com.gitlab/mcp|gitlab|GitLab|K|Issues, merge requests and pipelines on GitLab.
`.trim().split("\n").map((l) => l.split("|"));
export const LETTERS = { D: "Desktop apps and engines", S: "Security", M: "Money", R: "Research and science", T: "Testing and monitoring", B: "Data and databases", G: "Design and media", C: "Messages and sales", H: "Cloud and hosting", P: "Planning and documents", E: "Everyday", K: "Coding" };

/** In this order, the first that fits. */
export const CATEGORIES = /** @type {[string, RegExp][]} */ ([
  ["Desktop apps and engines", /\b(unity|unreal|godot|roblox|blender|matlab|simulink|photoshop|premiere|after effects|ableton|autocad|fusion 360|freecad|solidworks|kicad|maya|houdini|game dev\w*|game studio|xcode|macos apps|ios apps|android apps|qt|comsol|power ?platform|power apps|canvas apps|model apps)\b/i],
  ["Security", /\b(security|vulnerabilit\w+|secrets?|threat\w*|siem|compliance|soc ?2|firewall|zero trust|pentest\w*|identity|authentication|auth0|supply chain risk|sast|appsec)\b/i],
  ["Money", /\b(payments?|banking|invoic\w+|accounting|financ\w+|invest\w+|equity|billing|tax|cap table|trading|stocks?|treasury|quickbooks|stablecoin|crypto|blockchain|web3|advisor)\b/i],
  ["Research and science", /\b(scien\w+|research|biolog\w*|genom\w+|protein\w*|chem\w+|clinical|medical|health\w*|papers?|academic|literature|math\w*|proofs?|bio\w*|ngs|legal|law|contracts?|encyclop\w+|web search|search engine)\b/i],
  ["Testing and monitoring", /\b(monitor\w*|observability|tracing|incidents?|on-?call|testing|tests|qa|error tracking|logs?|metrics|telemetry|alerts?|performance testing|benchmark\w*|feature flags?|experimentation)\b/i],
  ["Data and databases", /\b(databases?|sql|postgres\w*|mysql|mongodb|redis|warehouse|etl|data (engineering|pipelines?|platform|catalog|analytics|analysis|science)|analytics|vector|bigquery|spark|dashboards?|bi|dbt|lakehouse|spreadsheets?|machine learning|ml(ops)?)\b/i],
  ["Design and media", /\b(design\w*|figma|images?|video\w*|audio|voice|music|speech|animation\w*|motion|creative|brand\w*|art|sprites?|3d|diagrams?|slides?|illustrat\w+|typography|ui|ux)\b/i],
  ["Messages and sales", /\b(sales|crm|marketing|seo|ads|campaigns?|customers?|support tickets?|leads?|prospect\w*|e-?commerce|store|shop\w*|sellers?|email|sms|chat|messag\w+|meetings?|calls?|community|social)\b/i],
  ["Cloud and hosting", /\b(cloud|aws|azure|gcp|google cloud|deploy\w*|hosting|hosted|kubernetes|docker|terraform|infrastructure|serverless|edge|devops|ci\/?cd|websites?|domains?|site builder)\b/i],
  ["Planning and documents", /\b(documents?|docs|notes?|wiki|tasks?|projects?|calendar|planning|roadmaps?|product manage\w+|issues?|pdf|word|powerpoint|excel|office|files?|workspace|productivity|forms?|signatures?|hr|recruit\w+|operations)\b/i],
  ["Everyday", /\b(travel|flights?|hotels?|weather|recipes?|maps?|location|places|learn(ing)?|courses?|education|smart home|spotify|books?|news)\b/i],
  ["Coding", /./],
]);
/** Icons for what Launchpad sets up itself. */
export const SERVICES = { vercel: "https://vercel.com", fly: "https://fly.io", neon: "https://neon.com", google: "https://www.google.com", discord: "https://discord.com", mail: "https://mail.google.com" };
/** What the directories call their groups, where that's enough to go by. */
export const KINDS = { security: "S", design: "G", creativity: "G", creative: "G", database: "B", data: "B", monitoring: "T", testing: "T", quality: "T", performance: "T", deployment: "H", infrastructure: "H", finance: "M", payments: "M", blockchain: "M", marketing: "C", communication: "C", math: "R", location: "E", learning: "E", gaming: "D", languages: "K", documentation: "P", "product-management": "P", "scientific research": "R" };
/** And the ones whose words would file them wrong. */
export const PLACED = [
  ["D", "ai-and-statistics physical-modeling matlab-core computational-finance computational-biology aerospace automotive control-systems image-processing-and-computer-vision math-and-optimization model-based-design-core model-based-system-engineering radar signal-processing rf-and-mixed-signal robotics-and-autonomous-systems wireless-communications streaming-skills-plugin reporting-and-database-access real-time-simulation-and-testing verification-validation-and-test test-and-measurement code-generation code-verification parallel-computing qt-development winui-app reverse-engineering hyperframes sprite-forge desktop-commander"],
  ["K", "expo atomic-agents backend-development chatgpt-apps frontend-mobile-development mcp-builder mcp-server-dev mcp-apps playground togetherai-skills ai-plugins aspnet-core coderabbit developer-essentials shell-scripting sourcegraph salesforce-development build-web-apps framework-migration gh-address-comments cli-creator ui5 ui5-typescript-conversion microsoft-docs openai-docs engineering engineering-habits gh-fix-ci skill-creator define-goal mattpocock-skills llm-application-dev vsql-extension-builder ai-firstify amd-skills nvidia nvidia-skills stripe superpowers forge-skills documentation-generation postman sap-ux-fiori-tools resend workos code-apps-preview canvas-apps model-apps power-apps-mobile-extension mobile-app pcf build-ios-apps build-macos-apps test-android-apps servicenow-sdk netsuite-suitecloud crowdstrike-falcon-foundry"],
  ["G", "impeccable interface-motion design magicpath frontend-design chatcut cloudinary miro remotion higgsfield"],
  ["T", "playwright playwright-interactive noibu stackhawk-hawkscan dynatrace honeycomb newrelic grafana-assistant grafana-cloud-mcp sentry-cli webapp-testing chrome-devtools-mcp screenshot codspeed"],
  ["S", "crowdstrike-falcon-fusion"],
  ["H", "hostinger cloudflare cloudflare-deploy fastly-agent-toolkit netlify-skills netlify-deploy render railway vercel render-deploy valtown wix temporal buildkite firebase base44 emergent teamcity-cli circleci mergify google-cloud-storage agentforce-adlc"],
  ["B", "supabase clickhouse clickhouse-best-practices duckdb-skills zilliz qdrant-skills snowflake-cortex-code rill pixeltable process-intelligence mixpanel-headless datarobot-agent-skills datahub-skills postgres-guide preset-cli-skills windsor-ai growthbook posthog amplitude deja-vu informatica-for-claude-platform azure-cosmos-db-assistant idmp-plugin fiftyone huggingface-skills llm-finetuning jupyter-notebook"],
  ["R", "scientific-research firecrawl brightdata-plugin zyte-web-data tavily nimble tinyfish hr-legal-compliance dominodatalab"],
  ["C", "apollo twilio-developer-kit common-room clay customer-support internal-comms slack slack-by-salesforce synthflow brand-voice zocks-advisor leadfeeder wix-store hermes-tweet"],
  ["M", "chronograph-gp chronograph-lp rc revenuecat mercadopago stripe-payments pigment carta-crm netsuite-ai-companion"],
  ["P", "airtable notion productivity operations small-business human-resources enterprise-search google-workspace obsidian monday-com slides pptx pptx-deck-creation speech transcribe google-drive power-automate power-pages zapier product-tracking-skills superself canvas-design-docs yeet academy-guide learn-with-coursera"],
  ["E", "amazon-location-service mapbox save-to-spotify discernment-nudge"],
];
/** Shown before the rest, and looked for in a request for a new app. */
export const FIRST = {
  plugins: "frontend-design superpowers unity unreal-engine-skills-for-claude-code godot blender matlab-core game-development simulink-modeling pdf docx xlsx pptx figma impeccable remotion google-workspace obsidian stripe supabase vercel shopify-ai-toolkit expo build-ios-apps qt-development-skills engineering-habits postgres-guide scientific-research marketing webapp-testing skill-creator mcp-builder".split(" "),
  mcps: "github context7 playwright notion linear atlassian matlab blender unity-editor unreal-editor godot photoshop ableton-live applescript figma canva stripe supabase cloudflare sentry slack microsoft-365 obsidian excel filesystem hugging-face exa chrome-devtools zapier database".split(" "),
};
/** Our own words and a better picture for plugins many people will see first: id|site with the logo|words. */
export const SAID = `
frontend-design|claude.com|Interfaces with a look of their own, and care in type, colour and layout.
superpowers||Plans first, tests first, and debugs step by step.
unity||Unity's own guide to scenes, scripts, builds, ads and multiplayer.
unreal-engine-skills-for-claude-code||Epic's own guide to working in Unreal Editor: actors, blueprints, levels and materials.
godot|godotengine.org|
blender|blender.org|
matlab-core||Writes, checks and debugs MATLAB code, and reads MathWorks' documentation.
game-development|gamedeveloper.com|Unity scripts, Godot scenes and Minecraft server plugins.
simulink-modeling||Builds, edits and explains Simulink models.
pdf|acrobat.adobe.com|Reads, makes, merges, splits, signs and fills in PDF files.
docx|word.cloud.microsoft|Writes and edits Word files, with styles, tables and tracked changes.
xlsx|excel.cloud.microsoft|Builds and repairs workbooks, with formulas that work.
pptx|powerpoint.cloud.microsoft|Makes and edits slide decks.
figma||Turns Figma designs into code, and code back into designs.
remotion||Makes videos out of React code.
google-workspace|workspace.google.com|
obsidian|obsidian.md|
stripe||Payments, subscriptions and webhooks the way Stripe recommends.
supabase||Databases, sign-in, storage and security rules on Supabase.
vercel||Builds, deploys and tunes sites on Vercel.
shopify-ai-toolkit||Themes, apps and storefronts for Shopify.
expo||Phone apps with Expo: screens, builds, updates and store releases.
build-ios-apps|developer.apple.com|iPhone apps with SwiftUI, from the first screen to debugging.
build-macos-apps|developer.apple.com|Mac apps with SwiftUI and AppKit.
qt-development-skills||Interfaces with Qt and QML, in C++ or Python.
postgres-guide|postgresql.org|
webapp-testing|playwright.dev|Tries a web app in a real browser and reports what breaks.
skill-creator|claude.com|Writes and tests new skills.
mcp-builder|modelcontextprotocol.io|Builds your own MCP server.
marketing|claude.com|Campaigns, content and how they did.
scientific-research|scipy.org|
`.trim().split("\n").map((l) => l.split("|"));
/** Makers whose picture on GitHub is blank or says little. */
export const LOGOS = { anthropics: "claude.com", openai: "openai.com", microsoft: "microsoft.com", awslabs: "aws.amazon.com", aws: "aws.amazon.com", modelcontextprotocol: "modelcontextprotocol.io", googleworkspace: "workspace.google.com" };
