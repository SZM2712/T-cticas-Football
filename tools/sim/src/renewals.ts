// npm run sim:renewals -- --seed=123 [--clubs=12] [--out=docs/balance/renovaciones.md]
// Balance de las renovaciones negociadas. Para cada jugador de varios clubes de liga (un técnico
// humano por club), mira la postura ante borradores con distintas subidas sobre su salario (firmaría,
// lo piensa, lo rechaza) y cuánto sube de verdad el salario que pide la contrapropuesta. Objetivo: subir un poco no basta casi nunca,
// pagar de sobra firma casi siempre, y la contrapropuesta queda en una subida razonable.

import { writeFileSync } from "node:fs";
import { advanceDay, applyCommand, contractStanceView, contractView, newGame, type ClubId, type Game, type World } from "@tf/core";

function args(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of process.argv.slice(2)) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]!] = m[2] ?? "true";
  }
  return out;
}

const opts = args();
const seed = opts.seed ?? "123";
const clubsN = Number(opts.clubs ?? 12);
const RAISES = [0, 0.05, 0.15, 0.3, 0.6];

const base: Game = newGame({ seed }, "quick");
advanceDay(base);
const clubs = Object.values(base.world.clubs).filter((c) => c.leagueId).sort((a, b) => a.id.localeCompare(b.id))
  .filter((_, i, all) => i % Math.max(1, Math.floor(all.length / clubsN)) === 0).slice(0, clubsN);

const clone = (w: World): World => JSON.parse(JSON.stringify(w)) as World;
const rows = RAISES.map((r) => ({ raise: r, signs: 0, thinking: 0, rejects: 0 }));
const counterRaise: number[] = [];
let players = 0;

for (const c of clubs) {
  // Un mundo por club: la postura no cambia nada y cada borrador solo toca a su jugador.
  const w = clone(base.world);
  if (!applyCommand(w, { type: "takeCharge", club: c.id as ClubId, name: "Sim" }).ok) continue;
  const mgr = Object.keys(w.managers).sort()[0]! as never;
  const ids = [...w.clubs[c.id]!.squad].sort().filter((id) => w.players[id]?.contract?.clubId === c.id && !w.players[id]?.contract?.loan);
  for (const id of ids) {
    players++;
    const draft = contractView(w, mgr, id as never)!.draft;
    for (const row of rows) {
      const stance = contractStanceView(w, mgr, id as never, { ...draft, wage: Math.round(draft.wage * (1 + row.raise)) });
      if (stance) row[stance === "signs" ? "signs" : stance]++;
    }
    const r = applyCommand(w, { type: "renewContract", player: id as never, wage: draft.wage, years: draft.years });
    if (r.ok && !r.renewal!.signed && r.renewal!.counter) counterRaise.push(r.renewal!.counter.wage / draft.wage - 1);
  }
}

const pct = (n: number) => `${((100 * n) / Math.max(1, players)).toFixed(1)} %`;
counterRaise.sort((a, b) => a - b);
const q = (f: number) => `${(100 * (counterRaise[Math.floor(f * (counterRaise.length - 1))] ?? 0)).toFixed(1)} %`;
const lines = [
  `# Balance de renovaciones (semilla ${seed}, ${clubs.length} clubes, ${players} jugadores)`,
  "",
  "| Subida ofrecida | Firmaría | Lo piensa | Lo rechaza |",
  "|---|---|---|---|",
  ...rows.map((r) => `| +${Math.round(r.raise * 100)} % | ${pct(r.signs)} | ${pct(r.thinking)} | ${pct(r.rejects)} |`),
  "",
  `Subida que pide la contrapropuesta (sin subir nada): mediana ${q(0.5)}, p10 ${q(0.1)}, p90 ${q(0.9)}.`,
];
console.log(lines.join("\n"));
if (opts.out) writeFileSync(opts.out, lines.join("\n") + "\n");
