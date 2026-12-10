import type { AnalyticsTier, AnalyticsView } from "@tf/core";
import { useEffect, useState } from "react";
import { call } from "../client";
import { dateOfDay, money } from "../format";
import { act, useView } from "../hooks";
import { useT } from "../i18n";
import { useUi } from "../store";
import { HBars, LineChart, MirrorBars, Scatter, Stat } from "./charts";
import { Compare } from "./Compare";

const BOARDS = ["team", "players", "compare", "match", "economy", "sales", "admin"] as const;
type Board = (typeof BOARDS)[number];

/** Tableros que estrenan contenido en cada nivel (para marcar las novedades al subir). */
const NEW_AT: Record<AnalyticsTier, readonly Board[]> = {
  basic: [],
  standard: ["team", "players", "compare", "match", "economy", "sales", "admin"],
  advanced: ["team", "players", "compare", "match", "economy", "sales", "admin"],
  elite: ["team", "players", "compare", "economy", "sales", "admin"],
};
const SEEN_KEY = "tf.analyticsSeen";

/** Último nivel que el usuario ya vio (por navegador; si no se puede leer, no hay novedades). */
function readSeen(): number | null {
  try {
    const x = localStorage.getItem(SEEN_KEY);
    return x === null ? null : Number(x);
  } catch {
    return null;
  }
}
function writeSeen(rank: number): void {
  try {
    localStorage.setItem(SEEN_KEY, String(rank));
  } catch {
    // Sin almacenamiento: simplemente no se recuerdan las novedades vistas.
  }
}
const LEVELS: AnalyticsTier[] = ["basic", "standard", "advanced", "elite"];
const at = (t: AnalyticsTier, min: AnalyticsTier) => LEVELS.indexOf(t) >= LEVELS.indexOf(min);

type T = ReturnType<typeof useT>["t"];

/** Departamento de análisis: tableros de equipo, jugadores, partido, economía, ventas y administración. */
export function Analytics() {
  const { t, locale } = useT();
  const team = useUi((s) => s.team);
  const v = useView("analytics", team ? { team } : null);
  const board = useUi((s) => s.board) as Board;
  const setBoard = (b: Board) => useUi.getState().set({ board: b });
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<Board[]>([]);
  const rank = v ? LEVELS.indexOf(v.department.tier) : -1;
  const [seen] = useState(readSeen);
  // Novedades: si el nivel subió desde la última visita (mejora o club más grande).
  const fresh = seen !== null && rank > seen ? LEVELS.slice(seen + 1, rank + 1).flatMap((x) => NEW_AT[x]) : [];
  useEffect(() => {
    if (rank >= 0) writeSeen(rank);
  }, [rank]);
  if (!team) return <p>{t("match.noWatch")}</p>;
  if (!v) return null;
  const isNew = (b: Board) => fresh.includes(b) && !opened.includes(b) && board !== b;
  const open = (b: Board) => {
    setBoard(b);
    setOpened((o) => (o.includes(b) ? o : [...o, b]));
  };
  const d = v.department;
  const upgrade = () => act(async () => {
    const r = await call("command", { cmd: { type: "upgradeAnalytics" } });
    setError(r.ok ? null : t(r.error));
  });
  return (
    <div className="analytics">
      <div className="dept">
        <strong>{t("an.department")}</strong>
        <span className="chip">{t(`anTier.${d.tier}`)}</span>
        <span className="hint">{t("an.sizeGives", { tier: t(`anTier.${d.sizeTier}`) })}</span>
        {d.building && <span className="chip ok">{t("an.building", { tier: t(`anTier.${d.building.tier}`), date: dateOfDay(d.building.ready, locale) })}</span>}
        {d.canInvest && d.next && (
          <>
            <button className="primary" onClick={upgrade} disabled={v.economy.balance < d.next.cost}>{t("an.upgrade", { tier: t(`anTier.${d.next.tier}`), cost: money(d.next.cost, locale), days: d.next.days })}</button>
            {v.economy.balance < d.next.cost && <span className="hint">{t("an.needCash", { cost: money(d.next.cost, locale) })}</span>}
          </>
        )}
        {error && <span className="error">{error}</span>}
      </div>
      {fresh.length > 0 && <p className="news">{t("an.newTier", { tier: t(`anTier.${v.department.tier}`) })}</p>}
      <div className="subtabs">
        {BOARDS.map((b) => (
          <button key={b} className={board === b ? "active" : ""} onClick={() => open(b)}>
            {t(`anBoard.${b}`)}{isNew(b) && <span className="new-dot" aria-label={t("an.new")} />}
          </button>
        ))}
      </div>
      {board === "compare" && <Compare team={team} />}
      {board === "team" && <TeamBoard v={v} t={t} />}
      {board === "players" && <PlayersBoard v={v} t={t} locale={locale} />}
      {board === "match" && <MatchBoard v={v} t={t} locale={locale} />}
      {board === "economy" && <EconomyBoard v={v} t={t} locale={locale} />}
      {board === "sales" && <SalesBoard v={v} t={t} locale={locale} />}
      {board === "admin" && <AdminBoard v={v} t={t} locale={locale} />}
    </div>
  );
}

