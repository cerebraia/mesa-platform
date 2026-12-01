/**
 * Aplica migración 048 (renombrar planes: Esencial, Negocio, Pro).
 * Uso: npx tsx scripts/run-migration-048.ts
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
    "SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261130000048'"
  );
  if (rows.length > 0) {
    console.log("Migración 048 ya aplicada — omitida.");
  } else {
    const sql = fs.readFileSync(
      path.join(__dirname, "../supabase/migrations/20261130000048_plan_rename.sql"),
      "utf-8"
    );
    await client.query(sql);
    await client.query(
      "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('20261130000048')"
    );
    console.log("✅ Migración 048 aplicada.");
  }

  const { rows: plans } = await client.query(
    "SELECT plan_code, name, price_cents, max_products FROM plans WHERE plan_code IN ('inicio','negocio','acompanado') ORDER BY price_cents"
  );
  console.log("\nPlanes actualizados:");
  plans.forEach((p: { plan_code: string; name: string; price_cents: number; max_products: number }) => {
    console.log(`  ${p.plan_code}: ${p.name} — ${p.price_cents}¢ — ${p.max_products} prods`);
  });
}

main().catch(e => { console.error("Error:", e.message); process.exit(1); })
  .finally(() => client.end());
