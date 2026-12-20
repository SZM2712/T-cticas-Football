// Planificador por oleadas (6C.1): entregas en la misma fase, en fases posteriores y diferidas
// (V-TMP-1), orden canónico independiente de la inserción (V-TMP-3, CO8), referencias locales
// (V-CG-3), tope de oleadas y dueño único de cada tipo.

import { beforeAll, describe, expect, it } from "vitest";
import { hashValue, newGame, type GameDay, type World } from "../src";
import { emit, inStep, type AnyEvent } from "../src/events/log";
import type { AnySubscription } from "../src/events/subscriptions";
import { checkSubscriptions } from "../src/events/subscriptions";
import { validateCausality } from "../src/events/validate";
import { commitWave, drainPhase, drainRemaining, ensureDayQueue, forgetQueue, waveStats, type BufferedEmit } from "../src/events/waves";
import type { PhaseKey } from "../src/events/types";

let base: World;
beforeAll(() => {
  base = newGame({ seed: 33 }, "quick").world;
});
const fresh = (): World => JSON.parse(JSON.stringify(base)) as World;

/** Un hecho de partido confirmado en la fase `phase` del día abierto. */
function injure(w: World, phase: PhaseKey = "matches", player = "pl_000001"): AnyEvent {
  return inStep(w, phase, { kind: "schedule", slot: "fixture:mt_test" }, () => emit(w, "player.injured", { player, match: "mt_test", days: 7 })) as AnyEvent;
}
const sub = (s: AnySubscription) => s;
const crisisOnInjury = sub({
  id: "economy.injuryWorry", system: "economy", phase: "economy", type: "player.injured",
  handler: (e, out) => { out.emit("club.climateCrisis", { club: "cl_0001", causes: `injury:${e.payload.player}` }); },
});
const calmOnCrisis = sub({
  id: "economy.calmDown", system: "economy", phase: "economy", type: "club.climateCrisis",
  handler: (_e, out) => { out.emit("club.climateCalm", { club: "cl_0001" }); },
});
const mediaOnInjury = sub({
  id: "media.injuryReport", system: "media", phase: "media", type: "player.injured",
  handler: (e, out) => { out.emit("media.refereeReport", { match: e.payload.match, club: "cl_0001", referee: "st_000001", incident: "injury" }); },
});
const planOnInjury = sub({
  id: "development.replan", system: "development", phase: "development", type: "player.injured",
  handler: (e, out) => { out.emit("player.planIgnored", { player: e.payload.player, parts: ["injury"] }); },
});
const last = (w: World) => w.events.at(-1)!;

