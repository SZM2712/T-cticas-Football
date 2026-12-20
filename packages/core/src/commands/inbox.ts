// Bandeja de comandos de la sesión (Arquitectura v2.1, §5 "Solicitud e idempotencia", capas 2 y 3).
//
// La UI envía cada intención en un sobre con un `clientToken` aleatorio (lo genera `apps/web` con
// `crypto.randomUUID`). La bandeja relaciona token → comando y guarda la respuesta:
//   - token desconocido: se aplica el comando (capa 1 en el libro del mundo) y se apunta;
//   - mismo token y misma huella (doble clic, reenvío tras perder la respuesta): se devuelve la
//     respuesta guardada, sin volver a resolver;
//   - mismo token con otra huella: `token_conflict`, sin tocar el estado.
//
// La bandeja NO es parte del mundo: el token es aleatorio y, si entrara en el hash, rompería el
// determinismo (V-IDEM-7). Se guarda en el bloque de sesión, en la misma transacción que el mundo.
// Son datos planos para poder serializarla con el guardado.

import { INBOX_DEDUP_DAYS, INBOX_MIN_GENERATIONS } from "../config/causality";
import { hashJson } from "../hash/canonical";
import type { CommandId, ResolutionId } from "../events/types";
import type { Game } from "../engine/game";
import type { GameDay } from "../types/ids";
import type { ManagerId } from "../types/social";
import { applyCommand, type Command, type CommandResult } from "./index";

/** Lo que envía la UI. */
export interface CommandEnvelope {
  clientToken: string;
  cmd: Command;
  by?: ManagerId;
}

export interface InboxEntry {
  paramsHash: string;
  command: CommandId;
  /** Con la resolución síncrona actual, una entrada nace resuelta; `pending` queda para la 6C.2. */
  status: "pending" | "resolved";
  resolution?: ResolutionId;
  /** Respuesta guardada para repetirla tal cual. */
  result: CommandResult;
  resolvedDay: GameDay;
  /** Generación guardada vigente al resolverse. */
  resolvedGeneration: number;
}

export interface SessionInbox {
  entries: Record<string, InboxEntry>;
  /** Número de guardados hechos (lo sube `markSaved`). */
  generation: number;
  /** Diagnósticos (no son hechos de dominio; los tests exigen cero salvo provocados). */
  diagnostics: { replayed: number; tokenConflict: number };
}

export const emptyInbox = (): SessionInbox => ({ entries: {}, generation: 0, diagnostics: { replayed: 0, tokenConflict: 0 } });

/** Respuesta de la bandeja; `result` es siempre un `CommandResult` para que la UI lo trate igual. */
export interface SubmitResult {
  status: "applied" | "replayed" | "token_conflict" | "refused";
  result: CommandResult;
}

/**
 * Envía un comando por la bandeja. Con un partido en directo sin cerrar el día está suspendido
 * a mitad (R4): la ventana de órdenes ya pasó y no se acepta nada, sin tocar el estado ni la
 * bandeja (el token sigue libre para reenviarlo después).
 */
export function submitCommand(game: Game, inbox: SessionInbox, env: CommandEnvelope): SubmitResult {
  const paramsHash = hashJson(env.by === undefined ? { cmd: env.cmd } : { cmd: env.cmd, by: env.by });
  const known = inbox.entries[env.clientToken];
  if (known) {
    if (known.paramsHash !== paramsHash) {
      inbox.diagnostics.tokenConflict++;
      return { status: "token_conflict", result: { ok: false, error: "error.tokenConflict" } };
    }
    inbox.diagnostics.replayed++;
    return { status: "replayed", result: known.result };
  }
  if (game.live) return { status: "refused", result: { ok: false, error: "error.liveMatchPending" } };
  const result = applyCommand(game.world, env.cmd, env.by);
  const entry: InboxEntry = {
    paramsHash, command: result.command!, status: "resolved", result, resolvedDay: game.world.meta.today, resolvedGeneration: inbox.generation,
  };
  if (result.resolution) entry.resolution = result.resolution;
  inbox.entries[env.clientToken] = entry;
  return { status: "applied", result };
}

/** Se guardó una generación (mundo y bandeja en la misma transacción). */
export function markSaved(inbox: SessionInbox): void {
  inbox.generation++;
}

/**
 * Olvida las entradas resueltas hace más de `INBOX_DEDUP_DAYS` días de juego y con al menos
 * `INBOX_MIN_GENERATIONS` guardados posteriores. Pasado eso, un token repetido es nuevo: los
 * tokens son UUID aleatorios.
 */
export function pruneInbox(inbox: SessionInbox, today: GameDay): void {
  for (const token of Object.keys(inbox.entries).sort()) {
    const e = inbox.entries[token]!;
    if (e.status !== "resolved") continue;
    if (today - e.resolvedDay > INBOX_DEDUP_DAYS && inbox.generation - e.resolvedGeneration >= INBOX_MIN_GENERATIONS) delete inbox.entries[token];
  }
}
