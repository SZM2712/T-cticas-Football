// Diales del planificador causal (Arquitectura v2.1, §2 "Procesamiento por oleadas").

/**
 * Tope de oleadas por fase y día. Una fase que no llega a su barrera en este número de oleadas
 * tiene una cadena de reacciones que no converge: es un error, nunca un corte silencioso.
 * En la 6C.1 no hay suscriptores de dominio y el tope lanza siempre; el aviso registrado de
 * producción llega con los primeros suscriptores (6D).
 */
export const WAVE_CAP_PER_PHASE = 16;

/**
 * Días de juego que la bandeja de sesión recuerda un token ya resuelto: un reenvío dentro de ese
 * plazo devuelve la respuesta guardada en vez de aplicar el comando otra vez.
 * [Pendiente de aprobación: AP-7] 30 es la propuesta del documento.
 */
export const INBOX_DEDUP_DAYS = 30;
/** Guardados posteriores a la resolución que tienen que existir antes de olvidar un token. */
export const INBOX_MIN_GENERATIONS = 2;
