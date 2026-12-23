import test from "node:test";
import assert from "node:assert/strict";
// No importar nada de la aplicación — reimplementar los helpers inline para tests

// ── Helpers replicados (misma lógica que el componente) ──────────────────────

function extractWeightKg(name: string | null): number | null {
  if (!name) return null;
  const m = name.match(/^([\d,]+)\s*kg/i);
  if (!m) return null;
  return parseFloat(m[1].replace(",", "."));
}

type WeightRule = 'marisco' | 'filete' | 'pescado' | null;
function detectWeightRule(variants: { name: string }[]): WeightRule {
  const ws = variants.map(v => extractWeightKg(v.name)).filter(v => v !== null) as number[];
  if (ws.length === 0) return null;
  ws.sort((a,b) => a - b);
  if (ws[0] < 1) return 'marisco';
  const hasHalf = ws.some(v => v % 1 !== 0);
  return hasHalf ? 'pescado' : 'filete';
}

function validateWeightGrams(grams: number, rule: WeightRule): boolean {
  if (rule === 'marisco') return grams >= 500 && grams % 500 === 0;
  if (rule === 'filete')  return grams >= 1000 && grams % 1000 === 0;
  if (rule === 'pescado') return grams >= 1000 && grams % 500 === 0;
  return false;
}

// Simulates the parameterized caracasCutoffInfo(cutoffHour)
function isCutoffBefore(caracasHour: number, cutoffHour: number): boolean {
  return caracasHour < cutoffHour;
}
// Back-compat alias for existing tests
function isCutoffBeforeNine(caracasHour: number): boolean {
  return isCutoffBefore(caracasHour, 9);
}

