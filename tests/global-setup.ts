import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { rebuildDatabase, startPostgres } from "../scripts/lib/embedded-db";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

/** One throwaway PostgreSQL 17 server for the whole run, with every migration applied. */
export default async function setup(project: TestProject) {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "class-cover-test-"));
  const server = await startPostgres({ dataDir, persistent: false });
  await rebuildDatabase(server);
  project.provide("databaseUrl", server.url());
  return async () => {
    await server.stop();
    rmSync(dataDir, { recursive: true, force: true });
  };
}
