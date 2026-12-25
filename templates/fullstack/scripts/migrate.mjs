// Applies drizzle/ migrations to the real database during the Vercel build.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
if (!url) {
  if (process.env.VERCEL_ENV === "production") {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  console.log("No DATABASE_URL: skipping migrations (local runs use the embedded database).");
} else {
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  await pool.end();
  console.log("Migrations applied.");
}