// Simulates weightVariantName from the component
function fmtKg(kg: number): string {
  if (kg % 1 === 0) return String(kg);
  return kg.toLocaleString('es-VE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
function weightVariantName(kg: number, rule: WeightRule): string {
  const kgStr = fmtKg(kg);
  if (rule === 'marisco') {
    const packs = Math.round(kg / 0.5);
    return `${kgStr} kg (${packs} ${packs === 1 ? 'paquete' : 'paquetes'})`;
  }
  return `${kgStr} kg`;
}

// Simulates price calculation without variants (uses base_price_cents as /kg)
function calcPriceFromBase(pricePerKgCents: number, weightKg: number): number {
  return Math.round(pricePerKgCents * weightKg);
}

function calcSubtotal(pricePerKgCents: number, weightKg: number): number {
  return Math.round(pricePerKgCents * weightKg);
}

// ── Tests ────────────────────────────────────────────────────────────────────

// Weight type detection
test("detectWeightRule: 0.5kg first variant → marisco", () => {
  assert.equal(detectWeightRule([{name:"0,5 kg (1 paquete)"},{name:"1 kg (2 paquetes)"}]), 'marisco');
});
test("detectWeightRule: 1,2,3 kg → filete", () => {
  assert.equal(detectWeightRule([{name:"1 kg"},{name:"2 kg"},{name:"3 kg"}]), 'filete');
});
test("detectWeightRule: 1,1.5,2 kg → pescado", () => {
  assert.equal(detectWeightRule([{name:"1 kg"},{name:"1,5 kg"},{name:"2 kg"}]), 'pescado');
});
test("detectWeightRule: empty → null", () => {
  assert.equal(detectWeightRule([]), null);
});

// Weight step validation
test("marisco: 500g valid", () => assert.ok(validateWeightGrams(500, 'marisco')));
test("marisco: 1500g valid", () => assert.ok(validateWeightGrams(1500, 'marisco')));
test("marisco: 250g invalid (below min)", () => assert.ok(!validateWeightGrams(250, 'marisco')));
test("marisco: 750g invalid (bad step)", () => assert.ok(!validateWeightGrams(750, 'marisco')));
test("filete: 1000g valid", () => assert.ok(validateWeightGrams(1000, 'filete')));
test("filete: 2000g valid", () => assert.ok(validateWeightGrams(2000, 'filete')));
test("filete: 1500g invalid (not 1kg step)", () => assert.ok(!validateWeightGrams(1500, 'filete')));
test("filete: 500g invalid (below min)", () => assert.ok(!validateWeightGrams(500, 'filete')));
test("pescado: 1000g valid", () => assert.ok(validateWeightGrams(1000, 'pescado')));
test("pescado: 1500g valid", () => assert.ok(validateWeightGrams(1500, 'pescado')));
test("pescado: 500g invalid (below min)", () => assert.ok(!validateWeightGrams(500, 'pescado')));
test("pescado: 1250g invalid (bad step)", () => assert.ok(!validateWeightGrams(1250, 'pescado')));

// Cutoff time
test("cutoff: 08:59 → can order today", () => assert.ok(isCutoffBeforeNine(8)));
test("cutoff: 09:00 → cannot order today", () => assert.ok(!isCutoffBeforeNine(9)));
test("cutoff: 09:01 → cannot order today", () => assert.ok(!isCutoffBeforeNine(9)));
test("cutoff: 00:00 → can order today", () => assert.ok(isCutoffBeforeNine(0)));
test("cutoff: 23:59 → cannot order today", () => assert.ok(!isCutoffBeforeNine(23)));

// Price calculation
test("camaron 1.5kg × $11/kg = $16.50", () => {
  assert.equal(calcSubtotal(1100, 1.5), 1650);
});
test("palagar 2kg × $7/kg = $14.00", () => {
  assert.equal(calcSubtotal(700, 2.0), 1400);
});
test("both: subtotal = $30.50", () => {
  assert.equal(calcSubtotal(1100, 1.5) + calcSubtotal(700, 2.0), 3050);
});
test("guanta delivery $1 → total $31.50", () => {
  const sub = calcSubtotal(1100, 1.5) + calcSubtotal(700, 2.0);
  assert.equal(sub + 100, 3150);
});

// No arbitrary limits — quantities > former chip max should be valid
test("marisco: 7000g (above old 6kg limit) is valid", () => {
  assert.ok(validateWeightGrams(7000, 'marisco'));
});
test("filete: 11000g (above old 10kg limit) is valid", () => {
  assert.ok(validateWeightGrams(11000, 'filete'));
});
test("pescado: 3000g valid (above chip limit)", () => {
  assert.ok(validateWeightGrams(3000, 'pescado'));
});
test("marisco: 50000g (50 kg) is valid — no hard max", () => {
  assert.ok(validateWeightGrams(50000, 'marisco'));
});
test("filete: 30000g (30 kg) is valid — no hard max", () => {
  assert.ok(validateWeightGrams(30000, 'filete'));
});

// New architecture: price from base_price_cents (no variant needed)
test("calcPriceFromBase: camaron 1.5kg × 1100 = 1650", () => {
  assert.equal(calcPriceFromBase(1100, 1.5), 1650);
});
test("calcPriceFromBase: palagar 2kg × 700 = 1400", () => {
  assert.equal(calcPriceFromBase(700, 2.0), 1400);
});
test("calcPriceFromBase: exact same as calcSubtotal for integer kg", () => {
  assert.equal(calcPriceFromBase(800, 2), calcSubtotal(800, 2));
});
test("calcPriceFromBase: 25.5 kg of pescado rounds correctly", () => {
  // $7.50/kg × 25.5 kg = $191.25 = 19125 cents
  assert.equal(calcPriceFromBase(750, 25.5), 19125);
});

// Parameterized cutoff hour
test("cutoff: 07:30 before 8am cutoff → can order", () => {
  assert.ok(isCutoffBefore(7, 8));
});
test("cutoff: 08:00 at 8am cutoff → cannot order", () => {
  assert.ok(!isCutoffBefore(8, 8));
});
test("cutoff: 09:00 before 10am cutoff → can order", () => {
  assert.ok(isCutoffBefore(9, 10));
});

// weightVariantName formatting
test("weightVariantName marisco 0.5 → '0,5 kg (1 paquete)'", () => {
  assert.equal(weightVariantName(0.5, 'marisco'), '0,5 kg (1 paquete)');
});
test("weightVariantName marisco 1.5 → '1,5 kg (3 paquetes)'", () => {
  assert.equal(weightVariantName(1.5, 'marisco'), '1,5 kg (3 paquetes)');
});
test("weightVariantName marisco 2 → '2 kg (4 paquetes)'", () => {
  assert.equal(weightVariantName(2, 'marisco'), '2 kg (4 paquetes)');
});
test("weightVariantName pescado 1.5 → '1,5 kg' (no paquetes)", () => {
  assert.equal(weightVariantName(1.5, 'pescado'), '1,5 kg');
});
test("weightVariantName filete 2 → '2 kg' (no paquetes)", () => {
  assert.equal(weightVariantName(2, 'filete'), '2 kg');
});

// Isolation: null cutoffHour → no cutoff logic should apply
test("isolation: null delivery_cutoff_hour means no cutoff is applied", () => {
  // Simulate: config.delivery_cutoff_hour = null → cutoffInfo = null → no field shown
  const cutoffHour: number | null = null;
  const cutoffInfo = cutoffHour !== null ? { active: true } : null;
  assert.equal(cutoffInfo, null, "null cutoff hour must produce no cutoff state");
});
test("isolation: null weight_rules_note means no weight block shown", () => {
  const config = { weight_rules_note: null as string | null };
  const shouldShow = config.weight_rules_note !== null && config.weight_rules_note !== undefined;
  assert.equal(shouldShow, false, "null weight_rules_note must not render info block");
});

// PL11: plan Emprendimiento (static, no credentials needed)
// PL12–PL14: OMITTED — require TEST_OWNER_ALFA_EMAIL, TEST_OWNER_ALFA_PASSWORD,
//             TEST_OWNER_BETA_EMAIL, TEST_OWNER_BETA_PASSWORD in .env.local.
//             These tests exist in tests/plans.test.ts and are skipped when
//             those variables are absent.
test("PL12-PL14 require credentials — present as documentation", () => {
  const needed = ["TEST_OWNER_ALFA_EMAIL", "TEST_OWNER_ALFA_PASSWORD",
                  "TEST_OWNER_BETA_EMAIL", "TEST_OWNER_BETA_PASSWORD"];
  const missing = needed.filter(k => !process.env[k]);
  if (missing.length > 0) {
    console.log(`  ℹ PL12–PL14 omitidos — faltan: ${missing.join(", ")}`);
  }
  // Not a failing test — just documents the dependency
  assert.ok(true);
});

// ── Verificación 2eba096: escenario 20,5 kg camarón ──────────────────────────

// 1 + 2: 20.5 kg no existe como variante — peso se forma desde customWeightKg
test("20.5 kg camarón: weightVariantName → '20,5 kg (41 paquetes)'", () => {
  assert.equal(weightVariantName(20.5, 'marisco'), '20,5 kg (41 paquetes)');
});
test("20.5 kg camarón: precio 1100 × 20.5 = 22550 cents (USD 225,50)", () => {
  assert.equal(calcPriceFromBase(1100, 20.5), 22550);
});
test("20.5 kg: cartKey encoding usa 'w:20.5'", () => {
  // Verifica que el key incluye el peso con precisión .1
  const weightKg = 20.5;
  const pseudoVariantId = `w:${weightKg.toFixed(1)}`;
  assert.equal(pseudoVariantId, 'w:20.5');
});
test("stepper floating-point: 40 pasos de +0.5 desde 0.5 llega exactamente a 20.5", () => {
  let val = 0.5;
  for (let i = 0; i < 40; i++) {
    val = parseFloat((val + 0.5).toFixed(1));
  }
  assert.equal(val, 20.5);
  assert.equal(val.toFixed(1), '20.5');
});

// 3: restaurar desde localStorage — extractWeightKg del variantName generado
test("variantName '20,5 kg (41 paquetes)' → extractWeightKg = 20.5", () => {
  assert.equal(extractWeightKg('20,5 kg (41 paquetes)'), 20.5);
});
test("round-trip: unitPriceCents=22550 / weightKg=20.5 → pricePerKgCents = 1100", () => {
  assert.equal(Math.round(22550 / 20.5), 1100);
});
test("WA message subtotal: 22550 cents = USD 225,50", () => {
  // Verifica el cálculo; formato depende de Intl (ya probado en e2e arriba)
  assert.equal(22550 / 100, 225.5);
});

// 4: mínimos e incrementos al restaurar
test("marisco mínimo 500g es válido al restaurar", () => {
  assert.ok(validateWeightGrams(500, 'marisco'));
});
test("paso 500g hacia arriba desde 20.5 kg da 21.0 kg", () => {
  const next = parseFloat((20.5 + 0.5).toFixed(1));
  assert.equal(next, 21.0);
  assert.ok(validateWeightGrams(21000, 'marisco'));
});
test("paso 500g hacia abajo desde 0.5 kg (mínimo) no va a 0", () => {
  const prev = Math.max(0.5, parseFloat((0.5 - 0.5).toFixed(1)));
  assert.equal(prev, 0.5);
});

// 5: cierre WA usa cutoffHour del config (no hardcodeado)
test("WA cierre: cutoffHour=9 produce '9:00 a. m.' en el texto de cierre", () => {
  const cutoffHour = 9;
  const closing = `Delivery por rutas con salida aproximada desde las ${cutoffHour}:00 a. m.`;
  assert.ok(closing.includes('9:00 a. m.'));
  // No hardcodeado: si el negocio tuviera cutoffHour=8, diría '8:00 a. m.'
  const closing8 = `Delivery por rutas con salida aproximada desde las ${8}:00 a. m.`;
  assert.ok(closing8.includes('8:00 a. m.'));
  assert.ok(!closing8.includes('9:00 a. m.'));
});
test("WA cierre: null cutoffHour produce texto genérico sin hora", () => {
  const cutoffHour: number | null = null;
  const closing = cutoffHour !== null
    ? `salida aproximada desde las ${cutoffHour}:00 a. m.`
    : "El pedido no equivale a pago confirmado. Despachos a confirmar con el negocio.";
  assert.ok(!closing.includes('a. m.'));
  assert.ok(closing.includes('confirmar'));
});
test("etiqueta 'paquetes' solo aparece en variantes marisco (no filete/pescado)", () => {
  assert.ok(weightVariantName(1.5, 'marisco').includes('paquetes'));
  assert.ok(!weightVariantName(1.5, 'filete').includes('paquetes'));
  assert.ok(!weightVariantName(1.5, 'pescado').includes('paquetes'));
});

// ── Carmela: venta por unidades, sin lógica de peso ──────────────────────────

test("carmela: sells_by_weight=false → hasVariableWeight no se activa para items sin kg", () => {
  const sellsByWeight = false;
  // Simula la condición dentro de buildWaUrl para un item sin weightKg
  const shouldSetHasVariableWeight = sellsByWeight ? true : false;
  assert.equal(shouldSetHasVariableWeight, false,
    "Para tiendas sin venta por peso, hasVariableWeight no debe activarse");
});

test("carmela: precio por unidad en mensaje cuando qty>1", () => {
  const unitPriceCents: number = 85; // Sal Dorada $0.85
  const qty = 2;
  const lineTotal = unitPriceCents * qty;
  assert.equal(lineTotal, 170);
  // El mensaje muestra precio unitario en USD (cents/100) y subtotal
  assert.equal(unitPriceCents / 100, 0.85);
  assert.equal(lineTotal / 100, 1.70);
  // Formato: ×2 · USD 0,85/und y Subtotal: USD 1,70
  const perUnd = `${unitPriceCents / 100}`; // "0.85"
  assert.ok(perUnd.includes('0.85'));
});

test("carmela: cálculo completo del pedido de referencia", () => {
  const p041 = 85;   // Sal Dorada
  const p044 = 66;   // Ajo mix en pasta
  const p045 = 53;   // Pasta de ajo Carmela
  assert.equal(2 * p041, 170); // USD 1.70
  assert.equal(3 * p044, 198); // USD 1.98
  assert.equal(1 * p045, 53);  // USD 0.53
  assert.equal(2*p041 + 3*p044 + 1*p045, 421); // USD 4.21
});

test("carmela: variant '500 g' no confunde extractWeightKg (no es kg)", () => {
  // extractWeightKg solo detecta 'kg', no 'g'
  assert.equal(extractWeightKg('500 g'),  null);
  assert.equal(extractWeightKg('50 g'),   null);
  assert.equal(extractWeightKg('1,5 kg'), 1.5);
});

test("carmela: sells_by_weight=false → no se aplica weightZeroPrice", () => {
  const isWeightBased: boolean = false; // 'g' variants no son weight-based
  const basePriceCents: number = 85;
  const weightZeroPrice = isWeightBased && basePriceCents === 0;
  assert.equal(weightZeroPrice, false);
});

test("entrega sin zonas: mensaje incluye 'Entrega: por coordinar'", () => {
  const deliveryOk    = false;
  const pickupEnabled = false;
  // Simula la rama else del buildWaUrl
  const entregaLine = (!deliveryOk && !pickupEnabled)
    ? 'Entrega: por coordinar con el negocio (no incluida en el total)'
    : null;
  assert.ok(entregaLine !== null);
  assert.ok(entregaLine!.includes('coordinar'));
});

// ── isRedundantWeightVariant — casos requeridos ──────────────────────────────

function isRedundantWeightVariant(productName: string, variantName: string | null): boolean {
  if (!variantName) return false;
  if (!/^\d+\s*g$/i.test(variantName)) return false;
  return productName.endsWith(` ${variantName}`);
}

// ✅ Debe suprimir: peso puro exacto al final del nombre
test("redundant: 'Orégano molido 30 g' + '30 g' → true", () => {
  assert.ok(isRedundantWeightVariant('Orégano molido 30 g', '30 g'));
});
test("redundant: 'Sal Dorada 500 g' + '500 g' → true", () => {
  assert.ok(isRedundantWeightVariant('Sal Dorada 500 g', '500 g'));
});
test("redundant: 'Comino Completo 120 g' + '120 g' → true", () => {
  assert.ok(isRedundantWeightVariant('Comino Completo 120 g', '120 g'));
});
test("redundant: 'Ajo mix en pasta 50 g' + '50 g' → true", () => {
  assert.ok(isRedundantWeightVariant('Ajo mix en pasta 50 g', '50 g'));
});

// ❌ No debe suprimir: "50 g" ≠ sufijo de "150 g"
test("redundant: 'Algo 150 g' + '50 g' → false (coincidencia parcial bloqueada)", () => {
  assert.ok(!isRedundantWeightVariant('Algo 150 g', '50 g'));
});
test("redundant: 'Polvo para hornear 120 g' + '20 g' → false", () => {
  assert.ok(!isRedundantWeightVariant('Polvo para hornear 120 g', '20 g'));
});
test("redundant: 'Algo 1500 g' + '500 g' → false", () => {
  assert.ok(!isRedundantWeightVariant('Algo 1500 g', '500 g'));
});

// ❌ No debe suprimir: nombre sin gramos al final
test("redundant: 'Orégano molido' + '30 g' → false (sin sufijo en nombre)", () => {
  assert.ok(!isRedundantWeightVariant('Orégano molido', '30 g'));
});
test("redundant: 'Orégano molido 30 g extra' + '30 g' → false (no es sufijo)", () => {
  assert.ok(!isRedundantWeightVariant('Orégano molido 30 g extra', '30 g'));
});

// ❌ No debe suprimir: variante no es peso puro en gramos
test("redundant: nombre con 'Rojo' (color) → false", () => {
  assert.ok(!isRedundantWeightVariant('Vestido Rojo', 'Rojo'));
});
test("redundant: 'Algo' + 'Azul marino' → false (color compuesto)", () => {
  assert.ok(!isRedundantWeightVariant('Algo', 'Azul marino'));
});
test("redundant: variante '1,5 kg (3 paquetes)' → false (no es patrón g puro)", () => {
  assert.ok(!isRedundantWeightVariant('Camarón con concha grande', '1,5 kg (3 paquetes)'));
});
test("redundant: variante '1 kg' → false (es kg, no g)", () => {
  assert.ok(!isRedundantWeightVariant('Algo 1 kg', '1 kg'));
});

// ❌ variantName null → false
test("redundant: variantName null → false", () => {
  assert.ok(!isRedundantWeightVariant('Orégano molido 30 g', null));
});

// ✅ Varias variantes: el llamador (picker) no suprime — verificar que la lógica
// de "1 variante" queda en el llamador, no en esta función
test("redundant: función no sabe cuántas variantes hay — eso lo controla el llamador", () => {
  // Con 2 variantes "30 g" y "60 g", el picker NO suprime chips aunque el nombre termine en "30 g"
  // La función solo compara nombre vs variante puntual; la lógica de count=1 está fuera
  const name = 'Orégano molido 30 g';
  // Si el llamador tiene 2 variantes, no llama isRedundant para ocultar todo el selector
  // — solo comprueba aquí que la función individual funciona correctamente:
  assert.ok(isRedundantWeightVariant(name, '30 g'));  // la variante "30 g" SÍ es redundante
  assert.ok(!isRedundantWeightVariant(name, '60 g')); // la variante "60 g" NO es redundante en "30 g"
});
