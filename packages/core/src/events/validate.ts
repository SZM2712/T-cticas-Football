// Validador de integridad causal (Arquitectura v2.1, §3 y §4.2): comprueba sobre un mundo entero
// las reglas CG y CO que se pueden verificar con lo que existe en la 6C.1 (hechos, comandos,
// solicitudes y resoluciones). Lo usan la prueba de integridad tras cargar, los tests de 20
// temporadas (V-CO-1, V-CG-1) y los fixtures negativos (V-CG-2, V-CO-2).
//
// Quedan fuera, con su fase: CG7 y CO3 (decisiones, 6C.2), y lo que solo se ve al confirmar
// una oleada: CG10 (la causa de un hecho emitido por un manejador) y CO8 (orden independiente
// de la inserción), que comprueban `waves.ts` y sus tests. De CO6 se validan aquí las entregas
// pendientes. También quedan fuera los estados de almacenamiento de CG5 (`compact`,
// `tombstone`; compactación de la 6C.3): hoy todo hecho está `full` en `world.events`.
//
// Devuelve la lista de incumplimientos (vacía si todo está bien), con el código de la regla al
// principio de cada mensaje, para que un test pueda decir exactamente qué falla.

import type { World } from "../types/domain";
import { EVENT_REGISTRY, isEventType } from "./registry";
import { causePos, readEvent } from "./log";
import { comparePos, RULE_KEYS, SCHEDULE_KINDS, type CausalPos } from "./types";

type Node = { ref: string; pos: CausalPos };

const posText = (p: CausalPos) => `(${p.day}, ${p.seq})`;
const isLocal = (ref: string) => ref.startsWith("local:");

