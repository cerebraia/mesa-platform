/**
 * gen-preview-token.ts
 *
 * Genera un token de vista previa con vencimiento para una tienda.
 *
 * Token format: "<hmac_hex>.<expires_epoch_seconds>"
 * Secret:       CATALOG_PREVIEW_SECRET (env var, servidor únicamente)
 *               Fallback: SUPABASE_SERVICE_ROLE_KEY[0..32]
 *
 * Uso:
 *   npx tsx scripts/gen-preview-token.ts sexsiteccs [dias=30]
 *   npx tsx scripts/gen-preview-token.ts sexsiteccs 7
 *
 * El token resultante se usa como ?t=<token> en la URL de preview.
 * No se registra el token completo en logs ni en variables de entorno.
 */
import * as fs from "fs";
import { createHmac } from "crypto";
import { createClient } from "@supabase/supabase-js";

const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf-8") : "";
for (const l of env.split("\n")) {
  const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.+)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const slug    = process.argv[2];
const days    = parseInt(process.argv[3] ?? "30", 10);

if (!slug) {
  console.error("Uso: npx tsx scripts/gen-preview-token.ts <slug> [dias=30]");
  process.exit(1);
}

const SVC_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PREVIEW_SECRET = process.env.CATALOG_PREVIEW_SECRET ?? SVC_KEY?.slice(0, 32);

if (!PREVIEW_SECRET) {
  console.error("CATALOG_PREVIEW_SECRET o SUPABASE_SERVICE_ROLE_KEY faltan en .env.local");
  process.exit(1);
}

// Look up restaurant ID from slug
const svc = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, SVC_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const { data: rest } = await svc.from("restaurants").select("id,name").eq("slug", slug).maybeSingle();
if (!rest) { console.error(`Restaurante "${slug}" no encontrado.`); process.exit(1); }

const expires = Math.floor(Date.now() / 1000) + days * 86400;
const hmac = createHmac("sha256", PREVIEW_SECRET)
  .update(`${rest.id}:${slug}:${expires}`)
  .digest("hex");

const token = `${hmac}.${expires}`;
const expiresDate = new Date(expires * 1000).toISOString().slice(0, 10);

console.log(`\nTienda:  ${rest.name} [${slug}]`);
console.log(`ID:      ${rest.id}`);
console.log(`Expira:  ${expiresDate} (${days} días)`);
console.log(`\nURL de preview (producción):`);
console.log(`  https://wacatalogo.com/r/${slug}/preview?t=${token}`);
console.log(`\nURL de preview (local):`);
console.log(`  http://localhost:3000/r/${slug}/preview?t=${token}`);
console.log(`\nNota: no compartas esta URL en canales públicos.`);
console.log(`      El token incluye vencimiento firmado — expira el ${expiresDate}.`);
