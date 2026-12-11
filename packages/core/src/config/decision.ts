// Diales numéricos de la selección de decisiones (Arquitectura v2.1, §5 "Selección y
// estabilidad numérica", P1-02). En la 6C.1 solo existen como biblioteca (`math/choice.ts`);
// el motor de decisión que los usa llega en la 6D.2.
// [Pendiente de aprobación: AP-5] Los valores son la propuesta del documento.

/** Máximo de opciones por decisión. Un generador que pueda superarlo no pasa el registro. */
export const DECISION_N_MAX = 32;
/** Cota de la utilidad normalizada: U ∈ [−U_LIM, U_LIM]. */
export const DECISION_U_LIM = 1;
/** Temperatura mínima del softmax: fija el suelo de probabilidad de toda opción viable. */
export const DECISION_TAU_MIN = 0.35;
/** Temperatura máxima: por encima todo sería casi uniforme. */
export const DECISION_TAU_MAX = 2.0;
/** Escala de los pesos enteros: los pesos de las opciones viables suman exactamente S = 2^24. */
export const DECISION_WEIGHT_SCALE = 2 ** 24;
