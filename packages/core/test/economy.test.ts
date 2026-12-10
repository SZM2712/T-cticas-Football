// Economía, mercado y directiva (Fase 6A): traspasos de un humano de principio a fin, ventas,
// finanzas (deuda, intereses, crisis), vencimientos y proyecto deportivo.

import { beforeAll, describe, expect, it } from "vitest";
import {
  advanceDay, applyCommand, askingPrice, currentAbility, marketValue, newGame, wageDemand,
  type ClubId, type Game, type GameDay, type Negotiation, type Player, type World,
} from "../src";
import { agentOf, agentRelation } from "../src/economy/agents";
import { expireContracts } from "../src/economy/contracts";
import { roleAt, willingToJoin } from "../src/economy/market";
import { Rng } from "../src/rng/rng";

let game: Game;
let club: ClubId;
const clone = (g: Game): Game => ({ ...g, world: JSON.parse(JSON.stringify(g.world)) as World });

beforeAll(() => {
  game = newGame({ seed: 31 }, "quick");
  const w = game.world;
  club = Object.values(w.clubs).filter((c) => c.leagueId && c.nation === "ES").sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[6]!.id;
  expect(applyCommand(w, { type: "takeCharge", club, name: "Stefan" }).ok).toBe(true);
  advanceDay(game);
});

/** Un fichaje razonable para el club: de un club algo menor, nivel parecido, dispuesto a venir. */
function target(w: World): Player {
  const c = w.clubs[club]!;
  const rng = Rng.create("test-target");
  return Object.values(w.players).find((p) => {
    const from = p.contract ? w.clubs[p.contract.clubId] : undefined;
    return from && from.leagueId && from.id !== club && !p.contract!.loan && from.reputation < c.reputation - 0.05
      && Math.abs(currentAbility(p) - c.quality) < 0.8 && willingToJoin(w, p, club, rng);
  })!;
}

describe("comprar", () => {
  it("oferta al club → acuerdo → contrato con el jugador → fichado, pagado y con comisión", () => {
    const g = clone(game);
    const w = g.world;
    const p = target(w);
    const balance = w.clubs[club]!.finances.balance;
    const fee = Math.round(askingPrice(w, p, club, w.meta.today) * 1.05);
    const r = applyCommand(w, { type: "makeOffer", player: p.id, terms: { fee, installments: 2, sellOnPct: 0 } });
    expect(r.ok).toBe(true);
    const id = r.ok ? r.negotiation! : "";
    advanceDay(g);
    const n = w.economy.negotiations[id] as Negotiation;
    expect(n.status).toBe("agreedClub");
    const wage = wageDemand(w, p, club);
    expect(applyCommand(w, { type: "offerContract", negotiation: id, personal: { wage, years: 4, role: roleAt(w, p, club), clauses: { releaseClause: { amount: fee * 3, scope: "any" } } } }).ok).toBe(true);
    advanceDay(g);
    expect(n.status).toBe("completed");
    expect(w.players[p.id]!.clubId).toBe(club);
    expect(w.players[p.id]!.contract!.clauses?.releaseClause?.amount).toBe(fee * 3);
    // Primer plazo + comisión del representante (a plazos: la mitad ahora).
    expect(w.clubs[club]!.finances.balance).toBeLessThan(balance - fee / 2);
    const rec = w.economy.transfers.at(-1)!;
    expect(rec.installments.length).toBe(2);
    expect(rec.amortization!.perMonth).toBeGreaterThan(0);
    expect(w.players[p.id]!.state.arrived).toBeDefined();
  });

  it("una oferta ridícula se rechaza y el representante lo recuerda", () => {
    const g = clone(game);
    const w = g.world;
    const p = target(w);
    const r = applyCommand(w, { type: "makeOffer", player: p.id, terms: { fee: Math.round(marketValue(p, w.meta.today) * 0.3), installments: 1, sellOnPct: 0 } });
    advanceDay(g);
    const n = w.economy.negotiations[r.ok ? r.negotiation! : ""]!;
    expect(n.status).toBe("rejected");
    expect(n.reason).toBe("market.reason.lowFee");
    expect(agentRelation(w, agentOf(w, p).id, club)).toBeLessThan(0);
  });

  it("si pides poco, contraoferta del club; si pagas sueldo de menos, el jugador pide más", () => {
    const g = clone(game);
    const w = g.world;
    const p = target(w);
    const asking = askingPrice(w, p, club, w.meta.today);
    const r = applyCommand(w, { type: "makeOffer", player: p.id, terms: { fee: Math.round(asking * 0.85), installments: 1, sellOnPct: 0 } });
    const id = r.ok ? r.negotiation! : "";
    advanceDay(g);
    const n = w.economy.negotiations[id]!;
    expect(n.status).toBe("countered");
    expect(n.counter!.fee).toBeGreaterThan(asking * 0.85);
    expect(applyCommand(w, { type: "makeOffer", player: p.id, terms: n.counter!, negotiation: id }).ok).toBe(true);
    advanceDay(g);
    expect(n.status).toBe("agreedClub");
    applyCommand(w, { type: "offerContract", negotiation: id, personal: { wage: Math.round(wageDemand(w, p, club) * 0.6), years: 3, role: roleAt(w, p, club), clauses: {} } });
    advanceDay(g);
    expect(n.status).toBe("personalCountered");
    expect(n.personalCounter!.wage).toBeGreaterThan(wageDemand(w, p, club) * 0.6);
  });
});

