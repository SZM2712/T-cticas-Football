// npm run sim:causality -- --seasons=20 --seed=123 [--out=docs/balance/fase6c1.md] [--manifests]
// Con --manifests el mundo va envuelto en la sonda de accesos (V-MAN): unas 10 veces más lento.
// Integridad causal de la Fase 6C.1 (V-CO-1, V-CG-1, V-MIG-3 en simulación). Un técnico humano da
// órdenes por la bandeja de sesión (con un doble envío a propósito), juega un partido en directo
// por temporada, guarda y carga una vez por temporada y, si lo echan, busca trabajo. Al cerrar
// cada temporada se valida todo el registro: hechos, comandos, solicitudes, resoluciones y
// entregas diferidas. Imprime, por temporada, los hechos y sus causas, el libro y el tiempo.

import { writeFileSync } from "node:fs";
import { probeWorld, type AccessLog } from "../../../packages/core/src/events/accessProbe";
import { COMMON_READS, CORE_INFRA, MANIFESTS, accessorSystem } from "../../../packages/core/src/events/manifests";
import {
  advanceDay, careerView, emptyInbox, finishLive, hashValue, markSaved, newGame, openGame, pruneInbox, seasonStartDay, submitCommand,
  validateCausality, type Command, type Game, type SessionInbox, type World,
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
const seed = opts.seed ?? "123";
const seasons = Number(opts.seasons ?? 20);
const logs: AccessLog[] = [];
/**
 * Mundo sin sonda. Lo que mira la propia simulación (elegir órdenes, hash, guardar, validar) no es
 * acceso de ningún sistema: va sobre este y no por el proxy, que solo debe ver al motor.
 */
let raw: World = newGame({ seed }, "quick").world;
/** Abre la partida; con --manifests, con el mundo envuelto en la sonda. */
function open(w: World): Game {
  raw = w;
  if (!opts.manifests) return openGame(w, "quick");
  const probe = probeWorld(w);
  logs.push(probe.log);
  return openGame(probe.world, "quick");
}
let game: Game = open(raw);
let inbox: SessionInbox = emptyInbox();
let token = 0;
const send = (cmd: Command) => submitCommand(game, inbox, { clientToken: `sim-${token++}`, cmd });

const w0 = raw;
const club = Object.values(w0.clubs).filter((c) => c.leagueId && c.nation === "ES")
  .sort((a, b) => b.reputation - a.reputation || a.id.localeCompare(b.id))[4]!.id;
send({ type: "takeCharge", club, name: "Simulación" });
send({ type: "setDelegation", offers: true, renewals: true, press: true });

interface Row {
  season: number;
  events: number;
  byCause: Record<string, number>;
  commands: number;
  rejected: number;
  replayed: number;
  deferred: number;
  maxSeq: number;
  live: string;
  reloaded: boolean;
  errors: string[];
  secs: number;
}
const rows: Row[] = [];
let seen = 0;
let replayed = 0;

/** Órdenes del día: charla cada 3 semanas, publicación cada mes, reunión al empezar temporada. */
function orders(w: World, dayOfSeason: number): void {
  const m = Object.values(w.managers)[0]!;
  if (!m.clubId) {
    const view = careerView(w, m.id);
    const offer = view?.offers[0];
    if (offer) send({ type: "answerJob", offer: offer.id, accept: true });
    else for (const v of view?.vacancies ?? []) if (!v.applied && v.level !== "above") send({ type: "applyJob", vacancy: v.id });
    return;
  }
  const squad = w.clubs[m.clubId]!.squad;
  if (dayOfSeason === 3) send({ type: "teamMeeting", style: "possession", objective: "topHalf", approach: "meritocracy" });
  if (dayOfSeason % 21 === 10 && squad.length) {
    const cmd: Command = { type: "talk", player: squad[(dayOfSeason / 21) % squad.length | 0]!, topic: "praise" } as Command;
    const tok = `sim-${token++}`;
    const a = submitCommand(game, inbox, { clientToken: tok, cmd });
    // Doble clic: el mismo sobre otra vez no aplica nada.
    const b = submitCommand(game, inbox, { clientToken: tok, cmd });
    if (b.status === "replayed" && b.result === a.result) replayed++;
  }
  if (dayOfSeason % 30 === 15) send({ type: "post", intent: "humble", tone: "calm", subject: { kind: "club", id: m.clubId } } as Command);
}

const t0 = performance.now();
for (let s = 0; s < seasons; s++) {
  const ts = performance.now();
  const season = raw.meta.season;
  const start = raw.meta.today;
  const end = seasonStartDay(season + 1);
  let live = "—";
  let reloaded = false;
  while (raw.meta.today <= end) {
    const w = raw;
    orders(w, w.meta.today - start);
    // Un partido en directo por temporada (R4): el día se suspende y lo cierra finishLive.
    const mine = Object.values(w.managers)[0]!.clubId;
    const match = live === "—" && mine && w.meta.today - start > 60
      ? Object.values(w.matches).find((m) => m.day === w.meta.today && !m.result && (m.home === mine || m.away === mine))
      : undefined;
    if (match) {
      advanceDay(game, { live: match.id });
      const refused = send({ type: "setDelegation", press: true });
      const r = finishLive(game).report;
      live = `${r.score.join("-")}${refused.status === "refused" ? " (órdenes bloqueadas)" : " (¡órdenes aceptadas!)"}`;
    } else advanceDay(game);
    // Guardar y cargar a mitad de temporada: mundo y bandeja juntos, la partida sigue con la copia.
    if (!reloaded && raw.meta.today - start === 150) {
      markSaved(inbox);
      const h = hashValue(raw);
      game = open(JSON.parse(JSON.stringify(raw)) as World);
      inbox = JSON.parse(JSON.stringify(inbox)) as SessionInbox;
      reloaded = hashValue(raw) === h;
    }
  }
  pruneInbox(inbox, raw.meta.today);
  const w = raw;
  const fresh = w.events.slice(seen);
  seen = w.events.length;
  const byCause: Record<string, number> = {};
  for (const e of fresh) {
    const k = e.cause.kind === "rule" ? e.cause.rule : e.cause.kind;
    byCause[k] = (byCause[k] ?? 0) + 1;
  }
  const resolutions = Object.values(w.ledger.resolutions);
  const perDay = new Map<number, number>();
  for (const e of fresh) perDay.set(e.day, Math.max(perDay.get(e.day) ?? 0, e.seq));
  rows.push({
    season, events: fresh.length, byCause, commands: Object.keys(w.ledger.commands).length,
    rejected: resolutions.filter((r) => r.status === "rejected").length, replayed, deferred: w.causal.deferred.length,
    maxSeq: Math.max(0, ...perDay.values()), live, reloaded, errors: validateCausality(w), secs: (performance.now() - ts) / 1000,
  });
  const r = rows.at(-1)!;
  console.log(`temporada ${season}/${String(season + 1).slice(2)} · ${r.events} hechos · ${r.commands} comandos · ${r.errors.length} errores · ${r.secs.toFixed(1)} s`);
  for (const e of r.errors.slice(0, 5)) console.log(`   ✘ ${e}`);
}

const total = (performance.now() - t0) / 1000;
const errors = rows.reduce((x, r) => x + r.errors.length, 0);
const checks: [string, boolean, string][] = [
  ["V-CO-1 / V-CG-1: ningún incumplimiento CG/CO al cerrar cada temporada", errors === 0, `${errors} incumplimientos`],
  ["Cada temporada tuvo su partido en directo y las órdenes se bloquearon mientras tanto", rows.every((r) => r.live.includes("bloqueadas")), rows.map((r) => r.live).join(" · ")],
  ["Guardar y cargar no cambia el mundo (hash idéntico)", rows.every((r) => r.reloaded), `${rows.filter((r) => r.reloaded).length}/${rows.length}`],
  ["Los dobles envíos devolvieron la respuesta guardada sin aplicar nada", replayed > 0 && inbox.diagnostics.tokenConflict === 0, `${replayed} repetidos, ${inbox.diagnostics.tokenConflict} conflictos`],
  ["Sin entregas diferidas olvidadas (no hay suscriptores en la 6C.1)", rows.every((r) => r.deferred === 0), rows.map((r) => r.deferred).join(" ")],
];
if (opts.manifests) {
  const bad = new Set<string>();
  for (const l of logs) {
    for (const kind of ["reads", "writes"] as const) {
      for (const [a, keys] of Object.entries(l[kind])) {
        const sys = accessorSystem(a);
        if (!sys) { bad.add(`paso sin sistema: ${a}`); continue; }
        const m = MANIFESTS[sys];
        const ok = new Set<string>([...m.owns, ...m.legacyWrites.map((x) => x.slice), ...CORE_INFRA, ...(kind === "reads" ? [...m.reads, ...COMMON_READS] : [])]);
        for (const k of keys) if (!ok.has(k)) bad.add(`${a} (${sys}) ${kind === "reads" ? "lee" : "escribe"} ${k}`);
      }
    }
  }
  checks.push(["V-MAN: ningún acceso al estado fuera de los manifiestos", bad.size === 0, bad.size ? [...bad].sort().join(" · ") : "0 accesos no declarados"]);
}
console.log(`\n${seasons} temporadas en ${total.toFixed(0)} s · hash final ${hashValue(raw)}`);
for (const [label, ok, v] of checks) console.log(`  ${ok ? "✔" : "✘"} ${label}: ${v}`);

if (opts.out) {
  const causes = [...new Set(rows.flatMap((r) => Object.keys(r.byCause)))].sort();
  const lines = [
    "# Integridad causal de la Fase 6C.1", "",
    `Generado con \`npm run sim:causality -- ${process.argv.slice(2).join(" ")}\`. Semilla ${seed}, ${seasons} temporadas, motor rápido.`,
    "Un técnico humano da órdenes por la bandeja de sesión (con un doble envío a propósito), juega un partido en directo por temporada, guarda y carga a mitad de temporada y, si lo echan, busca trabajo. Al cerrar cada temporada se valida todo el registro.", "",
    `| T | Hechos | ${causes.map((c) => `Causa ${c}`).join(" | ")} | Comandos (acum.) | Rechazados (acum.) | seq máx. en un día | Directo | Carga | Incumplimientos | s |`,
    `|---|---:|${causes.map(() => "---:").join("|")}|---:|---:|---:|---|---|---:|---:|`,
    ...rows.map((r) => `| ${r.season} | ${r.events} | ${causes.map((c) => r.byCause[c] ?? 0).join(" | ")} | ${r.commands} | ${r.rejected} | ${r.maxSeq} | ${r.live} | ${r.reloaded ? "✔" : "✘"} | ${r.errors.length} | ${r.secs.toFixed(0)} |`),
    "", `Tiempo total ${total.toFixed(0)} s. Hash final \`${hashValue(raw)}\`.`, "",
    "## Criterios", "", ...checks.map(([label, ok, v]) => `- ${ok ? "✔" : "✘"} ${label}: ${v}`), "",
  ];
  writeFileSync(opts.out, lines.join("\n"));
  console.log(`Escrito ${opts.out}`);
}
