import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const USER = "postgres";
const PASSWORD = "postgres";

export const DATABASE_NAME = "class_cover";

/** First free TCP port at or after `start`. */
export async function freePort(start: number): Promise<number> {
  for (let port = start; port < start + 200; port += 1) {
    const free = await new Promise<boolean>((resolve) => {
      const server = createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error(`No free port found from ${start}`);
}

export interface RunningPostgres {
  port: number;
  url(database?: string): string;
  stop(): Promise<void>;
}

/** Boots a real PostgreSQL 17 server from the embedded-postgres package. No Docker, no global install. */
export async function startPostgres(options: { dataDir: string; port?: number; persistent: boolean }): Promise<RunningPostgres> {
  const port = options.port ?? (await freePort(54330));
  const server = new EmbeddedPostgres({
    databaseDir: options.dataDir,
    user: USER,
    password: PASSWORD,
    port,
    persistent: options.persistent,
    autoRehydrateSymlinks: true,
    onLog: () => undefined,
    onError: (message: unknown) => {
      const text = String(message);
      if (/error|fatal/i.test(text)) console.error(text);
    },
  });
  if (!existsSync(path.join(options.dataDir, "PG_VERSION"))) await server.initialise();
  await server.start();
  return {
    port,
    url: (database = DATABASE_NAME) => `postgresql://${USER}:${PASSWORD}@127.0.0.1:${port}/${database}`,
    stop: () => server.stop(),
  };
}

/** Drops and recreates the application database, then applies the Supabase compatibility layer and every migration. */
export async function rebuildDatabase(server: RunningPostgres): Promise<void> {
  const admin = new pg.Client({ connectionString: server.url("postgres") });
  await admin.connect();
  try {
    await admin.query(`drop database if exists ${DATABASE_NAME} with (force)`);
    await admin.query(`create database ${DATABASE_NAME}`);
  } finally {
    await admin.end();
  }
  const client = new pg.Client({ connectionString: server.url() });
  await client.connect();
  try {
    for (const file of sqlFiles()) {
      try {
        await client.query(readFileSync(file, "utf8"));
      } catch (error) {
        throw new Error(`${path.relative(ROOT, file)}: ${(error as Error).message}`);
      }
    }
  } finally {
    await client.end();
  }
}

export function sqlFiles(): string[] {
  const local = path.join(ROOT, "db", "local");
  const migrations = path.join(ROOT, "supabase", "migrations");
  const list = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((f) => path.join(dir, f));
  return [...list(local), ...list(migrations)];
}

export { ROOT };
