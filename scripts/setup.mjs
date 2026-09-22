// One-time Cloudflare setup: `npm run setup`. Safe to re-run.
// Logs in, creates the D1 database, writes its id (and your domain) into wrangler.jsonc,
// deploys, and sets the ADMIN_TOKEN / INVITE_CODE secrets.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

const CONFIG = new URL("../wrangler.jsonc", import.meta.url);
const DB_NAME = "lexetta-study";

// Open stdin only while asking, so child processes (login, deploy prompts) get the keyboard.
async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim();
}

function wrangler(args, { input, show = false } = {}) {
  const r = spawnSync("npx", ["wrangler", ...args], {
    encoding: "utf8",
    input,
    shell: process.platform === "win32",
    stdio: show ? "inherit" : ["pipe", "pipe", "pipe"],
  });
  return { ok: r.status === 0, out: `${r.stdout || ""}${r.stderr || ""}` };
}

function fail(msg, detail = "") {
  console.error(`\n✗ ${msg}${detail ? `\n\n${detail.trim()}` : ""}`);
  process.exit(1);
}

const step = (msg) => console.log(`\n→ ${msg}`);

// 1. Login
step("Checking Cloudflare login");
if (/not authenticated|not logged in/i.test(wrangler(["whoami"]).out)) {
  console.log("  A browser window opens: log in and click Allow.");
  if (!wrangler(["login"], { show: true }).ok) fail("Login failed. Run `npx wrangler login` and try again.");
}
console.log("  ✓ logged in");

// 2. Database
step(`Setting up the D1 database "${DB_NAME}"`);
const findDb = () => {
  const r = wrangler(["d1", "list", "--json"]);
  try {
    return JSON.parse(r.out.slice(r.out.indexOf("["))).find((d) => d.name === DB_NAME);
  } catch {
    fail("Could not list your D1 databases.", r.out);
  }
};
let db = findDb();
if (!db) {
  const r = wrangler(["d1", "create", DB_NAME]);
  if (!r.ok) fail("Could not create the database.", r.out);
  db = findDb();
}
if (!db?.uuid) fail("Database was not found after creating it.");
console.log(`  ✓ ${db.uuid}`);

let config = readFileSync(CONFIG, "utf8");
config = config.replace(/"database_id":\s*"[^"]*"/, `"database_id": "${db.uuid}"`);

// 3. Domain
step("Domain");
const current = config.match(/^\s*"routes":\s*\[\{\s*"pattern":\s*"([^"]+)"/m)?.[1];
console.log("  The domain must be on your Cloudflare account (Websites → your domain → DNS managed by Cloudflare).");
const answer = (await ask(
  `  Hostname for the study, e.g. study.example.at${current ? ` [${current}]` : " (empty = only the free *.workers.dev address)"}: `
)).trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
const host = answer || current;
if (host) {
  const routes = `"routes": [{ "pattern": "${host}", "custom_domain": true }],`;
  config = /^\s*(\/\/\s*)?"routes":.*$/m.test(config)
    ? config.replace(/^(\s*)(\/\/\s*)?"routes":.*$/m, `$1${routes}`)
    : config.replace(/("observability")/, `${routes}\n\n  $1`);
}
writeFileSync(CONFIG, config);
console.log("  ✓ wrangler.jsonc updated");

// 4. Deploy (also applies the database migrations)
step("Deploying");
const deploy = spawnSync("npm", ["run", "deploy"], { stdio: "inherit", shell: process.platform === "win32" });
if (deploy.status !== 0) fail("Deploy failed, see the output above. Fix it and run `npm run setup` again.");

// 5. Secrets (after the deploy, so the Worker already exists)
step("Admin password (ADMIN_TOKEN)");
const hasSecret = (name) => wrangler(["secret", "list"]).out.includes(`"${name}"`);
let adminToken = null;
if (hasSecret("ADMIN_TOKEN") && !/^y/i.test(await ask("  Already set. Replace it? [y/N] "))) {
  console.log("  ✓ kept the existing one");
} else {
  adminToken = randomBytes(18).toString("base64url");
  const r = wrangler(["secret", "put", "ADMIN_TOKEN"], { input: adminToken });
  if (!r.ok) fail("Could not set ADMIN_TOKEN.", r.out);
  console.log("  ✓ set");
}

step("Invite code (optional)");
const invite = (await ask("  Invite code people need to sign up (empty = no change; without one, anyone with the link can join): ")).trim();
if (invite) {
  const r = wrangler(["secret", "put", "INVITE_CODE"], { input: invite });
  if (!r.ok) fail("Could not set INVITE_CODE.", r.out);
  console.log("  ✓ set");
}
console.log(`\n✓ All done!${host ? `\n\n  Study:  https://${host}\n  Admin:  https://${host}/admin.html` : "\n\n  Your study URL is the *.workers.dev address printed by the deploy above (+ /admin.html for the admin page)."}`);
if (adminToken) console.log(`\n  Admin token: ${adminToken}\n  Save it in your password manager, it is not shown again.`);
console.log("\n  Commit wrangler.jsonc so the database id and domain are saved. After that, `npm run deploy` publishes changes.\n");
