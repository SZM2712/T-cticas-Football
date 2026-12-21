// Migraciones encadenadas del estado: v(n) → v(n+1). Cada una tiene su test con un
// estado de la versión anterior (packages/core/test/migrations.test.ts).

import { SAVE_VERSION } from "../config/generation";
import { purgeRetired } from "../development/purge";
import { ensureJournalistsFor } from "../media/journalists";
import { emptyMedia } from "../media/state";
import { emptyEconomy } from "../economy/state";
import { ensureClubOffice } from "../economy/board";
import { emptyLedger } from "../events/ledgerTypes";
import { eventActors } from "../events/log";
import { EVENT_REGISTRY, isEventType } from "../events/registry";
import type { World } from "../types/domain";
import type { GameDay } from "../types/ids";

type AnyWorld = Record<string, unknown> & { meta: { saveVersion: number; today: number } };
type Migration = (w: AnyWorld) => void;

const MIGRATIONS: Record<number, Migration> = {
  // v1 → v2 (Fase 2): motor de partido. Forma física con fecha, sanciones, trayectoria,
  // planes tácticos, estadísticas por competición y resultados con goleadores y tarjetas.
  1: (w) => {
    w.stats ??= {};
    w.tactics ??= {};
    for (const p of Object.values(w.players as Record<string, Record<string, unknown>>)) {
      p.fitnessDay ??= w.meta.today as GameDay;
      p.suspensions ??= [];
      p.career ??= [];
    }
    for (const m of Object.values(w.matches as Record<string, { result?: Record<string, unknown> }>)) {
      if (!m.result) continue;
      const r = m.result;
      r.engine = "quick";
      delete r.quick;
      r.goals ??= [];
      r.cards ??= [];
    }
  },
  // v2 → v3 (Fase 3): desarrollo. Historial de CA, minutos recientes, efectos del plan,
  // planes individuales, creencias de ojeadores y atributos de nutricionista y preparador.
  2: (w) => {
    w.plans ??= {};
    w.scouting ??= {};
    for (const p of Object.values(w.players as Record<string, { development: Record<string, unknown> }>)) {
      const d = p.development;
      d.caMonthly ??= [];
      d.caYearly ??= [];
      d.monthMinutes ??= 0;
      d.recentMinutes ??= 0;
      d.recoveryMult ??= 1;
      d.injuryRiskDelta ??= 0;
    }
    for (const s of Object.values(w.staff as Record<string, { attributes: Record<string, unknown> }>)) {
      s.attributes.nutrition ??= 8;
      s.attributes.conditioning ??= 8;
    }
  },
  // v3 → v4 (Fase 4): vestuario. Mánagers humanos, relaciones, confianza, memoria episódica,
  // promesas, buzón, estado del vestuario y sal de turno. Todo empieza vacío: el vestuario
  // de un club se crea cuando un humano toma el mando.
  3: (w) => {
    w.managers ??= {};
    w.relationships ??= {};
    w.trust ??= {};
    w.memories ??= {};
    w.commitments ??= {};
    w.inbox ??= [];
    w.dressing ??= {};
    w.salts ??= {};
  },
  // v4 → v5 (Fase 4, revisión): reuniones con la plantilla y apoyo a la táctica en cada vestuario.
  4: (w) => {
    for (const dr of Object.values(w.dressing as Record<string, Record<string, unknown>>)) {
      dr.meetings ??= [];
      dr.buyIn ??= {};
    }
  },
  // v5 → v6 (Fase 5): medios, redes y disciplina. Todo empieza vacío; los periodistas de una
  // nación se crean cuando un humano dirige un club de ella.
  5: (w) => {
    w.media ??= emptyMedia();
    for (const m of Object.values(w.managers as Record<string, { clubId: string | null }>)) {
      if (m.clubId) ensureJournalistsFor(w as unknown as World, m.clubId);
    }
  },
  // v6 → v7 (Fase 6): economía, mercado, directiva, negocio y mercado de entrenadores. Todo
  // empieza vacío; la directiva y el negocio de un club se crean con su primer humano.
  6: (w) => {
    w.economy = { ...emptyEconomy(), ...(w.economy as object | undefined) };
    // Premios anuales (Fase 6A).
    (w.media as { awards?: unknown[] }).awards ??= [];
    for (const m of Object.values(w.managers as Record<string, { clubId: string | null }>)) {
      if (m.clubId) ensureClubOffice(w as unknown as World, m.clubId as never);
    }
  },
  // v7 → v8 (Fase 6A): los retirados salen del guardado; los históricos quedan como exjugadores.
  7: (w) => {
    w.formerPlayers ??= {};
    const world = w as unknown as World;
    purgeRetired(world, world.meta.season);
  },
  // v8 → v9: el día empieza con las órdenes del jugador. `meta.today` pasa de ser el último día
  // simulado a ser el día abierto, el que está por jugarse: las órdenes llevan su fecha y le
  // afectan. Los guardados de antes eran siempre entre días, así que se abre el siguiente.
  8: (w) => {
    w.meta.today += 1;
  },
  // v9 → v10 (6C.1): hechos con causalidad. Cada evento antiguo `{day, type, data}` pasa a
  // DomainEvent con ID `ev_` (por su orden en la bitácora), posición (día, seq) y causa
  // `core.migrated`; los actores pasan a persona/institución/colectivo y llegan el reloj causal
  // y el libro de solicitudes vacío.
  9: (w) => migrateEventsV10(w),
  // v10 → v11: renovaciones negociadas. Llega el registro de negociaciones de renovación, vacío
  // (las renovaciones de antes se cerraban al instante y no dejaban nada pendiente).
  10: (w) => {
    const eco = w.economy as Record<string, unknown> | undefined;
    if (eco && !eco.renewals) eco.renewals = {};
  },
};

