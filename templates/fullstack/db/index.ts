import "server-only";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type Db = NodePgDatabase<typeof schema>;
const globals = globalThis as unknown as { __db?: Db; __local?: Promise<PGlite> };

/** Postgres when DATABASE_URL is set; otherwise an embedded Postgres for local work. */
async function connect(): Promise<Db> {
  if (process.env.DATABASE_URL) {
    return drizzlePg(new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }), { schema });
  }
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const { mkdirSync } = await import("node:fs");
  // Only one process can have it open, and Next also loads routes in others just to look at them. So it opens at the first query.
  const open = async () => {
    const dir = process.env.PGLITE_DIR ?? ".data/dev";
    mkdirSync(dir, { recursive: true });
    const local = new PGlite(dir);
    await migrate(drizzle(local), { migrationsFolder: "drizzle" });
    return local;
  };
  const opened = () => (globals.__local ??= open());
  const later = Object.fromEntries((["query", "exec", "transaction"] as const).map((k) => [k, async (...a: unknown[]) => ((await opened())[k] as (...a: unknown[]) => unknown)(...a)]));
  return drizzle(later as unknown as PGlite, { schema }) as unknown as Db;
}

// `next build` imports every route in parallel workers; none of them may open a database.
const building = process.env.NEXT_PHASE === "phase-production-build";
export const db: Db = (globals.__db ??= building
  ? drizzlePg(new Pool({ connectionString: "postgres://build.invalid/none" }), { schema })
  : await connect());
export { schema };
