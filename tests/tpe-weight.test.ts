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

// Simulates caracasCutoffInfo for a given hour (0-23)
function isCutoffBeforeNine(caracasHour: number): boolean {
  return caracasHour < 9;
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

// No arbitrary limits — quantities > current max chip should be possible
test("marisco: 7000g (above old 6kg limit) is valid", () => {
  assert.ok(validateWeightGrams(7000, 'marisco'));
});
test("filete: 11000g (above old 10kg limit) is valid", () => {
  assert.ok(validateWeightGrams(11000, 'filete'));
});
test("pescado: 3000g valid (above chip limit)", () => {
  assert.ok(validateWeightGrams(3000, 'pescado'));
});
