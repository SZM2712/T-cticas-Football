// Exponencial determinista (Arquitectura v2.1, P1-02). `Math.exp` no está especificada con
// exactitud por ECMAScript: dos motores pueden diferir en el último bit y cambiar un sorteo.
// `detExp` solo usa + − × ÷ y Math.round, que IEEE 754 redondea igual en todos los motores.
//
// Método: reducción de rango x = k·ln2 + r con |r| ≤ ln2/2 (Cody–Waite, ln2 partido en dos para
// no perder precisión), exp(r) con un polinomio de Taylor de grado 14 evaluado por Horner, y
// 2^k por multiplicaciones exactas. Error relativo frente a Math.exp ≤ 1e-12 (test V-DEC-7).

/** Parte alta de ln 2: 32 bits de mantisa, así k·LN2_HI es exacto para |k| < 2^20. */
const LN2_HI = 0.6931471803691238;
/** Resto de ln 2 tras LN2_HI. */
const LN2_LO = 1.9082149292705877e-10;
const INV_LN2 = 1.4426950408889634;
/** Dominio admitido: fuera de él el resultado no sería un double normal (desborde o subnormal). */
export const DET_EXP_MIN = -708;
export const DET_EXP_MAX = 709;

/** 1/n! para n = 14..1, en orden de Horner. Literales: todos los motores los leen igual. */
const COEFS = [
  1 / 87178291200, 1 / 6227020800, 1 / 479001600, 1 / 39916800, 1 / 3628800, 1 / 362880, 1 / 40320,
  1 / 5040, 1 / 720, 1 / 120, 1 / 24, 1 / 6, 1 / 2, 1,
];

/** 2^k exacto para k entero en el rango de los doubles normales. */
function pow2(k: number): number {
  let result = 1;
  let base = k < 0 ? 0.5 : 2;
  let n = k < 0 ? -k : k;
  while (n > 0) {
    if (n & 1) result *= base;
    base *= base;
    n >>= 1;
  }
  return result;
}

export function detExp(x: number): number {
  if (!Number.isFinite(x) || x < DET_EXP_MIN || x > DET_EXP_MAX) throw new RangeError(`detExp: fuera de dominio (${x})`);
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  let p = 0;
  for (const c of COEFS) p = p * r + c;
  const er = p * r + 1;
  // 2^k puede desbordar por sí solo cerca de los extremos: se reparte en dos factores.
  const half = k >> 1;
  return er * pow2(half) * pow2(k - half);
}
