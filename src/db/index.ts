import path from "node:path";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { seedDatabase } from "./seed";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
/** The transaction handle passed to `db.transaction(async (tx) => ...)`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Anything that can run a query: the database itself or a transaction. */
export type Executor = Db | Tx;

// Kept on globalThis so hot reload does not open a second connection. PGlite in
// particular must never have two instances on the same folder.
const store = globalThis as unknown as {
  __clearpathDb?: Db;
  __clearpathReady?: Promise<void>;
};

const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");
const SETUP_LOCK = 724_001;

async function seedIfEmpty(database: Db) {
  const existing = await database.select({ id: schema.users.id }).from(schema.users).limit(1);
  if (existing.length === 0) await seedDatabase(database);
}

async function openPostgres(url: string) {
  const [{ default: postgres }, { drizzle }, { migrate }] = await Promise.all([
    import("postgres"),
    import("drizzle-orm/postgres-js"),
    import("drizzle-orm/postgres-js/migrator"),
  ]);
  // prepare: false keeps this working behind a transaction-mode pooler such as Neon's.
  const client = postgres(url, { prepare: false, max: 5, idle_timeout: 20, onnotice: () => {} });
  const database = drizzle(client, { schema });
  try {
    // Several server instances can start at once: the first one in migrates and seeds
    // while the others wait on the lock and then find nothing to do.
    await client.begin(async (lock) => {
      await lock`select pg_advisory_xact_lock(${SETUP_LOCK})`;
      await migrate(database, { migrationsFolder: MIGRATIONS_FOLDER });
      await seedIfEmpty(database as unknown as Db);
    });
  } catch (error) {
    await client.end({ timeout: 1 }).catch(() => {});
    throw error;
  }
  store.__clearpathDb = database as unknown as Db;
}

async function openPglite() {
  if (process.env.VERCEL) {
    throw new Error("DATABASE_URL is not set. The embedded database only works locally.");
  }
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
  ]);
  const client = new PGlite(process.env.PGLITE_DIR || "./.pglite");
  const database = drizzle(client, { schema });
  try {
    await migrate(database, { migrationsFolder: MIGRATIONS_FOLDER });
    await seedIfEmpty(database as unknown as Db);
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
  store.__clearpathDb = database as unknown as Db;
}

/**
 * Opens the database, applies migrations and seeds it if empty. Cheap after the first
 * call. Everything in queries.ts and workflow.ts calls it already; call it yourself
 * before using `db` directly.
 */
export function ensureDb(): Promise<void> {
  if (!store.__clearpathReady) {
    const url = process.env.DATABASE_URL;
    store.__clearpathReady = (url ? openPostgres(url) : openPglite()).catch((error) => {
      store.__clearpathReady = undefined; // let the next request try again
      throw error;
    });
  }
  return store.__clearpathReady;
}

/** The database, whichever driver is behind it. Call `await ensureDb()` first. */
export const db: Db = new Proxy({} as Db, {
  get(_target, property) {
    const real = store.__clearpathDb;
    if (!real) throw new Error("Database not ready: call `await ensureDb()` before using `db`.");
    const value = Reflect.get(real, property, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export { schema, sql };
