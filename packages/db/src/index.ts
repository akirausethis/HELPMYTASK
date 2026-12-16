import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { Pool } from "@neondatabase/serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-serverless";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { getDatabaseEnv, getDatabaseMode } from "@helpmytask/core";
import { getLocalDataPath, resolveProjectRoot } from "@helpmytask/core/server";
import * as schema from "./schema";

export * from "./schema";
export * from "drizzle-orm";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

interface DbGlobalState {
  mode: "neon" | "local-pglite" | null;
  pool: Pool | null;
  pglite: PGlite | null;
  db: Database | null;
  readyPromise: Promise<void> | null;
}

const globalForDb = globalThis as unknown as {
  __helpmytaskDbState?: DbGlobalState;
};

function getState(): DbGlobalState {
  if (!globalForDb.__helpmytaskDbState) {
    globalForDb.__helpmytaskDbState = {
      mode: null,
      pool: null,
      pglite: null,
      db: null,
      readyPromise: null,
    };
  }
  return globalForDb.__helpmytaskDbState;
}

async function runPgliteMigrations(pg: PGlite): Promise<void> {
  await pg.waitReady;

  const tableCheck = await pg.query<{
    has_users: boolean;
    has_assignments: boolean;
  }>(
    `SELECT
       to_regclass('public.users') IS NOT NULL AS has_users,
       to_regclass('public.assignments') IS NOT NULL AS has_assignments`
  );

  if (
    tableCheck.rows[0]?.has_users &&
    tableCheck.rows[0]?.has_assignments
  ) {
    return;
  }

  const migrationsDir = path.join(
    resolveProjectRoot(),
    "packages",
    "db",
    "drizzle"
  );

  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Drizzle migrations directory not found at ${migrationsDir}`);
  }

  const sqlFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  for (const file of sqlFiles) {
    const rawSql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    const combinedSql = rawSql.replaceAll("--> statement-breakpoint", "");
    try {
      await pg.exec(combinedSql);
    } catch {
      const statements = rawSql
        .split("--> statement-breakpoint")
        .map((stmt) => stmt.trim())
        .filter(Boolean);

      for (const stmt of statements) {
        try {
          await pg.exec(stmt);
        } catch (err) {
          const pgErr = err as { code?: string };
          if (pgErr?.code === "42710" || pgErr?.code === "42P07") {
            continue;
          }
          throw err;
        }
      }
    }
  }
}

function initializeDatabase(): DbGlobalState {
  const state = getState();
  const mode = getDatabaseMode();

  if (state.db && state.mode === mode) {
    return state;
  }

  if (mode === "neon") {
    const env = getDatabaseEnv();
    state.pool = new Pool({ connectionString: env.DATABASE_URL });
    state.db = drizzleNeon(state.pool, { schema }) as unknown as Database;
    state.mode = "neon";
    state.readyPromise = Promise.resolve();
    return state;
  }

  const isTestEnv =
    process.env.VITEST === "true" || process.env.NODE_ENV === "test";
  const dataDir =
    process.env.PGLITE_DATA_DIR?.trim() ||
    (isTestEnv ? "memory://" : getLocalDataPath("pglite"));
  if (dataDir !== "memory://" && !fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const pg =
    dataDir === "memory://"
      ? new PGlite({ extensions: { vector } })
      : new PGlite(dataDir, { extensions: { vector } });

  state.pglite = pg;
  state.db = drizzlePglite(pg, { schema }) as unknown as Database;
  state.mode = "local-pglite";
  state.readyPromise = runPgliteMigrations(pg).catch((err) => {
    // Allow retries on subsequent requests if initialization fails transiently
    state.readyPromise = null;
    throw err;
  });

  return state;
}

export function getDb(): Database {
  return initializeDatabase().db!;
}

export async function ensureDbReady(): Promise<Database> {
  const state = initializeDatabase();
  if (state.readyPromise) {
    await state.readyPromise;
  } else if (state.mode === "local-pglite" && state.pglite) {
    state.readyPromise = runPgliteMigrations(state.pglite);
    await state.readyPromise;
  }
  return state.db!;
}

export async function closeDb(): Promise<void> {
  const state = getState();
  if (state.pglite) {
    await state.pglite.close();
    state.pglite = null;
  }
  if (state.pool) {
    await state.pool.end();
    state.pool = null;
  }
  state.db = null;
  state.mode = null;
  state.readyPromise = null;
}
