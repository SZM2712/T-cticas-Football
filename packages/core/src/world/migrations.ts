// Migraciones encadenadas del estado: v(n) → v(n+1). Cada una tiene su test con un
// estado de la versión anterior (packages/core/test/migrations.test.ts).

import { SAVE_VERSION } from "../config/generation";
import { purgeRetired } from "../development/purge";
import { ensureJournalistsFor } from "../media/journalists";
import { emptyMedia } from "../media/state";
import { emptyEconomy } from "../economy/state";
import { ensureClubOffice } from "../economy/board";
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
};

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
