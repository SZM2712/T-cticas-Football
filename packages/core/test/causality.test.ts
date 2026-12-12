// Hechos con causalidad (6C.1): integridad CG/CO sobre partidas reales (V-CO-1, V-CG-1 en
// pequeño; la versión de 20 temporadas está en tools/sim) y un fixture inválido por regla
// (V-CG-2, V-CO-2). También las comprobaciones al emitir, que fallan antes de confirmar.
/* eslint-disable @typescript-eslint/no-explicit-any -- los fixtures negativos rompen el estado a propósito */

import { beforeAll, describe, expect, it } from "vitest";
import { advanceDays, applyCommand, newGame, type PlayerId, type World } from "../src";
import { emit, inStep, nextPos } from "../src/events/log";
import { validateCausality } from "../src/events/validate";

let valid: World;
beforeAll(() => {
  const game = newGame({ seed: 31 }, "quick");
  const club = Object.values(game.world.clubs).find((c) => c.leagueId)!;
  applyCommand(game.world, { type: "takeCharge", club: club.id, name: "Stefan" });
  applyCommand(game.world, { type: "teamMeeting", style: "possession", objective: "topHalf", approach: "meritocracy" });
  // Un rechazo también es una resolución, con su `action.rejected`.
  applyCommand(game.world, { type: "persuadeRetirement", player: "pl_999999" as PlayerId, approach: "support" });
  advanceDays(game, 30);
  applyCommand(game.world, { type: "talk", player: club.squad[0]!, topic: "praise" } as never);
  advanceDays(game, 30);
  valid = game.world;
});

const copy = (): World => JSON.parse(JSON.stringify(valid)) as World;
/** Índice del primer hecho que cumple la condición. */
const find = (w: World, pred: (e: World["events"][number], k: number) => boolean) => {
  const i = w.events.findIndex(pred);
  expect(i, "el fixture necesita un hecho así").toBeGreaterThanOrEqual(0);
  return i;
};
const codes = (w: World) => validateCausality(w).map((m) => m.split(":")[0]);

describe("integridad causal de una partida", () => {
  it("una partida con comandos, rechazos y dos meses simulados no incumple ninguna regla", () => {
    expect(validateCausality(valid)).toEqual([]);
    const ledger = valid.ledger;
    expect(Object.keys(ledger.commands).length).toBe(4);
    expect(Object.values(ledger.resolutions).map((r) => r.status).sort()).toEqual(["accepted", "accepted", "accepted", "rejected"]);
  });

  it("cada comando deja comando → solicitud → hechos → resolución, en ese orden", () => {
    for (const rr of Object.values(valid.ledger.resolutions)) {
      const rq = valid.ledger.requests[rr.request]!;
      const cmd = valid.ledger.commands[rq.origin.id]!;
      expect(cmd.pos.day).toBe(rr.pos.day);
      expect(cmd.pos.seq).toBeLessThan(rq.pos.seq);
      expect(rq.pos.seq).toBeLessThan(rr.pos.seq);
      expect(rr.events.length).toBeGreaterThan(0);
    }
  });

  it("los hechos del simulador citan su regla o su partido", () => {
    const kinds = new Set(valid.events.map((e) => e.cause.kind));
    expect(kinds.has("rule") && kinds.has("request")).toBe(true);
    for (const e of valid.events) {
      if (e.source === "match") expect(e.cause).toMatchObject({ kind: "schedule" });
      if (e.phase === "commands") expect(e.cause.kind).toBe("request");
    }
  });
});

