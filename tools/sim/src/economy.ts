// npm run sim:economy -- --seasons=20 --seed=123 [--out=docs/balance/fase6.md]
// npm run sim:economy -- --scenario=escenario.json        (reproduce un escenario e imprime su hash)
// Simulación headless de la economía, el mercado y las carreras (Fase 6A). Un técnico humano lo
// delega todo en su asistente (ofertas, renovaciones y prensa) para ver el mundo "solo". Mide por
// temporada: traspasos y precios (con detector de traspasos absurdos), deuda y crisis, agentes
// libres, despidos y vacantes, concentración de talento y deriva de las reputaciones.

import { readFileSync, writeFileSync } from "node:fs";
import {
  ELITE_CA, FFP_DEBT_SHARE, SANE_PRICE, advanceDay, leagueCoefficients, applyCommand, careerView, currentAbility, newGame, quantile, runScenario, seasonStartDay,
  type ClubId, type Scenario, type World,
} from "@tf/core";

function args(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of process.argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]!] = m[2] ?? "true";
  }
  return out;
}

const opts = args();

if (opts.scenario) {
  const s = JSON.parse(readFileSync(opts.scenario, "utf8")) as Scenario;
  const t0 = performance.now();
  const run = runScenario(s);
  const failed = run.results.filter((r) => !r.result.ok);
  console.log(`Escenario ${opts.scenario}: ${s.steps.length} comandos, ${s.until} días, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  for (const f of failed) console.log(`  · paso ${f.step} (día ${f.day}) rechazado: ${f.result.ok ? "" : f.result.error}`);
  console.log(`Hash final: ${run.hash}`);
  process.exit(0);
}

const seed = opts.seed ?? "123";
const seasons = Number(opts.seasons ?? 20);
const game = newGame({ seed }, (opts.engine as never) ?? "quick");
const w = game.world;
const club = Object.values(w.clubs).filter((c) => c.leagueId && c.nation === "ES")
  .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[4]!.id as ClubId;
applyCommand(w, { type: "takeCharge", club, name: "Simulación" });
applyCommand(w, { type: "setDelegation", offers: true, renewals: true, press: true });
const startRep = new Map(Object.values(w.clubs).filter((c) => c.leagueId).map((c) => [c.id, c.reputation] as const));

interface Row {
  season: number;
  transfers: number;
  loans: number;
  frees: number;
  clauses: number;
  spend: number;
  ratioP50: number;
  ratioP90: number;
  ratioMax: number;
  absurd: number;
  freeAgents: number;
  overDebtCap: number;
  crisis: number;
  balanceP10: number;
  balanceP50: number;
  balanceP90: number;
  aiSacked: number;
  vacancyDays: number;
  topShare: number;
  repDrift: number;
  human: string;
  newCrises: number;
  causes: string;
  population: number;
  elite: number;
  climateCrises: number;
  climateCauses: string;
  protests: number;
  starRequests: number;
  big: BigFive;
}

/** Cuota de los 100 mejores jugadores que está en el 10 % de clubes con más de ellos. */
function topShare(world: World): number {
  const best = Object.values(world.players).filter((p) => !p.retired && p.clubId).sort((a, b) => currentAbility(b) - currentAbility(a) || a.id.localeCompare(b.id)).slice(0, 100);
  const by = new Map<string, number>();
  for (const p of best) by.set(p.clubId!, (by.get(p.clubId!) ?? 0) + 1);
  const league = Object.values(world.clubs).filter((c) => c.leagueId).length;
  const counts = [...by.values()].sort((a, b) => b - a).slice(0, Math.ceil(league / 10));
  return counts.reduce((s, x) => s + x, 0) / 100;
}

/** Las 5 grandes ligas al final de la temporada: puntos del campeón y mejor ataque (por 38 partidos), máximo goleador; empates de todas las ligas. */
interface BigFive { champ: number[]; best: number[]; top: number[]; draw: number }
function bigFive(season: number): BigFive {
  const coef = leagueCoefficients(w);
  const out: BigFive = { champ: [], best: [], top: [], draw: 0 };
  let n = 0;
  let draws = 0;
  const byComp = new Map<string, Map<string, { pts: number; gf: number; n: number }>>();
  for (const m of Object.values(w.matches)) {
    const c = w.competitions[m.competitionId];
    if (!m.result || !c || c.kind !== "league" || c.teamType !== "club" || c.season !== season) continue;
    const { home, away } = m.result;
    n++;
    if (home === away) draws++;
    const lid = w.clubs[c.participants[0]!]?.leagueId;
    if (!lid || coef.get(lid) !== 2) continue;
    const t = byComp.get(c.id) ?? new Map<string, { pts: number; gf: number; n: number }>();
    byComp.set(c.id, t);
    for (const [id, gf, ga] of [[m.home, home, away], [m.away, away, home]] as const) {
      const r = t.get(id) ?? { pts: 0, gf: 0, n: 0 };
      r.gf += gf;
      r.n++;
      r.pts += gf > ga ? 3 : gf === ga ? 1 : 0;
      t.set(id, r);
    }
  }
  for (const [compId, t] of [...byComp].sort((a, b) => a[0].localeCompare(b[0]))) {
    const rows = [...t.values()];
    const champ = rows.reduce((a, b) => (b.pts > a.pts ? b : a));
    out.champ.push(Math.round((champ.pts / champ.n) * 38));
    out.best.push(Math.round(Math.max(...rows.map((r) => r.gf / r.n)) * 38));
    out.top.push(Math.max(0, ...Object.values(w.stats[compId] ?? {}).map((x) => x.goals)));
  }
  out.draw = n ? (100 * draws) / n : 0;
  return out;
}

/** El técnico en paro se postula cada semana a las vacantes a su nivel y acepta la primera oferta. */
function lookForWork(): void {
  const m = Object.values(w.managers)[0]!;
  const view = careerView(w, m.id);
  if (!view) return;
  const offer = view.offers[0];
  if (offer) {
    applyCommand(w, { type: "answerJob", offer: offer.id, accept: true });
    return;
  }
  if (m.clubId) return;
  for (const v of view.vacancies) if (!v.applied && v.level !== "above") applyCommand(w, { type: "applyJob", vacancy: v.id });
}

const rows: Row[] = [];
const share0 = topShare(w);
const population0 = Object.values(w.players).filter((p) => !p.retired).length;
const elite0 = Object.values(w.players).filter((p) => !p.retired && currentAbility(p) >= ELITE_CA).length;
let seenTransfers = 0;
let seenEvents = 0;
const t0 = performance.now();
for (let s = 0; s < seasons; s++) {
  const season = w.meta.season;
  const end = seasonStartDay(season + 1);
  let big: BigFive = { champ: [], best: [], top: [], draw: 0 };
  while (w.meta.today <= end) {
    advanceDay(game);
    // Día recién simulado (el abierto es el siguiente).
    const played = w.meta.today - 1;
    if (played % 7 === 0) lookForWork();
    // Justo antes del cierre (después se archivan las estadísticas de la temporada).
    if (played === end - 3) big = bigFive(season);
  }
  const ts = w.economy.transfers.slice(seenTransfers);
  seenTransfers = w.economy.transfers.length;
  const evs = w.events.slice(seenEvents);
  seenEvents = w.events.length;
  const paid = ts.filter((t) => t.fee > 0 && t.value > 0);
  // Los absurdos se listan para poder investigarlos.
  for (const t of paid.filter((t) => t.fee / t.value > SANE_PRICE[1] || t.fee / t.value < SANE_PRICE[0] * 0.5)) console.log(`  absurdo: ${JSON.stringify(t)}`);
  const ratios = paid.map((t) => t.fee / t.value).sort((a, b) => a - b);
  const league = Object.values(w.clubs).filter((c) => c.leagueId);
  const bal = league.map((c) => c.finances.balance / Math.max(1, c.finances.revenue * 1e6)).sort((a, b) => a - b);
  const filled = Object.values(w.economy.vacancies).filter((v) => v.filled && v.filled.day >= end - 365);
  const mgr = Object.values(w.managers)[0]!;
  rows.push({
    season,
    transfers: ts.filter((t) => t.kind === "transfer").length,
    loans: ts.filter((t) => t.kind === "loan").length,
    frees: ts.filter((t) => t.kind === "free").length,
    clauses: ts.filter((t) => t.kind === "releaseClause" || t.kind === "relegationExit").length,
    spend: paid.reduce((x, t) => x + t.fee, 0) / 1e6,
    ratioP50: ratios.length ? quantile(ratios, 0.5) : 0,
    ratioP90: ratios.length ? quantile(ratios, 0.9) : 0,
    ratioMax: ratios.length ? ratios[ratios.length - 1]! : 0,
    absurd: paid.filter((t) => t.fee / t.value > SANE_PRICE[1] || t.fee / t.value < SANE_PRICE[0] * 0.5).length,
    freeAgents: Object.values(w.players).filter((p) => !p.retired && !p.contract).length,
    overDebtCap: league.filter((c) => c.finances.balance < -c.finances.revenue * 1e6 * FFP_DEBT_SHARE).length,
    crisis: Object.values(w.economy.accounts).filter((a) => a.stress === "crisis").length,
    balanceP10: quantile(bal, 0.1),
    balanceP50: quantile(bal, 0.5),
    balanceP90: quantile(bal, 0.9),
    aiSacked: evs.filter((e) => e.type === "board.aiSacked").length,
    vacancyDays: filled.length ? filled.reduce((x, v) => x + (v.filled!.day - v.opened), 0) / filled.length : 0,
    topShare: topShare(w),
    repDrift: league.reduce((x, c) => x + Math.abs(c.reputation - (startRep.get(c.id) ?? c.reputation)), 0) / league.length,
    newCrises: evs.filter((e) => e.type === "club.crisis").length,
    causes: Object.entries(evs.filter((e) => e.type === "club.crisis").reduce((m: Record<string, number>, e) => {
      const d = e.payload as { cause: string; profile: string };
      const k = `${d.cause}/${d.profile}`;
      m[k] = (m[k] ?? 0) + 1;
      return m;
    }, {})).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}:${n}`).join(" ") || "—",
    climateCrises: evs.filter((e) => e.type === "club.climateCrisis").length,
    climateCauses: Object.entries(evs.filter((e) => e.type === "club.climateCrisis").reduce((m: Record<string, number>, e) => {
      const k = String((e.payload as { causes: string }).causes || "—");
      m[k] = (m[k] ?? 0) + 1;
      return m;
    }, {})).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => `${k}:${n}`).join(" ") || "—",
    protests: evs.filter((e) => e.type === "fans.protest").length,
    starRequests: evs.filter((e) => e.type === "player.transferRequest" && (e.payload as { reason?: string }).reason === "crisis").length,
    population: Object.values(w.players).filter((p) => !p.retired).length,
    elite: Object.values(w.players).filter((p) => !p.retired && currentAbility(p) >= ELITE_CA).length,
    big,
    human: mgr.clubId ? `${w.clubs[mgr.clubId]!.name} (${w.economy.boards[mgr.clubId]?.stage ?? "?"})` : "en paro",
  });
  const r = rows[rows.length - 1]!;
  console.log(
    `T${season}: ${r.transfers} traspasos, ${r.loans} cesiones, ${r.frees} libres · gasto ${r.spend.toFixed(0)} M · precio/valor P50 ${r.ratioP50.toFixed(2)} máx ${r.ratioMax.toFixed(2)} · ` +
      `absurdos ${r.absurd} · libres en paro ${r.freeAgents} · población ${r.population} · élite ${r.elite} · crisis económicas ${r.crisis} (nuevas ${r.newCrises}: ${r.causes}) · crisis de club ${r.climateCrises} (${r.climateCauses}) · protestas ${r.protests} · estrellas que piden salir ${r.starRequests} · despidos IA ${r.aiSacked} · técnico: ${r.human} · ${((performance.now() - t0) / 1000).toFixed(0)} s`,
  );
}

