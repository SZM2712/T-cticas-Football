// Libro de solicitudes (Arquitectura v2.1, §5 "Solicitud e idempotencia", capa 1, y §13).
//
// Camino único de toda acción, humana o de la IA: origen (comando o decisión) → solicitud con
// clave de idempotencia y huella de parámetros → resolución por el sistema dueño → hechos.
// Garantía (R5): una misma clave produce como mucho un efecto mecánico. Misma clave y misma
// huella devuelve la resolución existente; misma clave y otra huella es `core.key_conflict` y
// no toca el estado.

import type { World } from "../types/domain";
import { nextId } from "../world/ids";
import { hashJson } from "../hash/canonical";
import { emit, inStep, nextPos } from "./log";
import type { ActionRequest, CommandRecord, Resolution, ResolutionStatus } from "./ledgerTypes";
import type { ActionRequestId, CommandId, EventId, ResolutionId, SystemId } from "./types";

/** Diagnósticos del libro: no son hechos de dominio (los tests exigen cero salvo provocados). */
export interface LedgerDiagnostics {
  duplicate: number;
  keyConflict: number;
}
const diagnostics = new WeakMap<World, LedgerDiagnostics>();
export function ledgerDiagnostics(world: World): LedgerDiagnostics {
  let d = diagnostics.get(world);
  if (!d) diagnostics.set(world, (d = { duplicate: 0, keyConflict: 0 }));
  return d;
}

/** Registra un comando del jugador en la ventana `commands` del día abierto. */
export function recordCommand(world: World, action: string, actionV: number, params: unknown, by: string | undefined): CommandRecord {
  const pos = nextPos(world);
  const id = nextId<CommandId>(world, "cmd", 6);
  const rec: CommandRecord = { id, action, actionV, params: JSON.parse(JSON.stringify(params)) as unknown, paramsHash: hashJson(params), pos };
  if (by) rec.by = by;
  world.ledger.commands[id] = rec;
  return rec;
}

export type OpenResult =
  | { kind: "new"; request: ActionRequest }
  | { kind: "duplicate"; request: ActionRequest; resolution?: Resolution }
  | { kind: "keyConflict" };

/**
 * Abre una solicitud. La clave es `${origen}/${acción}@${versión}/${ordinal}`: el mismo origen
 * pidiendo la misma acción dos veces con el mismo ordinal es la misma intención.
 */
export function openRequest(
  world: World, origin: ActionRequest["origin"], ordinal: number, target: SystemId, action: string, actionV: number, params: unknown,
): OpenResult {
  const key = `${origin.id}/${action}@${actionV}/${ordinal}`;
  const paramsHash = hashJson(params);
  const existing = world.ledger.keys[key];
  if (existing) {
    if (existing.paramsHash !== paramsHash) {
      ledgerDiagnostics(world).keyConflict++;
      return { kind: "keyConflict" };
    }
    ledgerDiagnostics(world).duplicate++;
    const request = world.ledger.requests[existing.request]!;
    const resolution = existing.resolution ? world.ledger.resolutions[existing.resolution] : undefined;
    return resolution ? { kind: "duplicate", request, resolution } : { kind: "duplicate", request };
  }
  const request: ActionRequest = {
    id: nextId<ActionRequestId>(world, "rq", 6), key, origin, ordinal, target, action, actionV, paramsHash, pos: nextPos(world),
  };
  world.ledger.requests[request.id] = request;
  world.ledger.keys[key] = { key, paramsHash, request: request.id, status: "pending" };
  return { kind: "new", request };
}

export interface ResolverOutcome<R> {
  status: Exclude<ResolutionStatus, "rejected"> | "rejected";
  reason?: string;
  value: R;
}

/**
 * Resuelve una solicitud abierta: el resolutor corre en un paso cuya causa es la solicitud
 * (todo lo que emite la cita), y después se confirma la `Resolution` con su lista de hechos,
 * de modo que `solicitud < hechos < resolución` (CO5). Un rechazo emite exactamente un
 * `action.rejected` dirigido a quien pidió.
 */
export function resolveRequest<R>(
  world: World, request: ActionRequest, rejectedBy: string, resolver: () => ResolverOutcome<R>,
): { resolution: Resolution; value: R } {
  const from = world.events.length;
  const outcome = inStep(world, "commands", { kind: "request", id: request.id }, resolver);
  let events: EventId[] = world.events.slice(from).map((e) => e.id);
  if (outcome.status === "rejected") {
    if (events.length) throw new Error(`Resolución rechazada con hechos de efecto (${request.action})`);
    const e = inStep(world, "commands", { kind: "request", id: request.id }, () =>
      emit(world, "action.rejected", { action: request.action, reason: outcome.reason ?? "core.rejected", by: rejectedBy }));
    events = [e.id];
  } else if (outcome.status === "noop") {
    if (events.length) throw new Error(`Resolución noop con hechos (${request.action})`);
  } else if (!events.length) throw new Error(`Resolución ${outcome.status} sin hechos (${request.action})`);
  const resolution: Resolution = {
    id: nextId<ResolutionId>(world, "rr", 6), request: request.id, pos: nextPos(world), status: outcome.status, events,
  };
  if (outcome.reason !== undefined) resolution.reason = outcome.reason;
  if ((outcome.status === "rejected" || outcome.status === "modified") && !resolution.reason) throw new Error("Resolución sin motivo");
  world.ledger.resolutions[resolution.id] = resolution;
  const entry = world.ledger.keys[request.key]!;
  entry.status = "resolved";
  entry.resolution = resolution.id;
  return { resolution, value: outcome.value };
}