describe("entregas", () => {
  it("en la misma fase: la reacción va a la oleada siguiente, con su causa y seq mayor", () => {
    const w = fresh();
    const subs = [crisisOnInjury, calmOnCrisis];
    const injury = injure(w, "economy");
    drainPhase(w, "economy", subs);
    const [crisis, calm] = w.events.slice(-2);
    expect(crisis!.type).toBe("club.climateCrisis");
    expect(crisis!.cause).toEqual({ kind: "event", id: injury.id });
    expect(calm!.type).toBe("club.climateCalm");
    expect(calm!.cause).toEqual({ kind: "event", id: crisis!.id });
    expect([injury.day, crisis!.day, calm!.day]).toEqual([w.meta.today, w.meta.today, w.meta.today]);
    expect(injury.seq < crisis!.seq && crisis!.seq < calm!.seq).toBe(true);
    expect(waveStats(w)).toEqual({ waves: 2, deliveries: 2, committed: 2 });
    expect(validateCausality(w)).toEqual([]);
  });

  it("en una fase posterior: espera a su fase y la recibe el mismo día", () => {
    const w = fresh();
    const subs = [mediaOnInjury];
    const injury = injure(w);
    drainPhase(w, "matches", subs);
    drainPhase(w, "social", subs);
    expect(last(w).id).toBe(injury.id);
    drainPhase(w, "media", subs);
    expect(last(w)).toMatchObject({ type: "media.refereeReport", day: injury.day, phase: "media", cause: { kind: "event", id: injury.id } });
  });

  it("en una fase ya cerrada: se difiere al día siguiente sin cambiar el día del hecho (V-TMP-1), una sola vez, también tras guardar y cargar", () => {
    const w = fresh();
    const subs = [planOnInjury];
    const day = w.meta.today;
    drainPhase(w, "development", subs);
    const injury = injure(w);
    drainRemaining(w, "matches", subs);
    expect(w.causal.deferred).toEqual([{ event: injury.id, subscriber: "development.replan", emittedDay: day, deliverDay: day + 1, reason: "phase_closed" }]);
    // Se cierra el día y se guarda: el guardado lleva la entrega pendiente.
    w.meta.today = (day + 1) as GameDay;
    const loaded = JSON.parse(JSON.stringify(w)) as World;
    for (const x of [w, loaded]) {
      drainRemaining(x, "commands", subs);
      const reaction = last(x);
      expect(reaction).toMatchObject({ type: "player.planIgnored", day: day + 1, phase: "development", cause: { kind: "event", id: injury.id } });
      expect(x.events.find((e) => e.id === injury.id)!.day).toBe(day);
      expect(x.causal.deferred).toEqual([]);
      const n = x.events.length;
      forgetQueue(x);
      drainRemaining(x, "commands", subs);
      expect(x.events.length).toBe(n);
      expect(validateCausality(x)).toEqual([]);
    }
    expect(hashValue(loaded)).toBe(hashValue(w));
  });

  it("los hechos de los comandos se reparten tras cargar sin repetir lo que ya corrió en `commands`", () => {
    const onCommand = sub({
      id: "social.ack", system: "social", phase: "commands", type: "manager.acted",
      handler: (e, out) => { out.emit("manager.presentation", { club: "cl_0001", style: e.payload.action, objective: "", approach: "", agree: 0, doubt: 0, disagree: 0 }); },
    });
    const later = sub({
      id: "media.ack", system: "media", phase: "media", type: "manager.acted",
      handler: (e, out) => { out.emit("media.hypocrisy", { manager: e.payload.manager, club: "cl_0001", topic: "x", before: "a", now: "b" }); },
    });
    const subs = [onCommand, later];
    const w = fresh();
    ensureDayQueue(w, subs); // lo hace applyCommand antes de registrar el comando
    inStep(w, "commands", { kind: "rule", rule: "core.unscheduled" }, () => emit(w, "manager.acted", { action: "setTactics", manager: "mg_000001", subject: "cl_0001" }));
    drainPhase(w, "commands", subs, false);
    expect(last(w).type).toBe("manager.presentation");
    // Guardado tras el comando y carga en una sesión nueva.
    const loaded = JSON.parse(JSON.stringify(w)) as World;
    drainRemaining(loaded, "commands", subs);
    expect(loaded.events.filter((e) => e.type === "manager.presentation").length).toBe(1);
    expect(loaded.events.filter((e) => e.type === "media.hypocrisy").length).toBe(1);
  });
});

describe("orden canónico (V-TMP-3, CO8)", () => {
  it("barajar el búfer da los mismos seq y el mismo hash", () => {
    const build = (w: World): BufferedEmit[] => {
      const a = injure(w, "economy", "pl_000001");
      const b = injure(w, "economy", "pl_000002");
      const item = (event: AnyEvent, s: AnySubscription, local: number, type: BufferedEmit["type"], payload: unknown): BufferedEmit =>
        ({ event: event.id, sub: s, local, type, payload, antecedents: [], scopes: [] });
      return [
        item(a, crisisOnInjury, 0, "club.climateCrisis", { club: "cl_0001", causes: "a0" }),
        item(a, crisisOnInjury, 1, "club.climateCalm", { club: "cl_0001" }),
        item(b, crisisOnInjury, 0, "club.climateCrisis", { club: "cl_0002", causes: "b0" }),
        item(a, mediaOnInjury, 0, "media.refereeReport", { match: "mt_test", club: "cl_0001", referee: "st_000001", incident: "a" }),
        item(b, planOnInjury, 0, "player.planIgnored", { player: "pl_000002", parts: [] }),
      ];
    };
    const results = [0, 1, 2, 3].map((k) => {
      const w = fresh();
      const buffer = build(w);
      // Cuatro órdenes de inserción distintos.
      const shuffled = k === 0 ? buffer : k === 1 ? [...buffer].reverse() : k === 2 ? [buffer[3]!, buffer[0]!, buffer[4]!, buffer[2]!, buffer[1]!] : [buffer[4]!, buffer[3]!, buffer[1]!, buffer[0]!, buffer[2]!];
      commitWave(w, "economy", shuffled);
      return { w, order: w.events.slice(-5).map((e) => [e.seq, e.type, JSON.stringify(e.payload)]) };
    });
    for (const r of results.slice(1)) {
      expect(r.order).toEqual(results[0]!.order);
      expect(hashValue(r.w)).toBe(hashValue(results[0]!.w));
    }
    // Causa anterior primero; con la misma causa, el orden de los sistemas (medios antes que
    // economía) y, dentro de una entrega, el índice local.
    expect(results[0]!.order.map((x) => x[1])).toEqual(["media.refereeReport", "club.climateCrisis", "club.climateCalm", "player.planIgnored", "club.climateCrisis"]);
  });
});

