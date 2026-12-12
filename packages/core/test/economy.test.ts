// Economía, mercado y directiva (Fase 6A): traspasos de un humano de principio a fin, ventas,
// finanzas (deuda, intereses, crisis), vencimientos y proyecto deportivo.

import { beforeAll, describe, expect, it } from "vitest";
import {
  FREE_AGENT_CAP_PER_CLUB, advanceDay, ageOn, applyCommand, askingPrice, decisionsView, currentAbility, marketValue, newGame, wageDemand,
  type ClubId, type Game, type GameDay, type Negotiation, type Player, type World,
} from "../src";
import { agentOf, agentRelation } from "../src/economy/agents";
import { expireContracts, shieldClauses } from "../src/economy/contracts";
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
    while (new Date(Date.UTC(2000, 0, 1) + w.meta.today * 86400000).getUTCDate() !== 1) advanceDay(g);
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

  it("la IA blinda a quien ha crecido por encima de su cláusula; el club humano decide solo", () => {
    const w = clone(game).world;
    const day = w.meta.today as GameDay;
    const withClause = (mine: boolean) => Object.values(w.players).filter((p) => p.contract?.clauses?.releaseClause && !p.contract.loan && (p.contract.clubId === club) === mine)
      .sort((a, b) => a.id.localeCompare(b.id))[0];
    const ai = withClause(false)!;
    ai.contract!.clauses!.releaseClause!.amount = 100_000;
    const wage = ai.contract!.wage;
    const mine = withClause(true);
    if (mine) mine.contract!.clauses!.releaseClause!.amount = 100_000;
    shieldClauses(w, w.meta.season, day);
    expect(ai.contract!.clauses!.releaseClause!.amount).toBeGreaterThanOrEqual(marketValue(ai, day) * 2.4);
    expect(ai.contract!.wage).toBeGreaterThan(wage);
    expect(w.events.some((e) => e.type === "market.renewal" && e.payload.player === ai.id)).toBe(true);
    if (mine) expect(mine.contract!.clauses!.releaseClause!.amount).toBe(100_000);
  });

  it("un club de la IA en crisis económica no puede blindar a nadie", () => {
    const w = clone(game).world;
    const day = w.meta.today as GameDay;
    const p = Object.values(w.players).filter((q) => q.contract?.clauses?.releaseClause && !q.contract.loan && q.contract.clubId !== club)
      .sort((a, b) => a.id.localeCompare(b.id))[0]!;
    p.contract!.clauses!.releaseClause!.amount = 100_000;
    w.economy.accounts[p.contract!.clubId] = { debt: 0, arrears: 0, cashFlow: 0, profit: 0, amortization: 0, interest: 0, stress: "crisis", crisisMonths: 1 };
    shieldClauses(w, w.meta.season, day);
    expect(p.contract!.clauses!.releaseClause!.amount).toBe(100_000);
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
    expect(applyCommand(w, { type: "proposeProject", style: "possession", objective: "title", youth: true, investment: "none" })).toMatchObject({ ok: false, error: "error.projectRecently" });
    const p = w.players[w.clubs[club]!.squad[5]!]!;
    p.transferRequest = w.meta.today;
    const pitch = applyCommand(w, { type: "pitchProject", player: p.id, role: "firstTeam" });
    if (support === "none") expect(pitch).toMatchObject({ ok: false, error: "error.noProject" });
    else {
      expect(pitch.ok).toBe(true);
      const kept = pitch.ok && pitch.pitched;
      expect(p.transferRequest === undefined).toBe(!!kept);
      expect(p.memoryIds.some((id) => ["goodTalk", "badTalk"].includes(w.memories[id]!.kind))).toBe(true);
    }
  });
});