describe("vender", () => {
  it("aceptar una oferta vende al jugador; rechazar a quien pidió salir le deja huella", () => {
    const g = clone(game);
    const w = g.world;
    const squad = w.clubs[club]!.squad.map((id) => w.players[id]!).filter((p) => p.contract?.clubId === club);
    const [a, b] = squad.sort((x, y) => currentAbility(x) - currentAbility(y)).slice(10, 12);
    const buyer = Object.values(w.clubs).filter((c) => c.leagueId && c.id !== club).sort((x, y) => y.reputation - x.reputation)[0]!.id;
    const day = w.meta.today;
    const mk = (p: Player): Negotiation => {
      const n: Negotiation = {
        id: `ng_test_${p.id}`, player: p.id, buyer, seller: club, status: "offered", terms: { fee: marketValue(p, day) * 1.3, installments: 1, sellOnPct: 0 },
        created: day, deadline: (day + 3) as GameDay, humanBuyer: false, humanSeller: true,
      };
      w.economy.negotiations[n.id] = n;
      return n;
    };
    const na = mk(a!);
    const balance = w.clubs[club]!.finances.balance;
    expect(applyCommand(w, { type: "respondOffer", negotiation: na.id, action: "accept" }).ok).toBe(true);
    expect(na.status === "completed" || na.status === "collapsed").toBe(true);
    if (na.status === "completed") {
      expect(w.players[a!.id]!.clubId).toBe(buyer);
      expect(w.clubs[club]!.finances.balance).toBeGreaterThan(balance);
    }
    b!.transferRequest = day;
    const nb = mk(b!);
    expect(applyCommand(w, { type: "respondOffer", negotiation: nb.id, action: "reject" }).ok).toBe(true);
    expect(b!.memoryIds.some((id) => w.memories[id]?.kind === "blockedMove")).toBe(true);
  });
});

describe("finanzas", () => {
  it("sin caja el club se endeuda (con intereses) y, pasado el límite, entra en crisis", () => {
    const g = clone(game);
    const w = g.world;
    const c = w.clubs[club]!;
    c.finances.balance = -c.finances.revenue * 1e6 * 0.2;
    while (new Date(Date.UTC(2000, 0, 1) + (w.meta.today + 1) * 86400000).getUTCDate() !== 1) advanceDay(g);
    advanceDay(g);
    const a = w.economy.accounts[club]!;
    expect(a.debt).toBeGreaterThan(0);
    expect(c.finances.transferBudget).toBe(0);
    c.finances.balance = -c.finances.revenue * 1e6 * 2;
    for (let i = 0; i < 32; i++) advanceDay(g);
    expect(w.economy.accounts[club]!.arrears > 0 || w.events.some((e) => e.type === "club.capitalInjection")).toBe(true);
    expect(w.economy.accounts[club]!.interest).toBeGreaterThan(0);
  });

  it("al vencer, la IA renueva a sus titulares y deja libres a otros; en un club humano, quien no renovó se va", () => {
    const w = clone(game).world;
    const day = w.meta.today;
    for (const p of Object.values(w.players)) if (p.contract) p.contract.expires = day as GameDay;
    expireContracts(w, w.meta.season, day as GameDay);
    const aiClub = Object.values(w.clubs).find((c) => c.leagueId && c.id !== club)!;
    expect(aiClub.squad.length).toBeGreaterThan(10);
    expect(Object.values(w.players).some((p) => !p.retired && !p.clubId)).toBe(true);
    expect(w.clubs[club]!.squad.filter((id) => w.players[id]?.contract?.clubId === club).length).toBe(0);
  });
});

describe("proyecto deportivo", () => {
  it("la directiva decide su respaldo y, con respaldo, se puede presentar a un jugador que se quiere ir", () => {
    const g = clone(game);
    const w = g.world;
    const r = applyCommand(w, { type: "proposeProject", style: "possession", objective: "topHalf", youth: true, investment: "none" });
    expect(r.ok).toBe(true);
    const support = r.ok ? r.project : undefined;
    expect(["full", "partial", "none"]).toContain(support);
    expect(applyCommand(w, { type: "proposeProject", style: "possession", objective: "title", youth: true, investment: "none" })).toEqual({ ok: false, error: "error.projectRecently" });
    const p = w.players[w.clubs[club]!.squad[5]!]!;
    p.transferRequest = w.meta.today;
    const pitch = applyCommand(w, { type: "pitchProject", player: p.id, role: "firstTeam" });
    if (support === "none") expect(pitch).toEqual({ ok: false, error: "error.noProject" });
    else {
      expect(pitch.ok).toBe(true);
      const kept = pitch.ok && pitch.pitched;
      expect(p.transferRequest === undefined).toBe(!!kept);
      expect(p.memoryIds.some((id) => ["goodTalk", "badTalk"].includes(w.memories[id]!.kind))).toBe(true);
    }
  });
});
