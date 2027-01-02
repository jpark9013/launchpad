/** One thing to fill in before a server works. */
export interface Field {
  /** The variable or header it's sent as, or the word in the command it takes the place of, as {KEY}. */
  key: string;
  name: string;
  where: "env" | "header" | "arg";
  secret?: boolean;
  optional?: boolean;
  /** What a header says around it, with {} in its place. */
  put?: string;
  /** Where to get one. */
  page?: string;
}

/**
 * An MCP server that's connected with a button. These were looked at: each is the maker's own unless
 * it says otherwise, and has a free tier unless its note says what it takes. The rest of the shelf is in
 * market.json, and everything else comes from the official registry when it's searched for. See market.ts.
 */
export interface Plugin {
  id: string;
  name: string;
  about: string;
  cat: string;
  /** Who it's from. */
  by?: string;
  home?: string;
  /** Its address on this server. */
  icon?: string | null;
  url?: string;
  /** With {KEY} where a field goes. uvx and launchpad: are started with programs Launchpad fetches by itself. */
  command?: string;
  /** Settings a command needs besides the fields. */
  env?: Record<string, string>;
  fields?: Field[];
  /** In the browser, with something typed in, or not at all. "auto" is found out by trying. */
  how: "login" | "key" | "open" | "auto";
  /** It has a key and still can't change anything there. */
  harmless?: true;
  /** What to know before connecting. */
  note?: string;
  /** Its name in the official registry, for one that nobody here looked at. */
  from?: string;
}

export const PLUGINS: Plugin[] = [
  { id: "vercel", name: "Vercel", cat: "Cloud and hosting", how: "login", url: "https://mcp.vercel.com", about: "Look through projects, deployments and build logs.", note: "Separate from the Vercel connection Launchpad ships with. Vercel decides which programs may sign in, and may refuse this one." },
  { id: "railway", name: "Railway", cat: "Cloud and hosting", how: "login", url: "https://mcp.railway.com", about: "Services, variables and logs on Railway.", note: "Starts with a $5 trial. After that the smallest plan is $1 a month." },
  { id: "back4app", name: "Back4App", cat: "Cloud and hosting", how: "login", url: "https://mcp.back4app.com/mcp", about: "Parse databases, cloud code and containers." },
  { id: "floot", name: "Floot", cat: "Cloud and hosting", how: "login", url: "https://mcp.floot.com/mcp", about: "Apps made and hosted with Floot.", note: "The free plan allows 100 actions a day." },
  { id: "appdeploy", name: "AppDeploy", cat: "Cloud and hosting", how: "login", url: "https://api-v2.appdeploy.ai/mcp", about: "Put small web apps online from a chat.", note: "Free within a monthly allowance of credits." },
  { id: "webflow", name: "Webflow", cat: "Cloud and hosting", how: "login", url: "https://mcp.webflow.com/mcp", about: "Pages, collections and designs of Webflow sites." },

  { id: "stripe", name: "Stripe", cat: "Money", how: "login", url: "https://mcp.stripe.com", about: "Customers, products, payments and Stripe's documentation.", note: "Pick a sandbox on Stripe's page unless you mean your real account." },
  { id: "plaid", name: "Plaid", cat: "Money", how: "login", url: "https://api.dashboard.plaid.com/mcp/", about: "Usage, Link conversion and item problems from the Plaid Dashboard.", note: "Needs a Plaid account with Production access to at least one product. Sandbox accounts are refused." },
  { id: "airtable", name: "Airtable", cat: "Data and databases", how: "login", url: "https://mcp.airtable.com/mcp", about: "Bases, tables and records." },
  { id: "ai2sql", name: "AI2sql", cat: "Data and databases", how: "login", url: "https://builder.ai2sql.io/api/chatgpt-mcp", about: "Turns questions into SQL.", note: "Free for about five requests a day on its demo database. Your own database needs a paid plan." },

  { id: "context7", name: "Context7", cat: "Coding", how: "open", url: "https://mcp.context7.com/mcp", about: "Current documentation for the libraries an app uses." },
  { id: "deepwiki", name: "DeepWiki", cat: "Coding", how: "open", url: "https://mcp.deepwiki.com/mcp", about: "Answers questions about any public GitHub repo." },
  { id: "jina", name: "Jina Reader", cat: "Research and science", how: "open", url: "https://mcp.jina.ai/v1", about: "Opens links and reads pages and papers as plain text." },
  { id: "wolfram", name: "Wolfram", cat: "Research and science", how: "open", url: "https://agenttools.wolfram.com/mcp", about: "Exact maths, units and reference data." },
  { id: "playwright", name: "Playwright", by: "Microsoft", cat: "Testing and monitoring", how: "open", command: "npx -y @playwright/mcp@0.0.88 --headless --isolated", about: "Opens a page in a browser and uses it." },

  { id: "figma", name: "Figma", by: "Framelink", cat: "Design and media", how: "key", command: "npx -y figma-developer-mcp@0.13.3 --stdio --skip-image-downloads", env: { FRAMELINK_TELEMETRY: "off" }, fields: [{ key: "FIGMA_API_KEY", name: "Personal access token", where: "env", secret: true, page: "https://www.figma.com/settings" }], harmless: true, about: "Layout, sizes and styles from a Figma link.", note: "Runs Framelink, an open-source program, because Figma's own server only lets in programs it has approved. The token needs to read file content." },
  { id: "canva", name: "Canva", cat: "Design and media", how: "login", url: "https://mcp.canva.com/mcp", about: "Finds, makes and exports Canva designs." },
  { id: "eraser", name: "Eraser", cat: "Design and media", how: "login", url: "https://app.eraser.io/api/mcp", about: "Cloud, architecture and sequence diagrams." },
  { id: "mermaid", name: "Mermaid", cat: "Design and media", how: "login", url: "https://mcp.mermaid.ai/mcp", about: "Flowcharts, mind maps and other diagrams from text." },

  { id: "atlassian", name: "Jira and Confluence", cat: "Planning and documents", how: "login", url: "https://mcp.atlassian.com/v1/mcp", about: "Issues, boards and pages on Atlassian." },
  { id: "notion", name: "Notion", cat: "Planning and documents", how: "login", url: "https://mcp.notion.com/mcp", about: "Pages and databases in a Notion workspace." },
  { id: "slack", name: "Slack", cat: "Messages and sales", how: "key", url: "https://mcp.slack.com/mcp", fields: [{ key: "Authorization", name: "User OAuth token, starting with xoxp-", where: "header", secret: true, put: "Bearer {}", page: "https://api.slack.com/apps" }], about: "Searches and reads channels, threads and files.", note: "Needs a Slack app of your own: make one, turn on MCP, give it user scopes to search and read, and install it in your workspace." },
  { id: "zapier", name: "Zapier", cat: "Planning and documents", how: "login", url: "https://mcp.zapier.com/api/v1/connect", about: "Actions in the other apps you've connected to Zapier." },
  { id: "openaso", name: "App Store research", cat: "Messages and sales", how: "key", url: "https://mcp.openaso.ai/mcp", fields: [{ key: "Authorization", name: "API key", where: "header", secret: true, put: "Bearer {}", page: "https://openaso.ai/login" }], about: "Keywords, rankings and reviews on Apple's App Store, from openaso.", note: "Free while it's in early access." },
];