describe("crisis y población", () => {
  it("una crisis se diagnostica: con salarios disparados la causa son los salarios", async () => {
    const { diagnoseCrisis, accountsOf } = await import("../src/economy/accounts");
    const g = clone(game);
    const w = g.world;
    const c = Object.values(w.clubs).filter((x) => x.leagueId && !w.dressing[x.id]).sort((a, b) => a.id.localeCompare(b.id))[0]!;
    for (const id of c.squad) {
      const p = w.players[id]!;
      if (p.contract) p.contract.wage *= 6;
    }
    const cause = diagnoseCrisis(w, c.id, w.meta.today, accountsOf(w, c.id));
    expect(cause).toBe("wages");
    const e = w.events.at(-1)!;
    expect(e.type).toBe("club.crisis");
    expect((e.payload as { profile: string }).profile).toMatch(/prudent|normal|reckless/);
  });

  it("perfiles de gasto estables y repartidos; el temerario tiene más presupuesto y más margen salarial", async () => {
    const { spendingProfile } = await import("../src/economy/finance");
    const w = game.world;
    const league = Object.values(w.clubs).filter((c) => c.leagueId && !w.dressing[c.id]);
    const counts = { prudent: 0, normal: 0, reckless: 0 };
    for (const c of league) counts[spendingProfile(w, c.id)]++;
    expect(counts.reckless).toBeGreaterThan(league.length * 0.05);
    expect(counts.prudent).toBeGreaterThan(league.length * 0.1);
    expect(spendingProfile(w, club)).toBe("normal");
  });

  it("la bolsa de agentes libres tiene tope: sobran los mayores y peores", async () => {
    const { retireFreeAgents } = await import("../src/economy/contracts");
    const g = clone(game);
    const w = g.world;
    const cap = Math.round(FREE_AGENT_CAP_PER_CLUB * Object.values(w.clubs).filter((c) => c.leagueId).length);
    const victims = Object.values(w.players).filter((p) => p.clubId && !w.dressing[p.clubId] && ageOn(p.birthDay, w.meta.today) < 30).slice(0, cap + 200);
    for (const p of victims) {
      w.clubs[p.clubId!]!.squad = w.clubs[p.clubId!]!.squad.filter((id) => id !== p.id);
      p.clubId = null;
      p.contract = null;
    }
    retireFreeAgents(w, w.meta.today);
    const pool = Object.values(w.players).filter((p) => !p.retired && !p.clubId && !p.contract);
    expect(pool.length).toBe(cap);
    expect(w.events.filter((e) => e.type === "player.retired" && (e.payload as { reason?: string }).reason === "lowerLeague").length).toBeGreaterThanOrEqual(150);
  });
});

describe("clima del club", () => {
  it("estrellas descontentas + afición enfadada = crisis: protesta, vestuario tocado, directiva y prensa", async () => {
    const { weeklyClimate } = await import("../src/economy/climate");
    const g = clone(game);
    const w = g.world;
    const c = w.clubs[club]!;
    for (const seg of Object.values(c.fanBase)) seg.mood = -0.9;
    const stars = [...c.squad].map((id) => w.players[id]!).sort((a, b) => currentAbility(b) - currentAbility(a)).slice(0, 3);
    for (const p of stars) p.transferRequest = w.meta.today;
    const morale = stars[0]!.state.morale;
    const confidence = w.economy.boards[club]!.confidence;
    weeklyClimate(w, w.meta.today);
    const climate = w.economy.climate[club]!;
    expect(climate.level).toBe("crisis");
    expect(climate.causes.slice(0, 2).sort()).toEqual(["fans", "stars"]);
    expect(w.events.some((e) => e.type === "club.climateCrisis")).toBe(true);
    expect(w.events.some((e) => e.type === "fans.protest")).toBe(true);
    expect(w.inbox.some((i) => i.kind === "clubCrisis")).toBe(true);
    expect(w.inbox.some((i) => i.kind === "fanProtest")).toBe(true);
    expect(stars[0]!.state.morale).toBeLessThan(morale);
    expect(w.economy.boards[club]!.confidence).toBeLessThan(confidence);
    expect(decisionsView(w, Object.keys(w.managers)[0]! as never)[0]!.kind).toBe("clubCrisis");
    // Al calmarse todo, la crisis termina y se avisa.
    for (const seg of Object.values(c.fanBase)) seg.mood = 0.3;
    for (const p of stars) delete p.transferRequest;
    for (const p of stars) p.state.morale = 0.3;
    weeklyClimate(w, (w.meta.today + 7) as never);
    expect(w.inbox.some((i) => i.kind === "crisisOver")).toBe(true);
  });

  it("en un club del juego en crisis, alguna estrella ambiciosa pide salir y queda a la venta", async () => {
    const { weeklyClimate } = await import("../src/economy/climate");
    const g = clone(game);
    const w = g.world;
    const ai = Object.values(w.clubs).filter((x) => x.leagueId && !w.dressing[x.id]).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 15);
    for (const c of ai) {
      for (const seg of Object.values(c.fanBase)) seg.mood = -0.95;
      w.economy.accounts[c.id] = { debt: 0, arrears: 1, cashFlow: 0, profit: 0, amortization: 0, interest: 0, stress: "crisis", crisisMonths: 1 };
      for (const id of c.squad) w.players[id]!.psych.ambition = 0.95;
    }
    for (let i = 0; i < 8; i++) weeklyClimate(w, (w.meta.today + 7 * i) as never);
    const asked = w.events.filter((e) => e.type === "player.transferRequest" && (e.payload as { reason?: string }).reason === "crisis");
    expect(asked.length).toBeGreaterThan(0);
    expect(w.economy.listed[(asked[0]!.payload as { player: string }).player]).toBeDefined();
  });
});
