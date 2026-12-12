// Idempotencia de las acciones (6C.1, Arquitectura v2.1 §5): libro de solicitudes (capa 1) y
// bandeja de sesión (capas 2 y 3). V-IDEM-1 a 5 y 7, la guarda del directo y V-WIN-1.

import { beforeAll, describe, expect, it } from "vitest";
import {
  advanceDay, advanceDays, applyCommand, emptyInbox, finishLive, hashValue, markSaved, newGame, openGame, pruneInbox, runScenario, submitCommand,
  type ClubId, type Command, type Game, type GameDay, type World,
} from "../src";
import { emit } from "../src/events/log";
import { ledgerDiagnostics, openRequest, recordCommand, resolveRequest } from "../src/events/ledger";
import { validateCausality } from "../src/events/validate";

let base: World;
let club: ClubId;
beforeAll(() => {
  const g = newGame({ seed: 51 }, "quick");
  club = Object.values(g.world.clubs).filter((c) => c.leagueId).sort((a, b) => a.id.localeCompare(b.id))[0]!.id;
  expect(applyCommand(g.world, { type: "takeCharge", club, name: "Stefan" }).ok).toBe(true);
  base = g.world;
});
const game = (): Game => openGame(JSON.parse(JSON.stringify(base)) as World, "quick");
const meeting: Command = { type: "teamMeeting", style: "possession", objective: "topHalf", approach: "meritocracy" };
const counts = (w: World) => ({
  events: w.events.length, commands: Object.keys(w.ledger.commands).length, requests: Object.keys(w.ledger.requests).length,
  resolutions: Object.keys(w.ledger.resolutions).length,
});

describe("capa 1: libro de solicitudes", () => {
  it("V-IDEM-1: misma clave y misma huella → un solo efecto; se devuelve la resolución existente", () => {
    const w = game().world;
    const cmd = recordCommand(w, "x", 1, { a: 1 }, undefined);
    const first = openRequest(w, { kind: "command", id: cmd.id }, 0, "core", "x", 1, { a: 1 });
    expect(first.kind).toBe("new");
    if (first.kind !== "new") return;
    const { resolution } = resolveRequest(w, first.request, "mg_000001", () => {
      emit(w, "manager.acted", { action: "x", manager: "mg_000001", subject: "" });
      return { status: "accepted", value: null };
    });
    const before = counts(w);
    const again = openRequest(w, { kind: "command", id: cmd.id }, 0, "core", "x", 1, { a: 1 });
    expect(again).toMatchObject({ kind: "duplicate", request: { id: first.request.id }, resolution: { id: resolution.id } });
    expect(counts(w)).toEqual(before);
    expect(ledgerDiagnostics(w).duplicate).toBe(1);
  });

  it("V-IDEM-4 (capa 1): misma clave con otros parámetros → key_conflict, sin tocar el estado", () => {
    const w = game().world;
    const cmd = recordCommand(w, "x", 1, { a: 1 }, undefined);
    openRequest(w, { kind: "command", id: cmd.id }, 0, "core", "x", 1, { a: 1 });
    const h = hashValue(w);
    expect(openRequest(w, { kind: "command", id: cmd.id }, 0, "core", "x", 1, { a: 2 })).toEqual({ kind: "keyConflict" });
    expect(hashValue(w)).toBe(h);
    expect(ledgerDiagnostics(w).keyConflict).toBe(1);
  });

  it("V-IDEM-3: accepted con hechos, rejected con exactamente un action.rejected, noop sin hechos", () => {
    const w = game().world;
    const open = (n: number) => {
      const c = recordCommand(w, `a${n}`, 1, {}, undefined);
      const r = openRequest(w, { kind: "command", id: c.id }, 0, "core", `a${n}`, 1, {});
      if (r.kind !== "new") throw new Error("esperaba una solicitud nueva");
      return r.request;
    };
    expect(() => resolveRequest(w, open(1), "mg_000001", () => ({ status: "accepted", value: 0 }))).toThrow(/sin hechos/);
    const rej = resolveRequest(w, open(2), "mg_000001", () => ({ status: "rejected", reason: "error.x", value: 0 })).resolution;
    expect(rej.events.length).toBe(1);
    expect(w.events.find((e) => e.id === rej.events[0])!.type).toBe("action.rejected");
    expect(() => resolveRequest(w, open(3), "mg_000001", () => {
      emit(w, "manager.acted", { action: "a3", manager: "mg_000001", subject: "" });
      return { status: "rejected", reason: "error.x", value: 0 };
    })).toThrow(/rechazada con hechos/);
    expect(() => resolveRequest(w, open(4), "mg_000001", () => {
      emit(w, "manager.acted", { action: "a4", manager: "mg_000001", subject: "" });
      return { status: "noop", value: 0 };
    })).toThrow(/noop con hechos/);
    expect(resolveRequest(w, open(5), "mg_000001", () => ({ status: "noop", value: 0 })).resolution.events).toEqual([]);
  });
});

