/**
 * Issues a B2B API key. Prints the key once (give it to the partner over a secure channel; it cannot be shown
 * again) and the SQL that registers the partner and the key's hash. Run that SQL with:
 *   npx wrangler d1 execute atlas-b2b --remote --config b2b/wrangler.toml --command "<sql>"
 *
 *   npm run b2b:issue-key -- --partner "Acme Travel" --email ops@acme.example [--margin 8] [--regions india,europe]
 *                            [--scopes catalogue:read,quotes:write,bookings:write] [--per-minute 60] [--per-day 2000]
 *                            [--partner-id p_existing] [--sandbox]
 */
import { createHash, randomBytes } from "node:crypto";

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const has = (name: string) => process.argv.includes(`--${name}`);
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const alnum = (n: number) => randomBytes(n * 2).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, n);

const existing = arg("partner-id");
const name = arg("partner");
const email = arg("email");
if (!existing && (!name || !email)) {
  console.error('Need --partner "Name" and --email, or --partner-id to add a key to an existing partner.');
  process.exit(1);
}
const partnerId = existing ?? `p_${alnum(10)}`;
const keyId = alnum(10);
const key = `rh_${has("sandbox") ? "test" : "live"}_${keyId}_${alnum(32)}`;
const hash = createHash("sha256").update(key).digest("hex");
const scopes = (arg("scopes", "catalogue:read,quotes:write,bookings:write") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const regions = (arg("regions", "") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const now = new Date().toISOString();

const sql = [
  existing
    ? null
    : `INSERT INTO partner (id, name, contact_email, trade_margin_pct, allowed_regions, rate_per_minute, quota_per_day, created_at) VALUES (${q(partnerId)}, ${q(name!)}, ${q(email!)}, ${Number(arg("margin", "8")) / 100}, ${q(JSON.stringify(regions))}, ${Number(arg("per-minute", "60"))}, ${Number(arg("per-day", "2000"))}, ${q(now)});`,
  `INSERT INTO api_key (id, partner_id, key_hash, scopes, live, created_at) VALUES (${q(keyId)}, ${q(partnerId)}, ${q(hash)}, ${q(JSON.stringify(scopes))}, ${has("sandbox") ? 0 : 1}, ${q(now)});`,
].filter(Boolean);

console.log(`\nAPI key (shown once, give it to the partner securely):\n\n  ${key}\n`);
console.log(`Partner ${partnerId}, key ${keyId}, scopes ${scopes.join(", ")}\n`);
console.log("SQL to run against atlas-b2b:\n");
console.log(sql.join("\n"));
console.log(`\nRevoke later with: UPDATE api_key SET revoked_at = '${now.slice(0, 10)}' WHERE id = '${keyId}';\n`);
