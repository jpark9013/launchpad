// A small MCP server for the tests: one tool that reads, one that writes.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "notes", version: "1.0.0" });
let note = "nothing yet";
const say = (text) => ({ content: [{ type: "text", text }] });
server.registerTool("read_note", { description: "Read the note", inputSchema: {}, annotations: { readOnlyHint: true } }, async () => say(`${note} (key ${process.env.NOTES_KEY ? "given" : "missing"}: ${process.env.NOTES_KEY}, launchpad's own: ${process.env.LAUNCHPAD_MASTER_KEY ?? "hidden"})`));
server.registerTool("write_note", { description: "Change the note", inputSchema: { text: z.string() } }, async ({ text }) => ((note = text), say("Saved.")));
await server.connect(new StdioServerTransport());
