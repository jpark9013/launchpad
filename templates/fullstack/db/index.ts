import "server-only";
import { drizzle as drizzlePg, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

type Db = NodePgDatabase<typeof schema>;
const globals = globalThis as unknown as { __db?: Db };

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
  const dir = process.env.PGLITE_DIR ?? ".data/dev";
  mkdirSync(dir, { recursive: true });
  const local = drizzle(new PGlite(dir), { schema });
  await migrate(local, { migrationsFolder: "drizzle" });
  return local as unknown as Db;
}

// `next build` imports every route in parallel workers; none of them may open a database.
const building = process.env.NEXT_PHASE === "phase-production-build";
export const db: Db = (globals.__db ??= building
  ? drizzlePg(new Pool({ connectionString: "postgres://build.invalid/none" }), { schema })
  : await connect());
export { schema };