export function validateCausality(world: World): string[] {
  const errors: string[] = [];
  const err = (msg: string) => errors.push(msg);
  const { events, ledger, causal } = world;
  const nodes: Node[] = [];

  // --- Hechos ---------------------------------------------------------------------------------
  events.forEach((e, i) => {
    const expected = `ev_${String(i + 1).padStart(7, "0")}`;
    if (e.id !== expected) err(`ID: el hecho en la posición ${i} es ${e.id}, se esperaba ${expected} (IDs densos)`);
    if (!isEventType(e.type)) {
      err(`V-REG: ${e.id} tiene un tipo sin registrar (${String(e.type)})`);
      return;
    }
    const spec = EVENT_REGISTRY[e.type];
    if (e.v !== spec.v) err(`V-REG: ${e.id} (${e.type}) tiene versión ${e.v}, el registro dice ${spec.v}`);
    if (e.source !== spec.source) err(`V-REG: ${e.id} (${e.type}) lo emite ${e.source}, su dueño es ${spec.source}`);
    nodes.push({ ref: e.id, pos: e });
    const prev = events[i - 1];
    if (prev && comparePos(prev, e) >= 0) err(`CO1: ${e.id} ${posText(e)} no es posterior a ${prev.id} ${posText(prev)} en la bitácora`);

    // CG1: exactamente una causa directa, de un tipo conocido.
    const c = e.cause as { kind?: string; id?: string; rule?: string; slot?: string } | undefined;
    if (!c || typeof c.kind !== "string") {
      err(`CG1: ${e.id} no tiene causa`);
      return;
    }
    if (c.kind === "rule") {
      if (!c.rule || !Object.prototype.hasOwnProperty.call(RULE_KEYS, c.rule)) err(`CG6: ${e.id} cita una regla no registrada (${c.rule})`);
    } else if (c.kind === "schedule") {
      if (!c.slot || !SCHEDULE_KINDS.some((k) => c.slot!.startsWith(`${k}:`))) err(`CG6: ${e.id} cita una entrada de calendario no registrada (${c.slot})`);
    } else if (c.kind === "event" || c.kind === "request") {
      const id = c.id ?? "";
      if (isLocal(id)) err(`CO7: ${e.id} tiene una causa local sin sustituir (${id})`);
      const p = causePos(world, e.cause);
      if (!p) err(`CG5: la causa ${id} de ${e.id} no existe`);
      else if (comparePos(p, e) >= 0) err(`CG4/CO1: la causa ${id} de ${e.id} no es anterior`);
    } else err(`CG1: ${e.id} tiene una causa de tipo desconocido (${c.kind})`);

    // CG2, CG3, CG4, CG5 y CO7 en los antecedentes.
    const seen = new Set<string>();
    for (const a of e.antecedents) {
      if (isLocal(a.ref)) err(`CO7: ${e.id} tiene un antecedente local sin sustituir (${a.ref})`);
      if (c.kind === "event" && a.ref === c.id) err(`CG2: ${e.id} repite su causa ${a.ref} como antecedente`);
      if (seen.has(a.ref)) err(`CG3: ${e.id} repite el antecedente ${a.ref}`);
      seen.add(a.ref);
      if (!(a.relevance >= 0 && a.relevance <= 1)) err(`Antecedente: ${e.id} da a ${a.ref} una relevancia fuera de [0, 1]`);
      const target = readEvent(world, a.ref);
      if (!target) err(`CG5: el antecedente ${a.ref} de ${e.id} no existe`);
      else if (comparePos(target, e) >= 0) err(`CG4/CO1: el antecedente ${a.ref} de ${e.id} no es anterior`);
    }
  });
  if (events.length && world.idCounters.ev !== events.length) err(`ID: el contador de hechos es ${world.idCounters.ev}, hay ${events.length}`);

  // --- Comandos, solicitudes y resoluciones -----------------------------------------------------
  for (const cmd of Object.values(ledger.commands)) nodes.push({ ref: cmd.id, pos: cmd.pos });
  const resolutionOf = new Map<string, string>();
  for (const rr of Object.values(ledger.resolutions)) {
    nodes.push({ ref: rr.id, pos: rr.pos });
    // CG9: cada resolución corresponde a una solicitud, y cada solicitud tiene a lo sumo una.
    const rq = ledger.requests[rr.request];
    if (!rq) {
      err(`CG9: la resolución ${rr.id} apunta a una solicitud que no existe (${rr.request})`);
      continue;
    }
    const other = resolutionOf.get(rq.id);
    if (other) err(`CG9: la solicitud ${rq.id} tiene dos resoluciones (${other} y ${rr.id})`);
    resolutionOf.set(rq.id, rr.id);
    // CO5: solicitud < hechos < resolución, y cada hecho cita la solicitud.
    for (const id of rr.events) {
      const e = readEvent(world, id);
      if (!e) {
        err(`CG5: la resolución ${rr.id} lista un hecho que no existe (${id})`);
        continue;
      }
      if (!(comparePos(rq.pos, e) < 0 && comparePos(e, rr.pos) < 0)) err(`CO5: ${id} no está entre ${rq.id} ${posText(rq.pos)} y ${rr.id} ${posText(rr.pos)}`);
      if (e.cause?.kind !== "request" || e.cause.id !== rq.id) err(`CO5: ${id} está en ${rr.id} pero no tiene como causa ${rq.id}`);
    }
    // Contrato de estados (§13): aceptada o modificada con hechos; rechazada con un solo
    // `action.rejected`; noop sin hechos.
    if ((rr.status === "accepted" || rr.status === "modified") && !rr.events.length) err(`Resolución: ${rr.id} es ${rr.status} sin hechos`);
    if (rr.status === "rejected" && (rr.events.length !== 1 || readEvent(world, rr.events[0]!)?.type !== "action.rejected")) {
      err(`Resolución: ${rr.id} es rejected y no tiene exactamente un action.rejected`);
    }
    if (rr.status === "noop" && rr.events.length) err(`Resolución: ${rr.id} es noop con hechos`);
    if ((rr.status === "rejected" || rr.status === "modified") && !rr.reason) err(`Resolución: ${rr.id} es ${rr.status} sin motivo`);
  }
  // Un hecho cuya causa es una solicitud aparece en la resolución de esa solicitud (§4.2, DomainEvent).
  for (const e of events) {
    if (e.cause?.kind !== "request") continue;
    const rr = ledger.resolutions[resolutionOf.get(e.cause.id) ?? ""];
    if (rr && !rr.events.includes(e.id)) err(`CO5: ${e.id} cita ${e.cause.id} pero no está en su resolución ${rr.id}`);
  }
  for (const rq of Object.values(ledger.requests)) {
    nodes.push({ ref: rq.id, pos: rq.pos });
    // CG8 y CO4: un solo origen, que existe y es anterior.
    if (rq.origin.kind === "command") {
      const cmd = ledger.commands[rq.origin.id];
      if (!cmd) err(`CG8: el origen ${rq.origin.id} de ${rq.id} no existe`);
      else if (comparePos(cmd.pos, rq.pos) >= 0) err(`CO4: el origen ${cmd.id} de ${rq.id} no es anterior`);
    } else err(`CG8: ${rq.id} tiene un origen de decisión, que no existe hasta la 6C.2 (${rq.origin.id})`);
    const entry = ledger.keys[rq.key];
    if (!entry || entry.request !== rq.id) err(`Libro: la clave ${rq.key} no apunta a ${rq.id}`);
    else if (entry.status === "resolved" && entry.resolution !== resolutionOf.get(rq.id)) err(`Libro: la clave ${rq.key} apunta a otra resolución`);
    else if (entry.status === "pending" && resolutionOf.has(rq.id)) err(`Libro: ${rq.id} está resuelta y su clave sigue pendiente`);
  }

  // --- Entregas diferidas pendientes (CO6) ---------------------------------------------------
  const pendingKeys = new Set<string>();
  for (const d of causal.deferred) {
    const e = readEvent(world, d.event);
    if (!e) err(`CG5: entrega diferida de un hecho que no existe (${d.event})`);
    else if (d.emittedDay !== e.day) err(`CO6: la entrega diferida de ${d.event} cambia su día (${d.emittedDay} ≠ ${e.day})`);
    if (d.deliverDay !== d.emittedDay + 1) err(`CO6: la entrega diferida de ${d.event} no es para el día siguiente`);
    if (d.deliverDay < world.meta.today) err(`CO6: la entrega diferida de ${d.event} a ${d.subscriber} se quedó sin ejecutar`);
    const k = `${d.event}|${d.subscriber}`;
    if (pendingKeys.has(k)) err(`CO6: entrega diferida repetida (${k})`);
    pendingKeys.add(k);
  }

  // --- Contador único por día (CO2) y densidad de seq -------------------------------------------
  const byDay = new Map<number, Map<number, string>>();
  for (const n of nodes) {
    if (comparePos(n.pos, causal) >= 0) err(`Reloj: ${n.ref} ${posText(n.pos)} no es anterior al reloj ${posText(causal)}`);
    let day = byDay.get(n.pos.day);
    if (!day) byDay.set(n.pos.day, (day = new Map()));
    const clash = day.get(n.pos.seq);
    if (clash) err(`CO2: ${clash} y ${n.ref} comparten la posición ${posText(n.pos)}`);
    else day.set(n.pos.seq, n.ref);
  }
  for (const [d, seqs] of [...byDay].sort((a, b) => a[0] - b[0])) {
    // `seq` empieza en 0 cada día y es denso (§4.2, CausalPos).
    for (let s = 0; s < seqs.size; s++) {
      if (!seqs.has(s)) {
        err(`Densidad: el día ${d} no tiene seq ${s} (${seqs.size} nodos)`);
        break;
      }
    }
  }
  return errors;
}
