/**
 * Aplica migración 049 (tabla analytics_events).
 * Uso: npx tsx scripts/run-migration-049.ts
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
    "SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261130000049'"
  );
  if (rows.length > 0) {
    console.log("Migración 049 ya aplicada — omitida.");
  } else {
    const sql = fs.readFileSync(
      path.join(__dirname, "../supabase/migrations/20261130000049_analytics.sql"),
      "utf-8"
    );
    await client.query(sql);
    await client.query(
      "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('20261130000049')"
    );
    console.log("✅ Migración 049 aplicada.");
  }

  const { rows: cols } = await client.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'analytics_events' ORDER BY ordinal_position"
  );
  console.log("Columnas:", cols.map((c: { column_name: string }) => c.column_name).join(", "));
}

main().catch(e => { console.error("Error:", e.message); process.exit(1); })
  .finally(() => client.end());
