// Pesos enteros de una decisión y su sorteo (Arquitectura v2.1, P1-02). Biblioteca de la 6C.1;
// la usa el motor de decisión de la 6D.2.
//
// P(a_i) = exp((U_i − U_max)/τ) / Σ_j exp((U_j − U_max)/τ), cuantizado a enteros W_i con
// Σ W_i = S exactamente: W_i = floor(S·w_i/Σw) y el residuo se reparte de uno en uno por mayor
// resto, desempatando por clave. El sorteo es un entero uniforme en [0, S): solo aritmética
// entera, igual en todos los motores.

import { DECISION_N_MAX, DECISION_TAU_MAX, DECISION_TAU_MIN, DECISION_U_LIM, DECISION_WEIGHT_SCALE } from "../config/decision";
import { detExp } from "./detExp";

export interface WeightedOption<K extends string = string> {
  key: K;
  weight: number;
}

/** Orden de las claves: por unidades UTF-16, independiente de la configuración regional. */
const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Pesos enteros de las opciones viables. Lanza si hay más de N_max opciones, claves repetidas,
 * utilidades fuera de [−U_lim, U_lim] o una temperatura fuera de rango: son errores de quien
 * genera las opciones, nunca se corrigen en silencio.
 */
export function quantizeWeights<K extends string>(options: readonly { key: K; utility: number }[], tau: number): WeightedOption<K>[] {
  const n = options.length;
  if (n === 0) throw new RangeError("quantizeWeights: sin opciones viables");
  if (n > DECISION_N_MAX) throw new RangeError(`quantizeWeights: ${n} opciones (máximo ${DECISION_N_MAX})`);
  if (!(tau >= DECISION_TAU_MIN && tau <= DECISION_TAU_MAX)) throw new RangeError(`quantizeWeights: temperatura fuera de rango (${tau})`);
  const sorted = [...options].sort((a, b) => byKey(a.key, b.key));
  for (let i = 1; i < n; i++) if (sorted[i]!.key === sorted[i - 1]!.key) throw new RangeError(`quantizeWeights: clave repetida (${sorted[i]!.key})`);
  let uMax = -Infinity;
  for (const o of sorted) {
    if (!(o.utility >= -DECISION_U_LIM && o.utility <= DECISION_U_LIM)) throw new RangeError(`quantizeWeights: utilidad fuera de rango (${o.key})`);
    if (o.utility > uMax) uMax = o.utility;
  }
  const w = sorted.map((o) => detExp((o.utility - uMax) / tau));
  let sum = 0;
  for (const x of w) {
    if (!(x > 0) || !Number.isFinite(x)) throw new RangeError("quantizeWeights: peso no finito o no positivo");
    sum += x;
  }
  const S = DECISION_WEIGHT_SCALE;
  const exact = w.map((x) => (S * x) / sum);
  const W = exact.map((x) => Math.floor(x));
  let residue = S - W.reduce((s, x) => s + x, 0);
  // Mayor resto primero; empate por clave (ya están ordenadas por clave: el índice desempata).
  const order = exact.map((x, i) => ({ i, rest: x - W[i]! })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (let j = 0; residue > 0; j++, residue--) W[order[j % n]!.i]! += 1;
  return sorted.map((o, i) => {
    if (W[i]! < 1) throw new RangeError(`quantizeWeights: peso entero nulo (${o.key})`);
    return { key: o.key, weight: W[i]! };
  });
}

/** Elige una opción con un entero u ∈ [0, S) recorriendo las opciones ordenadas por clave. */
export function pickWeighted<K extends string>(weights: readonly WeightedOption<K>[], u: number): K {
  const S = DECISION_WEIGHT_SCALE;
  if (!Number.isInteger(u) || u < 0 || u >= S) throw new RangeError(`pickWeighted: u fuera de [0, S) (${u})`);
  let acc = 0;
  for (const o of weights) {
    acc += o.weight;
    if (u < acc) return o.key;
  }
  throw new RangeError("pickWeighted: los pesos no suman S");
}
