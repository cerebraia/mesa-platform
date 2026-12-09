/**
 * Aplica migración 051 (nuevos planes comerciales: Esencial $20, Profesional $30, Premium $50).
 * Uso: npx tsx scripts/run-migration-051.ts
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
    "SELECT version FROM supabase_migrations.schema_migrations WHERE version = '20261207000051'"
  );
  if (rows.length > 0) {
    console.log("Migración 051 ya aplicada — omitida.");
  } else {
    const sql = fs.readFileSync(
      path.join(__dirname, "../supabase/migrations/20261207000051_new_plans.sql"),
      "utf-8"
    );
    await client.query(sql);
    await client.query(
      "INSERT INTO supabase_migrations.schema_migrations (version) VALUES ('20261207000051')"
    );
    console.log("✅ Migración 051 aplicada.");
  }

  const { rows: plans } = await client.query(
    `SELECT plan_code, name, price_cents, max_products, is_active
     FROM plans
     WHERE is_test = false
     ORDER BY price_cents`
  );
  console.log("\nPlanes vigentes en DB:");
  for (const p of plans) {
    const price = `US$${(p.price_cents / 100).toFixed(2)}/mes`;
    const estado = p.is_active ? "activo" : "archivado";
    console.log(`  [${p.plan_code}] ${p.name} — ${price} · ${p.max_products} productos · ${estado}`);
  }
}

main().catch(e => { console.error("Error:", e.message); process.exit(1); })
  .finally(() => client.end());