describe("referencias locales (V-CG-3)", () => {
  it("un manejador encadena dos hechos: el segundo cita al primero, que se confirma antes", () => {
    const w = fresh();
    const chain = sub({
      id: "economy.chain", system: "economy", phase: "economy", type: "player.injured",
      handler: (_e, out) => {
        const crisis = out.emit("club.climateCrisis", { club: "cl_0001", causes: "chain" });
        out.emit("fans.protest", { club: "cl_0001", against: "board" }, { cause: crisis });
      },
    });
    injure(w, "economy");
    drainPhase(w, "economy", [chain]);
    const [crisis, protest] = w.events.slice(-2);
    expect(protest!.cause).toEqual({ kind: "event", id: crisis!.id });
    expect(validateCausality(w)).toEqual([]);
  });

  it("una referencia hacia delante se ordena; un ciclo es un error y no confirma nada", () => {
    const w = fresh();
    const a = injure(w, "economy");
    const item = (local: number, refs: string[]): BufferedEmit => ({
      event: a.id, sub: crisisOnInjury, local, type: "club.climateCalm", payload: { club: `cl_${local}` }, scopes: [],
      antecedents: refs.map((ref) => ({ ref, relation: "motivated", relevance: 0.5 })),
    });
    commitWave(w, "economy", [item(0, ["local:1"]), item(1, [])]);
    const [first, second] = w.events.slice(-2);
    expect((first!.payload as { club: string }).club).toBe("cl_1");
    expect(second!.antecedents[0]!.ref).toBe(first!.id);

    const n = w.events.length;
    expect(() => commitWave(w, "economy", [item(0, ["local:1"]), item(1, ["local:0"])])).toThrow(/V-CG-3/);
    expect(() => commitWave(w, "economy", [item(0, ["local:7"])])).toThrow(/V-CG-3/);
    expect(w.events.length).toBe(n);
  });
});

describe("límites", () => {
  it("una cadena que no converge supera el tope de oleadas y falla, no se corta en silencio", () => {
    const w = fresh();
    const back = sub({
      id: "economy.again", system: "economy", phase: "economy", type: "club.climateCalm",
      handler: (_e, out) => { out.emit("club.climateCrisis", { club: "cl_0001", causes: "loop" }); },
    });
    injure(w, "economy");
    expect(() => drainPhase(w, "economy", [crisisOnInjury, calmOnCrisis, back])).toThrow(/barrera/);
  });

  it("un sistema no puede emitir un tipo de otro dueño", () => {
    const w = fresh();
    const thief = sub({
      id: "social.thief", system: "social", phase: "social", type: "player.injured",
      handler: (_e, out) => { out.emit("club.climateCalm", { club: "cl_0001" }); },
    });
    injure(w);
    expect(() => drainRemaining(w, "matches", [thief])).toThrow(/V-REG/);
  });

  it("el registro de suscripciones rechaza claves repetidas, tipos sin registrar y fases que no son del día", () => {
    expect(() => checkSubscriptions([crisisOnInjury, crisisOnInjury])).toThrow(/repetida/);
    expect(() => checkSubscriptions([{ ...crisisOnInjury, id: "x", type: "nada" as never }])).toThrow(/sin registrar/);
    expect(() => checkSubscriptions([{ ...crisisOnInjury, id: "y", phase: "unscheduled" }])).toThrow(/fase/);
  });
});
