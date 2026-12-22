import { mkdirSync } from "node:fs";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { env } from "./env";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Postgres when DATABASE_URL is set, otherwise an embedded database in .data that needs no setup. */
export async function openDb(url: string | undefined, dir = process.env.DATA_DIR || ".data/pg"): Promise<Db> {
  if (url) {
    const [{ drizzle }, { Pool }] = await Promise.all([import("drizzle-orm/node-postgres"), import("pg")]);
    return drizzle(new Pool({ connectionString: url, max: 5 }), { schema }) as unknown as Db;
  }
  const [{ drizzle }, { migrate }, { PGlite }] = await Promise.all([
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
    import("@electric-sql/pglite"),
  ]);
  if (!dir.startsWith("memory://")) mkdirSync(dir, { recursive: true });
  const local = drizzle(new PGlite(dir), { schema });
  await migrate(local, { migrationsFolder: "drizzle" });
  return local as unknown as Db;
}

const shared = globalThis as unknown as { followthroughDb?: Promise<Db> };
export const db = () => (shared.followthroughDb ??= openDb(env().databaseUrl));
