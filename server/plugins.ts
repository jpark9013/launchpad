/**
 * Plugins that were looked at: each is the maker's own MCP server unless it says otherwise, and has
 * a free tier unless its note says what it takes. The page and the server share this list.
 */
export interface Plugin {
  id: string;
  name: string;
  about: string;
  group: "Hosting and builders" | "Data and payments" | "Docs and research" | "Design and diagrams" | "Planning and launch";
  url?: string;
  command?: string;
  /** Settings a command needs besides the key. */
  env?: Record<string, string>;
  /** In the browser, with a key, or not at all. */
  how: "login" | "key" | "open";
  /** It has a key and still can't change anything there. */
  harmless?: true;
  /** Where the key comes from, and the variable a command reads it from. */
  key?: { page: string; what: string; env?: string };
  /** What to know before connecting. */
  note?: string;
}

export const PLUGINS: Plugin[] = [
  { id: "vercel", name: "Vercel", group: "Hosting and builders", how: "login", url: "https://mcp.vercel.com", about: "Look through projects, deployments and build logs.", note: "Separate from the Vercel connection Launchpad ships with. Vercel decides which programs may sign in, and may refuse this one." },
  { id: "railway", name: "Railway", group: "Hosting and builders", how: "login", url: "https://mcp.railway.com", about: "Services, variables and logs on Railway.", note: "Starts with a $5 trial. After that the smallest plan is $1 a month." },
  { id: "back4app", name: "Back4App", group: "Hosting and builders", how: "login", url: "https://mcp.back4app.com/mcp", about: "Parse databases, cloud code and containers." },
  { id: "floot", name: "Floot", group: "Hosting and builders", how: "login", url: "https://mcp.floot.com/mcp", about: "Apps made and hosted with Floot.", note: "The free plan allows 100 actions a day." },
  { id: "appdeploy", name: "AppDeploy", group: "Hosting and builders", how: "login", url: "https://api-v2.appdeploy.ai/mcp", about: "Put small web apps online from a chat.", note: "Free within a monthly allowance of credits." },
  { id: "webflow", name: "Webflow", group: "Hosting and builders", how: "login", url: "https://mcp.webflow.com/mcp", about: "Pages, collections and designs of Webflow sites." },

  { id: "stripe", name: "Stripe", group: "Data and payments", how: "login", url: "https://mcp.stripe.com", about: "Customers, products, payments and Stripe's documentation.", note: "Pick a sandbox on Stripe's page unless you mean your real account." },
  { id: "plaid", name: "Plaid", group: "Data and payments", how: "login", url: "https://api.dashboard.plaid.com/mcp/", about: "Usage, Link conversion and item problems from the Plaid Dashboard.", note: "Needs a Plaid account with Production access to at least one product. Sandbox accounts are refused." },
  { id: "airtable", name: "Airtable", group: "Data and payments", how: "login", url: "https://mcp.airtable.com/mcp", about: "Bases, tables and records." },
  { id: "ai2sql", name: "AI2sql", group: "Data and payments", how: "login", url: "https://builder.ai2sql.io/api/chatgpt-mcp", about: "Turns questions into SQL.", note: "Free for about five requests a day on its demo database. Your own database needs a paid plan." },

  { id: "context7", name: "Context7", group: "Docs and research", how: "open", url: "https://mcp.context7.com/mcp", about: "Current documentation for the libraries an app uses." },
  { id: "deepwiki", name: "DeepWiki", group: "Docs and research", how: "open", url: "https://mcp.deepwiki.com/mcp", about: "Answers questions about any public GitHub repo." },
  { id: "jina", name: "Jina Reader", group: "Docs and research", how: "open", url: "https://mcp.jina.ai/v1", about: "Opens links and reads pages and papers as plain text." },
  { id: "wolfram", name: "Wolfram", group: "Docs and research", how: "open", url: "https://agenttools.wolfram.com/mcp", about: "Exact maths, units and reference data." },
  { id: "playwright", name: "Playwright", group: "Docs and research", how: "open", command: "npx -y @playwright/mcp@0.0.88 --headless --isolated", about: "Opens a page in a browser and uses it." },

  { id: "figma", name: "Figma", group: "Design and diagrams", how: "key", command: "npx -y figma-developer-mcp@0.13.3 --stdio --skip-image-downloads", env: { FRAMELINK_TELEMETRY: "off" }, key: { page: "https://www.figma.com/settings", what: "Personal access token", env: "FIGMA_API_KEY" }, harmless: true, about: "Layout, sizes and styles from a Figma link.", note: "Runs Framelink, an open-source program, because Figma's own server only lets in programs it has approved. The token needs to read file content." },
  { id: "canva", name: "Canva", group: "Design and diagrams", how: "login", url: "https://mcp.canva.com/mcp", about: "Finds, makes and exports Canva designs." },
  { id: "eraser", name: "Eraser", group: "Design and diagrams", how: "login", url: "https://app.eraser.io/api/mcp", about: "Cloud, architecture and sequence diagrams." },
  { id: "mermaid", name: "Mermaid", group: "Design and diagrams", how: "login", url: "https://mcp.mermaid.ai/mcp", about: "Flowcharts, mind maps and other diagrams from text." },

  { id: "atlassian", name: "Jira and Confluence", group: "Planning and launch", how: "login", url: "https://mcp.atlassian.com/v1/mcp", about: "Issues, boards and pages on Atlassian." },
  { id: "notion", name: "Notion", group: "Planning and launch", how: "login", url: "https://mcp.notion.com/mcp", about: "Pages and databases in a Notion workspace." },
  { id: "slack", name: "Slack", group: "Planning and launch", how: "key", url: "https://mcp.slack.com/mcp", key: { page: "https://api.slack.com/apps", what: "User OAuth token, starting with xoxp-" }, about: "Searches and reads channels, threads and files.", note: "Needs a Slack app of your own: make one, turn on MCP, give it user scopes to search and read, and install it in your workspace." },
  { id: "zapier", name: "Zapier", group: "Planning and launch", how: "login", url: "https://mcp.zapier.com/api/v1/connect", about: "Actions in the other apps you've connected to Zapier." },
  { id: "openaso", name: "App Store research", group: "Planning and launch", how: "key", url: "https://mcp.openaso.ai/mcp", key: { page: "https://openaso.ai/login", what: "API key" }, about: "Keywords, rankings and reviews on Apple's App Store, from openaso.", note: "Free while it's in early access." },
];
