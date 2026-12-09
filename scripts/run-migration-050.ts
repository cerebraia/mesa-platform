/**
 * Aplica migración 050 (checkout_mode en restaurant_config).
 * Uso: npx tsx scripts/run-migration-050.ts
 */
import * as fs from "fs";
import * as path from "path";
import pg from "pg";

const envContent = fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf-8") : "";
for (const line of envContent.split("\n")) {
  const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const DB_URL = process.env.MESA_DATABASE_URL;
if (!DB_URL) { console.error("MESA_DATABASE_URL falta en .env.local"); process.exit(1); }

const connString = DB_URL
  .replace(/^["']/, "").replace(/["']$/, "")
  .replace(":6543/", ":5432/")
  .replace("sslmode=require", "sslmode=no-verify");

const client = new pg.Client({ connectionString: connString, ssl: { rejectUnauthorized: false } });

async function main() {
  await client.connect();
  console.log("Conectado.");

  const { rows } = await client.query(
    "SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261202000050'"
  );
  if (rows.length > 0) {
    console.log("Migración 050 ya aplicada — omitida.");
  } else {
    const sql = fs.readFileSync(
      path.join(__dirname, "../supabase/migrations/20261202000050_checkout_mode.sql"),
      "utf-8"
    );
    await client.query(sql);
    await client.query(
      "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('20261202000050')"
    );
    console.log("✅ Migración 050 aplicada.");
  }

  const { rows: cols } = await client.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'restaurant_config' AND column_name = 'checkout_mode'"
  );
  console.log("Columna checkout_mode:", cols.length > 0 ? "presente ✓" : "FALTA ✗");
}

main().catch(e => { console.error("Error:", e.message); process.exit(1); })
  .finally(() => client.end());
