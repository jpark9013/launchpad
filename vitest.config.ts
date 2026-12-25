import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/**/*.test.ts"], setupFiles: ["test/setup.ts"], testTimeout: process.platform === "win32" ? 120_000 : 30_000, server: { deps: { external: [/node:sqlite/] } } } });
