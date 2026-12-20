// Contratos del libro de solicitudes (Arquitectura v2.1, §5 y §13): comandos del jugador,
// solicitudes con clave de idempotencia y resoluciones. Viven en el estado del mundo; la bandeja
// de sesión (tokens de la UI) no: está en `commands/inbox.ts` y fuera del hash.

import type { ActionRequestId, CausalPos, CommandId, EventId, ResolutionId, SystemId } from "./types";

/** Comando lógico del jugador: lo que decidió, en orden de llegada. */
export interface CommandRecord {
  id: CommandId;
  action: string;
  actionV: number;
  /** Autor (mánager humano) si lo indicó. */
  by?: string;
  params: unknown;
  paramsHash: string;
  pos: CausalPos;
}

export type IdempotencyKey = string;

export interface ActionRequest {
  id: ActionRequestId;
  key: IdempotencyKey;
  origin: { kind: "command"; id: CommandId } | { kind: "decision"; id: string };
  ordinal: number;
  target: SystemId;
  action: string;
  actionV: number;
  paramsHash: string;
  pos: CausalPos;
}

export interface RequestLedgerEntry {
  key: IdempotencyKey;
  paramsHash: string;
  request: ActionRequestId;
  status: "pending" | "resolved";
  resolution?: ResolutionId;
}

export type ResolutionStatus = "accepted" | "modified" | "rejected" | "noop";

export interface Resolution {
  id: ResolutionId;
  request: ActionRequestId;
  pos: CausalPos;
  status: ResolutionStatus;
  /** Obligatorio en `modified` y `rejected` (clave i18n del motivo). */
  reason?: string;
  events: EventId[];
}

/** Libro de solicitudes del núcleo (no pertenece a ningún sistema de dominio). */
export interface Ledger {
  commands: Record<string, CommandRecord>;
  requests: Record<string, ActionRequest>;
  keys: Record<IdempotencyKey, RequestLedgerEntry>;
  resolutions: Record<string, Resolution>;
}

export const emptyLedger = (): Ledger => ({ commands: {}, requests: {}, keys: {}, resolutions: {} });
