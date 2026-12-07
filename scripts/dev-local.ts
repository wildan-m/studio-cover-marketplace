import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { seed } from "../db/seed";
import { ROOT, rebuildDatabase, startPostgres } from "./lib/embedded-db";

const APP_PORT = Number(process.env.PORT ?? 3410);

/** Local secrets are generated once into .env.local (git-ignored) and reused. */
function ensureLocalEnv(): Record<string, string> {
  const file = path.join(ROOT, ".env.local");
  const existing: Record<string, string> = {};
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match) existing[match[1]] = match[2];
    }
  }
  const secret = (prefix = "") => prefix + randomBytes(24).toString("hex");
  const values: Record<string, string> = {
    APP_MODE: "local",
    APP_URL: `http://localhost:${APP_PORT}`,
    LOCAL_AUTH_SECRET: existing.LOCAL_AUTH_SECRET ?? secret(),
    LOCAL_STRIPE_WEBHOOK_SECRET: existing.LOCAL_STRIPE_WEBHOOK_SECRET ?? secret("whsec_"),
    INTAKE_SIGNING_SECRET: existing.INTAKE_SIGNING_SECRET ?? secret(),
    ESIGN_WEBHOOK_SECRET: existing.ESIGN_WEBHOOK_SECRET ?? secret(),
  };
  const merged = { ...existing, ...values };
  writeFileSync(file, Object.entries(merged).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  return merged;
}

async function main() {
  const env = ensureLocalEnv();
  console.log("Starting PostgreSQL 17 (embedded)...");
  const server = await startPostgres({ dataDir: path.join(ROOT, ".local-db", "data"), persistent: true });
  console.log(`Rebuilding database on port ${server.port} from supabase/migrations...`);
  await rebuildDatabase(server);
  const client = new pg.Client({ connectionString: server.url() });
  await client.connect();
  await seed(client);
  await client.end();
  console.log("Seeded. Starting the app...");

  const next = spawn(path.join(ROOT, "node_modules", ".bin", "next"), ["dev", "--port", String(APP_PORT)], {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, ...env, DATABASE_URL: server.url() },
  });

  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    next.kill("SIGTERM");
    await server.stop().catch(() => undefined);
    process.exit(code);
  };
  next.on("exit", (code) => void stop(code ?? 0));
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  console.log(`\nClass Cover Exchange: http://localhost:${APP_PORT}  (sign in at /sign-in)\n`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
