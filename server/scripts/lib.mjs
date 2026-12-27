// Shared helpers for setup.mjs and roblox-key.mjs. No dependencies.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CONFIG = join(ROOT, "wrangler.local.jsonc"); // your deployment, git-ignored
export const SECRETS = join(ROOT, ".prod-secrets.json"); // your secrets, git-ignored

export function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

export const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
export const saveJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
export function saveSecrets(value) {
  writeFileSync(SECRETS, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  chmodSync(SECRETS, 0o600);
}
export const loadSecrets = () => (existsSync(SECRETS) ? readJson(SECRETS) : {});

/** Runs wrangler without a prompt. Returns { ok, out, err }. */
export function wrangler(...args) {
  const r = spawnSync("npx", ["wrangler", ...args], {
    cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32",
    env: { ...process.env, CI: "1", WRANGLER_HIDE_BANNER: "true" },
  });
  return { ok: r.status === 0, out: r.stdout ?? "", err: r.stderr ?? "" };
}

export function must(step, result) {
  if (!result.ok) fail(`${step} failed:\n${(result.err || result.out).trim().slice(-1500)}`);
  return result.out;
}