const f2 = (x: number) => x.toFixed(2);
const sum = (k: keyof Row) => rows.reduce((x, r) => x + (r[k] as number), 0);
const max = (k: keyof Row) => Math.max(...rows.map((r) => r[k] as number));
const leagueClubs = Object.values(w.clubs).filter((c) => c.leagueId).length;
const checks: [string, boolean, string][] = [
  ["0 traspasos absurdos (precio fuera de [0.17, 3.5] × valor)", sum("absurd") === 0, String(sum("absurd"))],
  ["Hay crisis (alguna en el periodo) pero ≤ 5 % de los clubes de liga a la vez", sum("newCrises") > 0 && max("crisis") <= Math.ceil(leagueClubs * 0.05), `${sum("newCrises")} nuevas, máx. ${max("crisis")} a la vez`],
  ["Hay crisis de club (resultados, afición, estrellas) cada temporada, sin que sea lo normal (≤ 15 % de los clubes)", rows.every((r) => r.climateCrises > 0 && r.climateCrises <= leagueClubs * 0.15), rows.map((r) => r.climateCrises).join(" → ")],
  ["Población estable (±5 % de la inicial)", rows.every((r) => Math.abs(r.population / population0 - 1) <= 0.05), `${population0} → ${rows.map((r) => r.population).join(" → ")}`],
  ["Élite sin inflarse (≤ +25 % de la inicial)", max("elite") <= elite0 * 1.25, `${elite0} → ${rows.map((r) => r.elite).join(" → ")}`],
  ["Clubes por encima del tope de deuda ≤ 5 %", max("overDebtCap") <= Math.ceil(leagueClubs * 0.05), String(max("overDebtCap"))],
  ["Bolsa de agentes libres estable (las 3 últimas temporadas crece ≤ 10 %)", rows.length < 4 || rows[rows.length - 1]!.freeAgents <= 1.1 * rows[rows.length - 4]!.freeAgents, rows.map((r) => r.freeAgents).join(" → ")],
  [`Concentración de talento estable (top 10 % de clubes con los 100 mejores: inicio ${f2(share0)}, deriva ≤ 0.08)`, Math.abs(max("topShare") - share0) <= 0.08, f2(max("topShare"))],
  ["Ninguna vacante tarda más de 40 días en cubrirse (media)", max("vacancyDays") <= 40, f2(max("vacancyDays"))],
];
// Premios: una fila por gala celebrada (la de la última temporada cae fuera del periodo).
interface AwardRow { season: number; player: string; playerGoals: number; playerApps: number; shoeGoals: number; shoeShared: number; keeperCs: number; coach: string; goalKind: string }
const awardRows: AwardRow[] = [];
const nameOf = (id: string) => {
  const p = w.players[id as never];
  return p ? `${p.firstName} ${p.lastName} (${p.position})` : id;
};
for (const a of w.media.awards.filter((x) => x.presented)) {
  const res = (k: string) => a.results.find((r) => r.kind === k);
  const top = (k: string) => res(k)?.ranking[0]?.nominee;
  const bp = top("bestPlayer");
  const coach = top("bestCoach");
  awardRows.push({
    season: a.season,
    player: bp ? nameOf(bp.subject.id) : "—",
    playerGoals: bp?.line.goals ?? 0,
    playerApps: bp?.line.apps ?? 0,
    shoeGoals: top("topScorer")?.line.goals ?? 0,
    shoeShared: res("topScorer")?.winners.length ?? 0,
    keeperCs: top("bestKeeper")?.line.cleanSheets ?? 0,
    coach: coach ? `${coach.line.position}.º (esp. ${coach.line.expected}.º)` : "—",
    goalKind: top("bestGoal")?.goal?.kind ?? "—",
  });
}
const shoe = awardRows.map((r) => r.shoeGoals);
checks.push(
  ["Hay gala con los 5 premios cada temporada cerrada", awardRows.length >= seasons - 1 && w.media.awards.filter((x) => x.presented).every((a) => a.results.length === 5), `${awardRows.length} galas`],
  ["Bota de Oro realista (ganador entre 25 y 50 goles de liga, el rango real 2000-2026)", shoe.every((g) => g >= 25 && g <= 50), shoe.join(" · ")],
  ["El mejor entrenador supera lo esperado o gana títulos (posición ≤ esperada)", w.media.awards.filter((x) => x.presented).every((a) => { const l = a.results.find((r) => r.kind === "bestCoach")?.ranking[0]?.nominee.line; return !l || (l.position ?? 99) <= (l.expected ?? 0); }), awardRows.map((r) => r.coach).join(" · ")],
);