describe("cada regla rechaza su fixture (V-CG-2, V-CO-2)", () => {
  it("CG1: sin causa", () => {
    const w = copy();
    delete (w.events[3] as any).cause;
    expect(codes(w)).toContain("CG1");
  });
  it("CG2: la causa repetida como antecedente", () => {
    const w = copy();
    const i = find(w, (e) => e.cause.kind === "rule" && e.day > w.events[0]!.day);
    const j = 0;
    (w.events[i] as any).cause = { kind: "event", id: w.events[j]!.id };
    w.events[i]!.antecedents.push({ ref: w.events[j]!.id, relation: "motivated", relevance: 0.5 } as any);
    expect(codes(w)).toContain("CG2");
  });
  it("CG3: antecedente repetido", () => {
    const w = copy();
    const ref = w.events[0]!.id;
    w.events[5]!.antecedents.push({ ref, relation: "enabled", relevance: 0.2 } as any, { ref, relation: "enabled", relevance: 0.3 } as any);
    expect(codes(w)).toContain("CG3");
  });
  it("CG4/CO1: un antecedente del futuro, también dentro del mismo día", () => {
    const w = copy();
    const i = find(w, (e) => w.events.some((x) => x.day === e.day && x.seq > e.seq));
    const later = w.events.findIndex((e, k) => k > i && e.day === w.events[i]!.day);
    expect(later).toBeGreaterThan(i);
    w.events[i]!.antecedents.push({ ref: w.events[later]!.id, relation: "motivated", relevance: 0.5 } as any);
    expect(codes(w)).toContain("CG4/CO1");
  });
  it("CG5: una referencia que no existe", () => {
    const w = copy();
    (w.events[4] as any).cause = { kind: "event", id: "ev_9999999" };
    expect(codes(w)).toContain("CG5");
  });
  it("CG6: una regla sin registrar", () => {
    const w = copy();
    (w.events[4] as any).cause = { kind: "rule", rule: "inventada" };
    expect(codes(w)).toContain("CG6");
    (w.events[4] as any).cause = { kind: "schedule", slot: "concierto:1" };
    expect(codes(w)).toContain("CG6");
  });
  it("CG8: una solicitud sin origen", () => {
    const w = copy();
    const rq = Object.values(w.ledger.requests)[0]!;
    rq.origin = { kind: "command", id: "cmd_999999" };
    expect(codes(w)).toContain("CG8");
  });
  it("CG9: dos resoluciones para una solicitud", () => {
    const w = copy();
    const rr = Object.values(w.ledger.resolutions)[0]!;
    w.ledger.resolutions.rr_999999 = { ...rr, id: "rr_999999", pos: { day: rr.pos.day, seq: 10_000 } };
    expect(codes(w)).toContain("CG9");
  });
  it("CO1: dos hechos fuera de orden en la bitácora", () => {
    const w = copy();
    const i = find(w, (e, k) => k > 0 && w.events[k - 1]!.day === e.day);
    [w.events[i]!.seq, w.events[i - 1]!.seq] = [w.events[i - 1]!.seq, w.events[i]!.seq];
    expect(codes(w)).toContain("CO1");
  });
  it("CO2: un hecho y una resolución con la misma posición", () => {
    const w = copy();
    const rr = Object.values(w.ledger.resolutions)[0]!;
    const e = w.events.find((x) => x.day === rr.pos.day && x.cause.kind !== "request")!;
    rr.pos = { day: e.day, seq: e.seq };
    expect(codes(w)).toContain("CO2");
  });
  it("CO4: una solicitud anterior a su comando", () => {
    const w = copy();
    const rq = Object.values(w.ledger.requests)[0]!;
    const cmd = w.ledger.commands[rq.origin.id]!;
    cmd.pos = { day: rq.pos.day, seq: rq.pos.seq + 1000 };
    expect(codes(w)).toContain("CO4");
  });
  it("CO5: una resolución que lista un hecho posterior a ella, o de otra solicitud", () => {
    const w = copy();
    const rr = Object.values(w.ledger.resolutions)[0]!;
    rr.events.push(w.events.at(-1)!.id);
    expect(codes(w)).toContain("CO5");
  });
  it("CO7: una referencia local confirmada", () => {
    const w = copy();
    w.events[5]!.antecedents.push({ ref: "local:0", relation: "motivated", relevance: 0.5 } as any);
    expect(codes(w)).toContain("CO7");
  });
  it("densidad: un hueco en los seq de un día", () => {
    const w = copy();
    const last = w.events.at(-1)!;
    last.seq += 5;
    w.causal.seq += 5;
    expect(codes(w)).toContain("Densidad");
  });
  it("estados: un rechazo sin action.rejected y un aceptado sin hechos", () => {
    const w = copy();
    const rejected = Object.values(w.ledger.resolutions).find((r) => r.status === "rejected")!;
    rejected.status = "accepted";
    const accepted = Object.values(w.ledger.resolutions).find((r) => r !== rejected)!;
    accepted.events = [];
    expect(codes(w)).toContain("Resolución");
  });
  it("V-REG: un tipo sin registrar o con otro dueño", () => {
    const w = copy();
    (w.events[2] as any).type = "inventado";
    (w.events[3] as any).source = "media";
    const c = codes(w);
    expect(c.filter((x) => x === "V-REG").length).toBeGreaterThanOrEqual(1);
  });
});

describe("comprobaciones al emitir (antes de confirmar)", () => {
  it("un hecho no puede citar una causa que no existe ni una posterior", () => {
    const w = copy();
    expect(() => emit(w, "manager.acted", { action: "x", manager: "mg_000001", subject: "" }, { cause: { kind: "event", id: "ev_9999999" } })).toThrow(/CG5/);
    const before = w.events.length;
    expect(() => emit(w, "manager.acted", { action: "x", manager: "mg_000001", subject: "" }, { cause: { kind: "rule", rule: "nope" as never } })).toThrow(/CG6/);
    expect(w.events.length).toBe(before);
  });
  it("un tipo sin registrar no se emite (V-REG)", () => {
    const w = copy();
    expect(() => emit(w, "nada" as never, {} as never)).toThrow(/V-REG/);
  });
  it("el reloj causal no retrocede", () => {
    const w = copy();
    expect(() => nextPos(w, (w.causal.day - 1) as never)).toThrow(/hacia atrás/);
  });
  it("los hechos de un paso citan la causa del paso", () => {
    const w = copy();
    const e = inStep(w, "economy", { kind: "rule", rule: "economy.daily" }, () => emit(w, "manager.acted", { action: "x", manager: "mg_000001", subject: "" }));
    expect(e.phase).toBe("economy");
    expect(e.cause).toEqual({ kind: "rule", rule: "economy.daily" });
    expect(validateCausality(w)).toEqual([]);
  });
});
