import path from "node:path";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { ensureSystemRules, seedDatabase } from "./seed";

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
  else await ensureSystemRules(database);
}

/**
 * Migrates and seeds in one transaction, on one connection, under an advisory lock.
 * Several server instances can start at once: the first one does the work while the
 * others wait on the lock and then find nothing to do. A transaction-level lock also
 * works behind a transaction-mode pooler such as Neon's.
 *
 * Drizzle's own `migrate()` runs on whichever connection is free, outside the lock's
 * transaction, so the same bookkeeping is done here (same table, so `drizzle-kit
 * migrate` stays compatible).
 */
async function setUpPostgres(database: Db) {
  const { readMigrationFiles } = await import("drizzle-orm/migrator");
  const migrations = readMigrationFiles({ migrationsFolder: MIGRATIONS_FOLDER });
  await database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${SETUP_LOCK})`);
    await tx.execute(sql`create schema if not exists drizzle`);
    await tx.execute(sql`create table if not exists drizzle.__drizzle_migrations (
      id serial primary key, hash text not null, created_at bigint)`);
    const [last] = (await tx.execute(
      sql`select created_at from drizzle.__drizzle_migrations order by created_at desc limit 1`,
    )) as unknown as { created_at: string }[];
    for (const migration of migrations) {
      if (last && Number(last.created_at) >= migration.folderMillis) continue;
      for (const statement of migration.sql) await tx.execute(sql.raw(statement));
      await tx.execute(
        sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${migration.hash}, ${migration.folderMillis})`,
      );
    }
    await seedIfEmpty(tx as unknown as Db);
  });
}

/** Encrypt connections to a remote server, unless the URL says how it wants that done. */
function sslFor(url: string): { ssl?: "require" } {
  const { hostname, searchParams } = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]", ""].includes(hostname);
  return local || searchParams.has("sslmode") || searchParams.has("ssl") ? {} : { ssl: "require" };
}

async function openPostgres(url: string) {
  const [{ default: postgres }, { drizzle }] = await Promise.all([
    import("postgres"),
    import("drizzle-orm/postgres-js"),
  ]);
  // Sized for serverless: each warm instance keeps a few connections to the pooler.
  const client = postgres(url, {
    ...sslFor(url),
    prepare: false, // prepared statements don't survive a transaction-mode pooler
    max: 3,
    idle_timeout: 20, // seconds
    connect_timeout: 15, // allows for a suspended database waking up
    max_lifetime: 60 * 30,
    onnotice: () => {},
  });
  const database = drizzle(client, { schema }) as unknown as Db;
  try {
    await setUpPostgres(database);
  } catch (error) {
    await client.end({ timeout: 1 }).catch(() => {});
    throw error;
  }
  store.__clearpathDb = database;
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
