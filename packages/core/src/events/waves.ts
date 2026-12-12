// Planificador por oleadas (Arquitectura v2.1, §2 "Procesamiento por oleadas dentro de una
// fase", "Contrato de diferimiento" y §3 "Referencias dentro de una misma oleada").
//
// Cada fase del día drena su cola de entregas por oleadas:
//   1. Una oleada toma todas las entregas pendientes de la fase, en orden canónico
//      (posición del hecho, orden del sistema, clave de la suscripción), y ejecuta sus manejadores.
//   2. Lo que emiten va a un búfer; nada se confirma durante la oleada.
//   3. Al terminar, el búfer se ordena (topológico por referencias locales y, entre los listos,
//      por la clave canónica: posición de la causa, sistema emisor, suscripción, índice local) y
//      se confirma: `seq` consecutivo y entregas nuevas encoladas.
//   4. Las entregas a la fase en curso van a la oleada siguiente; a fases posteriores, a su fase;
//      a fases ya cerradas, al día siguiente (diferidas, en el estado).
//   5. La fase acaba cuando una oleada no deja nada para ella (barrera). Hay un tope.
//
// Los hechos que confirman los pasos heredados (`emit` directo) entran igual: al drenar, el
// planificador recoge todo lo confirmado desde la última vez y lo reparte. La cola del día vive
// fuera del estado; solo las entregas diferidas se guardan (`world.causal.deferred`). Como solo se
// guarda al cerrar el día o tras un comando, al cargar basta con volver a repartir los hechos del
// día abierto (los de los comandos) sin repetir las entregas de la fase `commands`, que ya corrieron.

import { WAVE_CAP_PER_PHASE } from "../config/causality";
import type { World } from "../types/domain";
import type { GameDay } from "../types/ids";
import { emit, inStep, readEvent, type AnyEvent, type DomainEvent } from "./log";
import { EVENT_REGISTRY, type EventType } from "./registry";
import { SUBSCRIPTIONS, checkSubscriptions, type AnySubscription, type WaveOutput } from "./subscriptions";
import { PHASES, comparePos, phaseIndex, systemIndex, type Antecedent, type Cause, type EventId, type LocalRef, type PhaseKey } from "./types";

/** Una entrega: el hecho y el suscriptor que lo recibe. */
interface Delivery {
  event: EventId;
  sub: AnySubscription;
  /** Venía diferida del día anterior: se borra del estado al ejecutarse. */
  deferred?: true;
}

/** Lo que un manejador dejó en el búfer de la oleada. */
export interface BufferedEmit {
  /** Hecho entregado (la causa, salvo que `cause` sea una referencia local). */
  event: EventId;
  sub: AnySubscription;
  /** Índice local dentro de la entrega: orden de emisión del manejador. */
  local: number;
  type: EventType;
  payload: unknown;
  cause?: LocalRef;
  antecedents: (Omit<Antecedent, "ref"> & { ref: string })[];
  scopes: DomainEvent["scopes"];
}

interface DayQueue {
  day: GameDay;
  /** Siguiente índice de `world.events` por repartir. */
  cursor: number;
  /** Hasta qué índice los hechos ya se entregaron a la fase `commands` (al cargar un guardado). */
  commandsDeliveredUntil: number;
  pending: Partial<Record<PhaseKey, Delivery[]>>;
  closed: Set<PhaseKey>;
}

const queues = new WeakMap<World, DayQueue>();