type LegacyEvent = { day: number; type: string; data?: Record<string, unknown> };

/** ID `ev_` del evento antiguo de índice `i` (las referencias "ev:i" eran índices desde 0). */
const legacyEventId = (i: number) => `ev_${String(i + 1).padStart(7, "0")}`;

/** Renombres de payload entre la bitácora antigua y el registro v1. */
function upcastLegacy(type: string, data: Record<string, unknown>): { type: string; payload: Record<string, unknown> } {
  // El mismo nombre servía para dos hechos: la renovación de un jugador por el mánager y la del
  // propio mánager por su directiva. El primero tiene nombre propio ahora.
  if (type === "manager.renewed" && "player" in data) return { type: "manager.playerRenewed", payload: data };
  // El desglose de la crisis iba mezclado con el resto de campos.
  if (type === "club.crisis") {
    const { club, cause, profile, ...parts } = data;
    return { type, payload: { club, cause, profile, parts } };
  }
  return { type, payload: data };
}

function migrateEventsV10(w: AnyWorld): void {
  const legacy = (w.events as LegacyEvent[] | undefined) ?? [];
  const events: unknown[] = [];
  let day = Number.NEGATIVE_INFINITY;
  let seq = 0;
  legacy.forEach((old, i) => {
    const { type, payload } = upcastLegacy(old.type, old.data ?? {});
    if (!isEventType(type)) throw new Error(`Migración v10: tipo de hecho sin registrar (${type})`);
    // La posición causal no retrocede: un evento antiguo con fecha anterior al previo (los había
    // emitidos con un día pasado) queda en el día del previo, detrás de él.
    if (old.day > day) {
      day = old.day;
      seq = 0;
    }
    const spec = EVENT_REGISTRY[type];
    events.push({
      id: legacyEventId(i), day, phase: spec.phase, seq: seq++, type, v: spec.v, source: spec.source,
      actors: eventActors(type, payload), cause: { kind: "rule", rule: "core.migrated" }, antecedents: [], scopes: [], tier: spec.tier,
      payload,
    });
  });
  w.events = events;
  (w.idCounters as Record<string, number>).ev = legacy.length;
  // El reloj apunta a la siguiente posición libre (`seq` empieza en 0 cada día y es denso).
  w.causal = legacy.length ? { day, seq, deferred: [] } : { day: w.meta.today, seq: 0, deferred: [] };
  w.ledger = emptyLedger();

  // Referencias a hechos desde la prensa y el comité: "ev:i" → ID nuevo.
  const media = w.media as { narratives?: Record<string, { facts: string[] }>; cases?: Record<string, { facts: string[] }> } | undefined;
  for (const holder of [...Object.values(media?.narratives ?? {}), ...Object.values(media?.cases ?? {})]) {
    holder.facts = holder.facts.map((f) => {
      const m = /^ev:(\d+)$/.exec(f);
      return m ? legacyEventId(Number(m[1])) : f;
    });
  }

  // Actores de los recuerdos: jugador y mánager son personas; el club, una institución.
  for (const mem of Object.values((w.memories as Record<string, { about?: { kind: string; id: string }[] }> | undefined) ?? {})) {
    for (const a of mem.about ?? []) a.kind = a.kind === "club" ? "institution" : a.kind === "player" || a.kind === "manager" ? "person" : a.kind;
  }
}

/** Lleva un estado guardado de cualquier versión anterior a la actual. */
export function migrateWorld(raw: unknown): World {
  const w = raw as AnyWorld;
  if (w.meta.saveVersion > SAVE_VERSION) throw new Error(`Guardado de una versión más nueva (${w.meta.saveVersion})`);
  while (w.meta.saveVersion < SAVE_VERSION) {
    const step = MIGRATIONS[w.meta.saveVersion];
    if (!step) throw new Error(`Falta la migración desde la versión ${w.meta.saveVersion}`);
    step(w);
    w.meta.saveVersion++;
  }
  return w as unknown as World;
}
