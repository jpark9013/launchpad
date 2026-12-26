import path from "node:path";
import { defineConfig } from "vitest/config";

const here = (p: string) => path.resolve(import.meta.dirname, p);

export default defineConfig({
  // For test/template-ai.test.ts, which runs the web template's AI code without Next.js.
  resolve: { alias: [{ find: "server-only", replacement: here("test/stubs/empty.ts") }, { find: "next/headers", replacement: here("test/stubs/next-headers.ts") }, { find: /^@\/lib\//, replacement: `${here("templates/base/lib")}/` }] },
  test: { include: ["test/**/*.test.ts"], setupFiles: ["test/setup.ts"], testTimeout: process.platform === "win32" ? 120_000 : 30_000, server: { deps: { external: [/node:sqlite/] } } },
});