// Superequipos y goleadores de las 5 grandes ligas frente a los datos reales 2010-11 a 2025-26.
const allChamp = rows.flatMap((r) => r.big.champ).sort((a, b) => a - b);
const allBest = rows.flatMap((r) => r.big.best).sort((a, b) => a - b);
const allTop = rows.flatMap((r) => r.big.top).sort((a, b) => a - b);
const share = (v: number[], f: (x: number) => boolean) => v.filter(f).length / Math.max(1, v.length);
const drawMean = rows.reduce((x, r) => x + r.big.draw, 0) / Math.max(1, rows.length);
checks.push(
  ["Campeones de las 5 grandes con ~88–90 puntos como en la realidad (mediana entre 82 y 95, por 38 partidos)", quantile(allChamp, 0.5) >= 82 && quantile(allChamp, 0.5) <= 95, `mediana ${quantile(allChamp, 0.5)} (P10 ${quantile(allChamp, 0.1)}, P90 ${quantile(allChamp, 0.9)})`],
  ["Mejor ataque de las 5 grandes (mediana entre 78 y 98 goles por 38 partidos; real ~88)", quantile(allBest, 0.5) >= 78 && quantile(allBest, 0.5) <= 98, `mediana ${quantile(allBest, 0.5)} (máx. ${allBest[allBest.length - 1] ?? 0})`],
  ["Máximo goleador de liga como en la realidad (mediana 25–31; real 28)", quantile(allTop, 0.5) >= 25 && quantile(allTop, 0.5) <= 31, `mediana ${quantile(allTop, 0.5)}, P90 ${quantile(allTop, 0.9)}, máx. ${allTop[allTop.length - 1] ?? 0}`],
  ["Fenómenos: temporadas de 40+ goles raras pero presentes (entre 2 % y 15 %; real 7,5 %)", share(allTop, (x) => x >= 40) >= 0.02 && share(allTop, (x) => x >= 40) <= 0.15, `${(100 * share(allTop, (x) => x >= 40)).toFixed(1)} % (${allTop.filter((x) => x >= 40).join(", ") || "ninguna"})`],
  ["Empates de liga entre 24 % y 28 % (media del periodo)", drawMean >= 24 && drawMean <= 28, `${drawMean.toFixed(1)} %`],
);

