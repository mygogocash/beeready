/**
 * Applies the D1 migrations to the database that the Worker of one mode binds as DB. The ID is read
 * from cloudflare.config.ts, evaluated for that mode, which is the config `cf deploy --mode` deploys.
 * The migration and the deploy therefore share one database identity: a deploy cannot migrate one
 * database and then publish the Worker bound to another.
 *
 *   bun scripts/d1-migrate.ts dev|staging|prod            # the remote database, as `cf deploy --mode` binds it
 *   bun scripts/d1-migrate.ts dev --local            # the local simulation `cf dev` uses
 *   bun scripts/d1-migrate.ts dev|staging|prod --dry-run  # print the database and the command, run nothing
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import config from "../cloudflare.config.ts";

const [mode, ...flags] = process.argv.slice(2);
const local = flags.includes("--local");
const dryRun = flags.includes("--dry-run");
const unknown = flags.filter((flag) => flag !== "--local" && flag !== "--dry-run");
if ((mode !== "dev" && mode !== "staging" && mode !== "prod") || unknown.length > 0 || (local && mode !== "dev")) {
	console.error("usage: bun scripts/d1-migrate.ts dev|staging|prod [--dry-run], or dev --local [--dry-run]");
	process.exit(2);
}

// cf evaluates the config with the mode it is given; a --local command evaluates it with none,
// which binds the dev database (see cloudflare.config.ts).
const evaluate = config as unknown as (ctx: { mode?: string }) => Promise<{
	worker?: { name?: string; env?: Record<string, { type?: string; name?: string; id?: string }> };
}>;
const worker = (await evaluate({ mode: local ? undefined : mode })).worker;
const db = worker?.env?.DB;
if (db?.type !== "d1" || !db.id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(db.id)) {
	console.error(`cloudflare.config.ts binds no D1 database with an ID as DB for mode ${mode}: ${JSON.stringify(db)}`);
	process.exit(1);
}

const args = ["cf", "d1", "migrations", "apply", db.id, "--dir", "migrations", ...(local ? ["--local"] : ["--mode", mode])];
console.log(`Worker ${worker?.name} (${local ? "local" : `mode ${mode}`}) binds DB = D1 ${db.name} ${db.id}`);
console.log(`bunx ${args.join(" ")}`);
if (dryRun) process.exit(0);

const run = spawnSync("bunx", args, {
	cwd: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
	stdio: "inherit",
});
process.exit(run.status ?? 1);