describe("capas 2 y 3: bandeja de sesión", () => {
  it("V-IDEM-2: doble clic con el mismo token → un comando y una resolución", () => {
    const g = game();
    const inbox = emptyInbox();
    const first = submitCommand(g, inbox, { clientToken: "t-1", cmd: meeting });
    expect(first.status).toBe("applied");
    expect(first.result.ok).toBe(true);
    const before = counts(g.world);
    const h = hashValue(g.world);
    const second = submitCommand(g, inbox, { clientToken: "t-1", cmd: meeting });
    expect(second).toEqual({ status: "replayed", result: first.result });
    expect(counts(g.world)).toEqual(before);
    expect(hashValue(g.world)).toBe(h);
    expect(inbox.diagnostics).toEqual({ replayed: 1, tokenConflict: 0 });
  });

  it("V-IDEM-4 (capa 2): mismo token con otros parámetros → token_conflict, sin tocar el estado", () => {
    const g = game();
    const inbox = emptyInbox();
    submitCommand(g, inbox, { clientToken: "t-1", cmd: meeting });
    const h = hashValue(g.world);
    const r = submitCommand(g, inbox, { clientToken: "t-1", cmd: { ...meeting, approach: "freedom" } as Command });
    expect(r).toEqual({ status: "token_conflict", result: { ok: false, error: "error.tokenConflict" } });
    expect(hashValue(g.world)).toBe(h);
  });

  it("V-IDEM-5: respuesta perdida → el reenvío devuelve la misma resolución, también tras guardar y cargar", () => {
    const g = game();
    const inbox = emptyInbox();
    const sent = submitCommand(g, inbox, { clientToken: "t-lost", cmd: meeting });
    // Guardado (mundo y bandeja juntos) y carga en otra sesión.
    markSaved(inbox);
    const g2 = openGame(JSON.parse(JSON.stringify(g.world)) as World, "quick");
    const inbox2 = JSON.parse(JSON.stringify(inbox)) as typeof inbox;
    const retry = submitCommand(g2, inbox2, { clientToken: "t-lost", cmd: meeting });
    expect(retry.status).toBe("replayed");
    expect(retry.result.resolution).toBe(sent.result.resolution);
    expect(Object.keys(g2.world.ledger.resolutions).length).toBe(Object.keys(g.world.ledger.resolutions).length);
  });

  it("V-IDEM-7: el token no entra en el hash: dos sesiones con tokens distintos y los mismos comandos dan el mismo mundo", () => {
    const run = (prefix: string) => {
      const g = game();
      const inbox = emptyInbox();
      submitCommand(g, inbox, { clientToken: `${prefix}-a`, cmd: meeting });
      advanceDays(g, 3);
      submitCommand(g, inbox, { clientToken: `${prefix}-b`, cmd: { type: "setDelegation", press: true } });
      advanceDays(g, 3);
      return hashValue(g.world);
    };
    expect(run("uuid-1")).toBe(run("otro-0"));
  });

  it("con un partido en directo pendiente no se acepta ninguna orden; el mismo token vale después", () => {
    const g = game();
    const inbox = emptyInbox();
    // Primer partido del club humano: el día se suspende tras la fase de partidos.
    const match = Object.values(g.world.matches).filter((m) => (m.home === club || m.away === club) && !m.result).sort((a, b) => a.day - b.day)[0]!;
    while (g.world.meta.today < match.day) advanceDays(g, 1);
    advanceDay(g, { live: match.id });
    expect(g.live).not.toBeNull();
    const h = hashValue(g.world);
    const refused = submitCommand(g, inbox, { clientToken: "t-live", cmd: { type: "setDelegation", press: true } });
    expect(refused).toEqual({ status: "refused", result: { ok: false, error: "error.liveMatchPending" } });
    expect(hashValue(g.world)).toBe(h);
    expect(inbox.entries["t-live"]).toBeUndefined();
    finishLive(g);
    expect(g.world.meta.today).toBe(match.day + 1);
    expect(submitCommand(g, inbox, { clientToken: "t-live", cmd: { type: "setDelegation", press: true } }).status).toBe("applied");
    expect(validateCausality(g.world)).toEqual([]);
  });

  it("la bandeja olvida un token resuelto tras 30 días y dos guardados posteriores, no antes", () => {
    const g = game();
    const inbox = emptyInbox();
    submitCommand(g, inbox, { clientToken: "t-old", cmd: meeting });
    const day = g.world.meta.today;
    pruneInbox(inbox, (day + 31) as GameDay);
    expect(inbox.entries["t-old"]).toBeDefined(); // sin guardados posteriores
    markSaved(inbox);
    markSaved(inbox);
    pruneInbox(inbox, (day + 30) as GameDay);
    expect(inbox.entries["t-old"]).toBeDefined(); // aún dentro de los 30 días
    pruneInbox(inbox, (day + 31) as GameDay);
    expect(inbox.entries["t-old"]).toBeUndefined();
  });
});

describe("V-WIN-1: los comandos por la bandeja se comportan como applyCommand", () => {
  it("el mismo escenario, con o sin bandeja, da el mismo mundo", () => {
    const steps = [
      { day: 0, cmd: { type: "takeCharge", club: "", name: "Stefan" } as Command },
      { day: 2, cmd: meeting },
      { day: 6, cmd: { type: "setDelegation", renewals: true } as Command },
    ];
    const g0 = newGame({ seed: 52 }, "quick");
    const c = Object.values(g0.world.clubs).filter((x) => x.leagueId).sort((a, b) => a.id.localeCompare(b.id))[1]!.id;
    (steps[0]!.cmd as { club: string }).club = c;
    const direct = runScenario({ world: { seed: 52 }, steps, until: 10 });
    const inbox = emptyInbox();
    const start = g0.world.meta.today;
    let k = 0;
    for (;;) {
      const offset = g0.world.meta.today - start;
      for (const st of steps.filter((s) => s.day === offset)) submitCommand(g0, inbox, { clientToken: `tok-${k++}`, cmd: st.cmd });
      if (offset >= 10) break;
      advanceDays(g0, 1);
    }
    expect(direct.results.every((r) => r.result.ok)).toBe(true);
    expect(hashValue(g0.world)).toBe(direct.hash);
  });
});