/** Puestos que se marcan en el eje: el 1, los múltiplos de 5 y el último. */
function positionTicks(teams: number): number[] {
  const out = [1];
  for (let k = 5; k < teams; k += 5) out.push(k);
  if (teams > 1) out.push(teams);
  return out;
}

function TeamBoard({ v, t }: { v: AnalyticsView; t: T }) {
  const tier = v.department.tier;
  const ms = v.team.matches;
  if (!ms.length) return <p className="hint">{t("an.noMatches")}</p>;
  const labels = ms.map((m) => String(m.round));
  const tipLabel = (i: number) => `${t("an.round", { n: ms[i]!.round })} · ${ms[i]!.home ? t("an.vs") : t("an.at")} ${ms[i]!.opponent} · ${ms[i]!.gf}-${ms[i]!.ga}`;
  const form = ms.slice(-5).map((m) => (m.gf > m.ga ? "W" : m.gf < m.ga ? "L" : "D"));
  const pts = ms.reduce((s, m) => s + m.points, 0);
  const last = ms[ms.length - 1]!;
  const possession = v.team.comparison?.find((c) => c.metric === "possession")?.club;
  return (
    <>
      <div className="tiles">
        <Stat label={t("an.form")} value={form.map((f) => t(`an.form.${f}`)).join(" ")} />
        <Stat label={t("an.points")} value={String(pts)} note={t("an.inMatches", { n: ms.length })} />
        <Stat label={t("an.goals")} value={`${ms.reduce((s, m) => s + m.gf, 0)} – ${ms.reduce((s, m) => s + m.ga, 0)}`} />
        {at(tier, "standard") && <Stat label={t("an.position")} value={`${last.position}º`} note={t("an.ofTeams", { n: v.team.teams })} />}
        {possession !== undefined && <Stat label={t("an.metric.possession")} value={`${Math.round(possession)}%`} note={t("an.perMatch")} />}
      </div>
      <div className="dash">
        <MirrorBars title={t("an.goalsPerMatch")} labels={labels} up={ms.map((m) => m.gf)} down={ms.map((m) => m.ga)} upName={t("an.for")} downName={t("an.against")} tipLabel={tipLabel} />
        {at(tier, "standard")
          ? <LineChart title={t("an.positionByRound")} subtitle={t("an.topIsFirst")} labels={labels} invert min={1} max={Math.max(2, v.team.teams)} tickValues={positionTicks(v.team.teams)} series={[{ name: t("an.position"), color: "1", values: ms.map((m) => m.position) }]} tipLabel={tipLabel} format={(x) => `${Math.round(x)}º`} />
          : null}
        {at(tier, "standard")
          ? <LineChart title={t("an.pointsRace")} labels={labels} step series={[{ name: t("an.points"), color: "1", values: ms.map((m) => m.total) }]} tipLabel={tipLabel} />
          : null}
        {at(tier, "advanced")
          ? <LineChart title={t("an.xgPerMatch")} subtitle={t("an.xgHelp")} labels={labels} series={[{ name: t("an.xgFor"), color: "1", values: ms.map((m) => m.xgFor ?? null) }, { name: t("an.xgAgainst"), color: "2", values: ms.map((m) => m.xgAgainst ?? null) }]} tipLabel={tipLabel} format={(x) => x.toFixed(2)} />
          : null}
        {v.team.comparison
          ? <HBars title={t("an.vsLeague")} subtitle={t("an.perMatch")} seriesName={v.club.name} refName={t("an.leagueAvg")} rows={v.team.comparison.filter((c) => c.metric !== "possession").map((c) => ({ label: t(`an.metric.${c.metric}`), value: c.club, ref: c.league }))} format={(x) => x.toFixed(2)} />
          : null}
        {at(tier, "advanced")
          ? <LineChart title={t("an.shotsPerMatch")} labels={labels} series={[{ name: t("an.for"), color: "1", values: ms.map((m) => m.shotsFor ?? null) }, { name: t("an.against"), color: "2", values: ms.map((m) => m.shotsAgainst ?? null) }]} tipLabel={tipLabel} />
          : null}
        {v.team.opponent ? (
          <div className="chart-card">
            <strong>{t("an.nextOpponent", { name: v.team.opponent.name })}</strong>
            <p>{v.team.opponent.form.map((f, i) => <span key={i} className={`form-pill ${f}`}>{t(`an.form.${f}`)}</span>)}</p>
            <div className="tiles">
              <Stat label={t("an.metric.goalsFor")} value={v.team.opponent.gf.toFixed(2)} />
              <Stat label={t("an.metric.goalsAgainst")} value={v.team.opponent.ga.toFixed(2)} />
              {v.team.opponent.xgFor !== undefined && <Stat label={t("an.metric.xgFor")} value={v.team.opponent.xgFor.toFixed(2)} />}
              {v.team.opponent.xgAgainst !== undefined && <Stat label={t("an.metric.xgAgainst")} value={v.team.opponent.xgAgainst.toFixed(2)} />}
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}

function PlayersBoard({ v, t, locale }: { v: AnalyticsView; t: T; locale: string }) {
  const tier = v.department.tier;
  const ps = v.players;
  const contributors = ps.filter((p) => p.goals + p.assists > 0).slice(0, 12);
  const per90 = ps.filter((p) => (p.minutes ?? 0) >= 270 && p.goals + p.assists > 0).map((p) => ({ label: p.name, value: Math.round(((p.goals + p.assists) * 90 * 100) / p.minutes!) / 100 }))
    .sort((a, b) => b.value - a.value).slice(0, 12);
  return (
    <div className="dash">
      <HBars title={t("an.goalsAssists")} rows={contributors.map((p) => ({ label: p.name, value: p.goals + p.assists }))} />
      {at(tier, "standard")
        ? <HBars title={t("an.per90")} subtitle={t("an.min270")} rows={per90} format={(x) => x.toFixed(2)} />
        : null}
      {at(tier, "standard")
        ? <Scatter title={t("an.ratingVsMinutes")} xName={t("an.minutes")} yName={t("an.rating")} points={ps.filter((p) => p.rating !== null && p.rating !== undefined).map((p) => ({ x: p.minutes ?? 0, y: p.rating!, label: p.name }))} formatY={(y) => y.toFixed(1)} />
        : null}
      {at(tier, "standard")
        ? <Scatter title={t("an.ageVsLevel")} xName={t("squad.age")} yName={t("squad.level")} points={ps.map((p) => ({ x: p.age, y: p.level ?? 0, label: p.name }))} />
        : null}
      {at(tier, "advanced")
        ? <Scatter title={t("an.wageVsLevel")} subtitle={t("an.wageVsLevelHelp")} xName={t("squad.wage")} yName={t("squad.level")} points={ps.filter((p) => p.wage).map((p) => ({ x: p.wage!, y: p.level ?? 0, label: p.name }))} formatX={(x) => money(x, locale)} />
        : null}
      {at(tier, "elite")
        ? <HBars title={t("an.squadValue")} rows={[...ps].filter((p) => p.value).sort((a, b) => b.value! - a.value!).slice(0, 12).map((p) => ({ label: p.name, value: p.value! }))} format={(x) => money(x, locale)} />
        : null}
    </div>
  );
}

function MatchBoard({ v, t, locale }: { v: AnalyticsView; t: T; locale: string }) {
  const m = v.lastMatch;
  if (!m) return <p className="hint">{t("an.noMatches")}</p>;
  const us = m.side;
  const them = (1 - us) as 0 | 1;
  const names: [string, string] = [m.home, m.away];
  const row = (label: string, pair: [number, number] | undefined, fmt = (x: number) => String(x)) => {
    if (!pair) return null;
    const a = pair[us], b = pair[them];
    const total = a + b || 1;
    return (
      <>
        <strong style={{ textAlign: "right" }}>{fmt(a)}</strong>
        <div>
          <div className="hint" style={{ textAlign: "center", fontSize: "0.8rem" }}>{label}</div>
          <div className="bar-pair"><span style={{ flex: a / total }} /><span style={{ flex: b / total }} /></div>
        </div>
        <strong>{fmt(b)}</strong>
      </>
    );
  };
  const tier = v.department.tier;
  return (
    <div className="dash">
      <div className="chart-card">
        <div className="hint">{dateOfDay(m.day, locale)}</div>
        <h3 style={{ margin: "4px 0 10px" }}>{names[us]} {m.score[us]} – {m.score[them]} {names[them]}</h3>
        <div className="chart-legend"><span><i className="swatch s-1" />{names[us]}</span><span><i className="swatch s-2" />{names[them]}</span></div>
        {at(tier, "standard") ? (
          <div className="match-stats">
            {row(t("an.possession"), m.possession !== undefined ? [m.possession, 100 - m.possession] : undefined, (x) => `${x}%`)}
            {row(t("an.shots"), m.shots)}
            {row(t("an.onTarget"), m.onTarget)}
            {row("xG", m.xg, (x) => x.toFixed(2))}
          </div>
        ) : null}
        {m.motm && <p>{t("an.motm", { name: m.motm })}</p>}
        {!m.xg && at(tier, "standard") && !at(tier, "advanced") && <p className="hint">{t("an.locked", { tier: t("anTier.advanced") })}</p>}
      </div>
      <div className="chart-card">
        <strong>{t("an.timeline")}</strong>
        <ul className="factors">
          {[...m.goals.map((g) => ({ minute: g.minute, side: g.side, text: `⚽ ${g.scorer}${g.assist ? ` (${g.assist})` : ""}` })),
            ...m.cards.map((c) => ({ minute: c.minute, side: c.side, text: `${c.red ? "🟥" : "🟨"} ${c.player}` }))]
            .sort((a, b) => a.minute - b.minute)
            .map((e, i) => <li key={i}><span className="hint">{e.minute}'</span> <i className={`swatch s-${e.side === us ? "1" : "2"}`} />{e.text}</li>)}
        </ul>
      </div>
    </div>
  );
}

function EconomyBoard({ v, t, locale }: { v: AnalyticsView; t: T; locale: string }) {
  const e = v.economy;
  const tier = v.department.tier;
  const m = (x: number) => money(x, locale);
  const months = e.months ?? [];
  const mLabel = (i: number) => new Date(Date.UTC(months[i]!.year, months[i]!.month - 1, 1)).toLocaleDateString(locale, { month: "short", year: "2-digit", timeZone: "UTC" });
  return (
    <>
      <div className="tiles">
        <Stat label={t("club.balance")} value={m(e.balance)} />
        <Stat label={t("club.revenue")} value={m(e.revenue)} />
        <Stat label={t("club.wageBill")} value={m(e.wageBill)} note={t("an.wageShare", { pct: e.revenue ? Math.round((e.wageBill * 52 * 100) / e.revenue) : 0 })} />
        <Stat label={t("an.debt")} value={m(e.debt)} tone={e.debt > 0 ? "bad" : "ok"} />
        {e.projection && <Stat label={t("an.projection")} value={m(e.projection.balance)} note={dateOfDay(e.projection.day, locale)} tone={e.projection.balance < 0 ? "bad" : "ok"} />}
      </div>
      <div className="dash">
        {e.wages ? <HBars title={t("an.topWages")} subtitle={t("an.perWeek")} rows={e.wages.map((w) => ({ label: w.name, value: w.wage }))} format={m} /> : null}
        {at(tier, "advanced")
          ? (months.length
            ? <MirrorBars title={t("an.monthlyMoney")} labels={months.map((_, i) => mLabel(i))} up={months.map((x) => Math.max(0, x.income))} down={months.map((x) => Math.max(0, -(x.wages + x.operations)))} upName={t("an.incomeLabel")} downName={t("an.spendLabel")} />
            : <p className="hint">{t("an.noMonths")}</p>)
          : null}
        {at(tier, "advanced") && months.length > 0 && (
          <LineChart title={t("an.netByMonth")} labels={months.map((_, i) => mLabel(i))} series={[{ name: t("an.net"), color: "1", values: months.map((x) => x.income + x.wages + x.operations + x.transfers + x.other) }]} format={(x) => money(x, locale)} refLine={{ value: 0, name: "0" }} />
        )}
        {!e.projection && null}
      </div>
    </>
  );
}

function SalesBoard({ v, t, locale }: { v: AnalyticsView; t: T; locale: string }) {
  const s = v.sales;
  if (!s) return <p className="hint">{t("an.noSales")}</p>;
  const tier = v.department.tier;
  const m = (x: number) => money(x, locale);
  return (
    <>
      <div className="tiles">
        <Stat label={t("an.salesMonth")} value={m(s.sales)} />
        <Stat label={t("an.profitMonth")} value={m(s.profit)} tone={s.profit < 0 ? "bad" : "ok"} />
        {s.stores !== undefined && <Stat label={t("an.stores")} value={String(s.stores)} />}
        {s.kit && <Stat label={t("an.kit")} value={t(`an.kit.${s.kit}`)} />}
      </div>
      <div className="dash">
        {s.byProduct ? (s.byProduct.length ? <HBars title={t("an.salesByProduct")} rows={s.byProduct.map((p) => ({ label: t(`product.${p.product}`), value: p.sales }))} format={m} /> : <p className="hint">{t("ui.none")}</p>) : null}
        {s.sponsors ? (s.sponsors.length ? <HBars title={t("an.sponsors")} subtitle={t("an.perSeason")} rows={s.sponsors.map((x) => ({ label: `${t(`sponsorSlot.${x.slot}`)} (${x.untilSeason})`, value: x.perSeason }))} format={m} /> : <p className="hint">{t("ui.none")}</p>) : null}
        {!s.kit && at(tier, "advanced") && null}
      </div>
    </>
  );
}

function AdminBoard({ v, t, locale }: { v: AnalyticsView; t: T; locale: string }) {
  const a = v.admin;
  const m = (x: number) => money(x, locale);
  return (
    <>
      <div className="tiles">
        <Stat label={t("an.expiringSeason")} value={String(a.expiringThisSeason)} {...(a.expiringThisSeason > 4 ? { tone: "bad" as const } : {})} />
      </div>
      <div className="dash">
        {a.expiring ? (
          <div className="chart-card">
            <strong>{t("an.expiring12")}</strong>
            {a.expiring.length ? (
              <table className="grid"><tbody>{a.expiring.map((x, i) => <tr key={i}><td className="left">{x.name}</td><td>{dateOfDay(x.expires, locale)}</td><td>{m(x.wage)}</td></tr>)}</tbody></table>
            ) : <p className="hint">{t("ui.none")}</p>}
          </div>
        ) : null}
        {a.commitments ? <HBars title={t("an.commitments")} subtitle={t("an.perYear")} rows={a.commitments.map((c) => ({ label: `${c.season}/${String(c.season + 1).slice(2)}`, value: c.amount }))} format={m} /> : null}
        {a.ages ? <HBars title={t("an.ageProfile")} rows={a.ages.map((x) => ({ label: t(`an.age.${x.band}`), value: x.count }))} /> : null}
      </div>
    </>
  );
}