/** Índice por tipo de las suscripciones, en orden canónico (sistema, clave). */
function byType(subs: readonly AnySubscription[]): Map<EventType, AnySubscription[]> {
  const out = new Map<EventType, AnySubscription[]>();
  for (const s of subs) {
    const list = out.get(s.type) ?? [];
    list.push(s);
    out.set(s.type, list);
  }
  for (const list of out.values()) list.sort((a, b) => systemIndex(a.system) - systemIndex(b.system) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

const indexCache = new WeakMap<readonly AnySubscription[], Map<EventType, AnySubscription[]>>();
function subsIndex(subs: readonly AnySubscription[]): Map<EventType, AnySubscription[]> {
  let idx = indexCache.get(subs);
  if (!idx) {
    checkSubscriptions(subs);
    indexCache.set(subs, (idx = byType(subs)));
  }
  return idx;
}

function queueOf(world: World, subs: readonly AnySubscription[]): DayQueue {
  const today = world.meta.today;
  let q = queues.get(world);
  if (q && q.day === today) return q;
  if (!q) {
    // Primera vez con este mundo (partida nueva o recién cargada): los hechos del día abierto
    // son los de sus comandos, que aún no se repartieron a las fases de simulación.
    let first = world.events.length;
    while (first > 0 && world.events[first - 1]!.day >= today) first--;
    q = { day: today, cursor: first, commandsDeliveredUntil: world.events.length, pending: {}, closed: new Set() };
  } else {
    q = { day: today, cursor: q.cursor, commandsDeliveredUntil: 0, pending: {}, closed: new Set() };
  }
  queues.set(world, q);
  // Entregas diferidas para hoy, en la cola de su fase.
  const byId = new Map(subs.map((s) => [s.id, s]));
  for (const d of world.causal.deferred) {
    if (d.deliverDay < today) throw new Error(`CO6: entrega diferida de ${d.event} a ${d.subscriber} sin ejecutar el día ${d.deliverDay}`);
    if (d.deliverDay > today) continue;
    const sub = byId.get(d.subscriber);
    if (!sub) throw new Error(`V-REG: entrega diferida a una suscripción que no existe (${d.subscriber})`);
    (q.pending[sub.phase] ??= []).push({ event: d.event, sub, deferred: true });
  }
  return q;
}

/** Reparte los hechos confirmados desde la última vez entre las colas de sus suscriptores. */
function collect(world: World, subs: readonly AnySubscription[], current: PhaseKey): DayQueue {
  const q = queueOf(world, subs);
  const idx = subsIndex(subs);
  const now = phaseIndex(current);
  for (; q.cursor < world.events.length; q.cursor++) {
    const e = world.events[q.cursor]!;
    for (const sub of idx.get(e.type) ?? []) {
      if (sub.phase === "commands" && q.cursor < q.commandsDeliveredUntil) continue;
      if (q.closed.has(sub.phase) || phaseIndex(sub.phase) < now) {
        world.causal.deferred.push({ event: e.id, subscriber: sub.id, emittedDay: e.day, deliverDay: (q.day + 1) as GameDay, reason: "phase_closed" });
      } else (q.pending[sub.phase] ??= []).push({ event: e.id, sub });
    }
  }
  return q;
}

const eventOf = (world: World, id: EventId): AnyEvent => {
  const e = readEvent(world, id);
  if (!e) throw new Error(`CG5: entrega de un hecho que no existe (${id})`);
  return e;
};

const cmpId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function cmpDelivery(world: World, a: Delivery, b: Delivery): number {
  return comparePos(eventOf(world, a.event), eventOf(world, b.event)) || systemIndex(a.sub.system) - systemIndex(b.sub.system) || cmpId(a.sub.id, b.sub.id);
}

/** Clave canónica de un elemento del búfer (no depende del orden de inserción: CO8). */
function cmpBuffered(world: World, a: BufferedEmit, b: BufferedEmit): number {
  return comparePos(eventOf(world, a.event), eventOf(world, b.event)) || systemIndex(a.sub.system) - systemIndex(b.sub.system)
    || cmpId(a.sub.id, b.sub.id) || a.local - b.local;
}

const LOCAL = /^local:(\d+)$/;
const nodeKey = (b: Pick<BufferedEmit, "event" | "sub">, local: number) => `${b.event}|${b.sub.id}|${local}`;

/** Referencias locales de un elemento, como claves de nodo del búfer. */
function localDeps(b: BufferedEmit): string[] {
  const refs = [...(b.cause ? [b.cause] : []), ...b.antecedents.map((a) => a.ref)];
  const out: string[] = [];
  for (const r of refs) {
    const m = LOCAL.exec(r);
    if (m) out.push(nodeKey(b, Number(m[1])));
  }
  return out;
}

/**
 * Confirma el búfer de una oleada: orden topológico por referencias locales y, entre los listos,
 * la clave canónica; después `seq` consecutivo y referencias locales sustituidas (CO7). Un ciclo
 * entre referencias locales, o una que no existe en la misma entrega, es un error (V-CG-3).
 */
export function commitWave(world: World, phase: PhaseKey, buffer: readonly BufferedEmit[]): AnyEvent[] {
  const nodes = new Map<string, BufferedEmit>();
  for (const b of buffer) {
    const k = nodeKey(b, b.local);
    if (nodes.has(k)) throw new Error(`Búfer: referencia local repetida (${k})`);
    nodes.set(k, b);
  }
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const [k, b] of nodes) {
    const deps = localDeps(b);
    for (const d of deps) {
      if (!nodes.has(d)) throw new Error(`V-CG-3: referencia local a algo que no está en la entrega (${d})`);
      if (d === k) throw new Error(`V-CG-3: ciclo de referencias locales (${k})`);
      (dependents.get(d) ?? dependents.set(d, []).get(d)!).push(k);
    }
    indegree.set(k, deps.length);
  }
  // Orden completo antes de confirmar nada: un ciclo no deja la bitácora a medias.
  const ready = [...nodes.keys()].filter((k) => indegree.get(k) === 0);
  const order: string[] = [];
  while (ready.length) {
    ready.sort((x, y) => cmpBuffered(world, nodes.get(x)!, nodes.get(y)!));
    const k = ready.shift()!;
    order.push(k);
    for (const d of dependents.get(k) ?? []) {
      const n = indegree.get(d)! - 1;
      indegree.set(d, n);
      if (n === 0) ready.push(d);
    }
  }
  if (order.length !== nodes.size) throw new Error("V-CG-3: ciclo de referencias locales en el búfer");
  for (const k of order) {
    const b = nodes.get(k)!;
    if (EVENT_REGISTRY[b.type].source !== b.sub.system) {
      throw new Error(`V-REG: ${b.sub.id} (${b.sub.system}) emite ${b.type}, cuyo dueño es ${EVENT_REGISTRY[b.type].source}`);
    }
  }
  const committed: AnyEvent[] = [];
  const idOf = new Map<string, EventId>();
  for (const k of order) {
    const b = nodes.get(k)!;
    const resolve = (ref: string): string => {
      const m = LOCAL.exec(ref);
      return m ? idOf.get(nodeKey(b, Number(m[1])))! : ref;
    };
    // CG10: la causa es el hecho entregado o un hecho de la misma entrega.
    const cause: Cause = b.cause ? { kind: "event", id: resolve(b.cause) as EventId } : { kind: "event", id: b.event };
    const antecedents = b.antecedents.map((a) => ({ ...a, ref: resolve(a.ref) })) as Antecedent[];
    const e = inStep(world, phase, cause, () => emit(world, b.type, b.payload as never, { antecedents, scopes: b.scopes })) as AnyEvent;
    idOf.set(k, e.id);
    committed.push(e);
  }
  return committed;
}

/** Ejecuta una entrega y devuelve lo que dejó en el búfer. */
function runDelivery(world: World, d: Delivery): BufferedEmit[] {
  const out: BufferedEmit[] = [];
  const e = eventOf(world, d.event);
  const sink: WaveOutput = {
    emit(type, payload, opts = {}) {
      const local = out.length;
      const item: BufferedEmit = { event: d.event, sub: d.sub, local, type, payload, antecedents: opts.antecedents ?? [], scopes: opts.scopes ?? [] };
      if (opts.cause) item.cause = opts.cause;
      out.push(item);
      return `local:${local}`;
    },
  };
  (d.sub.handler as (event: AnyEvent, out: WaveOutput) => void)(e, sink);
  if (d.deferred) {
    const i = world.causal.deferred.findIndex((x) => x.event === d.event && x.subscriber === d.sub.id);
    if (i < 0) throw new Error(`V-TMP-2: entrega diferida ejecutada dos veces (${d.event} → ${d.sub.id})`);
    world.causal.deferred.splice(i, 1);
  }
  return out;
}

/** Diagnóstico de la última fase drenada (para tests y la simulación). */
export interface WaveStats { waves: number; deliveries: number; committed: number }
const stats = new WeakMap<World, WaveStats>();
export const waveStats = (world: World): WaveStats => stats.get(world) ?? { waves: 0, deliveries: 0, committed: 0 };

/**
 * Drena una fase del día abierto hasta su barrera y la cierra: lo que llegue después para ella
 * se difiere al día siguiente. La ventana `commands` se drena tras cada comando sin cerrarla
 * (`close = false`): sigue abierta hasta que el jugador avanza.
 */
export function drainPhase(world: World, phase: PhaseKey, subs: readonly AnySubscription[] = SUBSCRIPTIONS, close = true): void {
  const s: WaveStats = { waves: 0, deliveries: 0, committed: 0 };
  for (;;) {
    const q = collect(world, subs, phase);
    const list = q.pending[phase] ?? [];
    delete q.pending[phase];
    if (!list.length) {
      if (close) q.closed.add(phase);
      break;
    }
    if (++s.waves > WAVE_CAP_PER_PHASE) throw new Error(`Oleadas: la fase ${phase} no llega a su barrera en ${WAVE_CAP_PER_PHASE} oleadas`);
    list.sort((a, b) => cmpDelivery(world, a, b));
    const buffer: BufferedEmit[] = [];
    for (const d of list) buffer.push(...runDelivery(world, d));
    s.deliveries += list.length;
    s.committed += commitWave(world, phase, buffer).length;
  }
  stats.set(world, s);
}

/** Drena en orden las fases que quedan del día (desde `from`, incluida). */
export function drainRemaining(world: World, from: PhaseKey, subs: readonly AnySubscription[] = SUBSCRIPTIONS): void {
  for (const p of PHASES.slice(phaseIndex(from))) if (p !== "unscheduled") drainPhase(world, p, subs);
}

/**
 * Abre la cola del día antes de confirmar el primer hecho de la sesión en el día abierto (lo
 * llama `applyCommand` antes de registrar el comando). Así distingue lo que ya estaba en el
 * guardado, cuyas entregas de `commands` corrieron antes de guardar, de lo que llega ahora.
 */
export function ensureDayQueue(world: World, subs: readonly AnySubscription[] = SUBSCRIPTIONS): void {
  queueOf(world, subs);
}

/** Olvida la cola del día (tests: simula cargar el guardado en una sesión nueva). */
export function forgetQueue(world: World): void {
  queues.delete(world);
}
