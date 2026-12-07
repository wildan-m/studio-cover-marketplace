import path from "node:path";
import pg from "pg";
import { seed } from "../db/seed";
import { ROOT, rebuildDatabase, startPostgres } from "./lib/embedded-db";

/** Starts the local database on its own, rebuilt and seeded, until Ctrl+C. */
async function main() {
  const server = await startPostgres({ dataDir: path.join(ROOT, ".local-db", "data"), persistent: true });
  await rebuildDatabase(server);
  const client = new pg.Client({ connectionString: server.url() });
  await client.connect();
  await seed(client);
  await client.end();
  console.log(`PostgreSQL ready: ${server.url()}`);
  const stop = async () => {
    await server.stop();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
