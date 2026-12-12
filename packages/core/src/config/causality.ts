// Diales del planificador causal (Arquitectura v2.1, §2 "Procesamiento por oleadas").

/**
 * Tope de oleadas por fase y día. Una fase que no llega a su barrera en este número de oleadas
 * tiene una cadena de reacciones que no converge: es un error, nunca un corte silencioso.
 * En la 6C.1 no hay suscriptores de dominio y el tope lanza siempre; el aviso registrado de
 * producción llega con los primeros suscriptores (6D).
 */
export const WAVE_CAP_PER_PHASE = 16;