console.log("\nCriterios:");
for (const [label, ok, v] of checks) console.log(`  ${ok ? "✔" : "✘"} ${label}: ${v}`);

if (opts.out) {
  const lines = [
    `# Balance de la Fase 6A: economía, mercado y carreras`, "",
    `Semilla ${seed}, ${seasons} temporadas, motor rápido. Un técnico humano lo delega todo en su asistente.`, "",
    `| T | Traspasos | Cesiones | Libres | Cláusulas | Gasto M€ | P/V P50 | P/V P90 | P/V máx | Absurdos | En paro | Deuda>tope | Crisis | Caja/ingr. P10 | P50 | P90 | Despidos IA | Días vacante | Top-10 % | Deriva rep. | Técnico | Crisis nuevas (causa/perfil) | Población | Élite | Crisis de club (frentes) | Protestas | Estrellas que piden salir |`,
    `|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---|---:|---:|`,
    ...rows.map((r) => `| ${r.season} | ${r.transfers} | ${r.loans} | ${r.frees} | ${r.clauses} | ${r.spend.toFixed(0)} | ${f2(r.ratioP50)} | ${f2(r.ratioP90)} | ${f2(r.ratioMax)} | ${r.absurd} | ${r.freeAgents} | ${r.overDebtCap} | ${r.crisis} | ${f2(r.balanceP10)} | ${f2(r.balanceP50)} | ${f2(r.balanceP90)} | ${r.aiSacked} | ${r.vacancyDays.toFixed(1)} | ${f2(r.topShare)} | ${r.repDrift.toFixed(3)} | ${r.human} | ${r.causes} | ${r.population} | ${r.elite} | ${r.climateCrises} (${r.climateCauses}) | ${r.protests} | ${r.starRequests} |`),
    "", "## Superequipos y goleadores (5 grandes ligas, por 38 partidos)", "",
    "Referencia real 2010-11 a 2025-26: campeones con ~88–90 puntos, mejor ataque ~88 goles, máximo goleador de liga con mediana 28 (P10 21, P90 36) y 40+ goles en 6 de 80 temporadas.", "",
    "| T | Puntos del campeón | Mejor ataque | Máximo goleador | Empates (todas las ligas) |",
    "|---|---|---|---|---:|",
    ...rows.map((r) => `| ${r.season} | ${r.big.champ.join(" · ")} | ${r.big.best.join(" · ")} | ${r.big.top.join(" · ")} | ${r.big.draw.toFixed(1)} % |`),
    "", "## Premios (gala de cada temporada)", "",
    "| T | Mejor jugador | Goles | Partidos | Bota de Oro (goles de liga) | Compartida | Mejor portero (porterías a cero) | Mejor entrenador | Mejor gol |",
    "|---|---|---:|---:|---:|---:|---:|---|---|",
    ...awardRows.map((r) => `| ${r.season} | ${r.player} | ${r.playerGoals} | ${r.playerApps} | ${r.shoeGoals} | ${r.shoeShared} | ${r.keeperCs} | ${r.coach} | ${r.goalKind} |`),
    "", "## Criterios", "", ...checks.map(([label, ok, v]) => `- ${ok ? "✔" : "✘"} ${label}: ${v}`), "",
  ];
  writeFileSync(opts.out, lines.join("\n"));
  console.log(`Escrito ${opts.out}`);
}
