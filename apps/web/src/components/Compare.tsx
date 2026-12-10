import type { CompareMetric, CompareTemplate, CompareView, TeamId } from "@tf/core";
import { useEffect, useState } from "react";
import { useView } from "../hooks";
import { useT } from "../i18n";
import { useUi } from "../store";
import { Radar, type Series } from "./charts";

type T = ReturnType<typeof useT>["t"];

const COLORS: Series["color"][] = ["1", "2", "3", "4"];
const PERCENT: ReadonlySet<CompareMetric> = new Set([
  "onTargetPct", "passAcc", "crossAcc", "aerialPct", "savePct", "cleanSheetPct", "hsrPct", "sprintPct", "sprintDrop", "sprintDistDrop",
]);

/** Formato de cada medida con su unidad. */
export function formatMetric(m: CompareMetric, x: number): string {
  if (PERCENT.has(m)) return `${x.toFixed(1)}%`;
  if (m === "distance90") return `${x.toFixed(2)} km`;
  if (m === "hsrDistance90" || m === "sprintDistance90") return `${Math.round(x)} m`;
  if (m === "topSpeed") return `${x.toFixed(1)} km/h`;
  return x.toFixed(2);
}

/** Añade un jugador al comparador (respeta el máximo del nivel y no repite). */
export function addToCompare(id: string, max = 4) {
  const { compare, set } = useUi.getState();
  if (compare.includes(id)) return;
  set({ compare: [...compare, id].slice(-max) });
}

/** Comparador de jugadores: buscador, radar por plantillas y tabla completa. */
export function Compare({ team }: { team: TeamId }) {
  const { t, locale, comp } = useT();
  const ids = useUi((s) => s.compare);
  const set = useUi((s) => s.set);
  const [query, setQuery] = useState("");
  const [season, setSeason] = useState<number | undefined>(undefined);
  const [scope, setScope] = useState<"all" | "line">("all");
  const [template, setTemplate] = useState<CompareTemplate>("general");
  const v = useView("compare", { team, ids, ...(season !== undefined ? { season } : {}), scope });
  const results = useView("playerSearch", { team, query });
  // Si hay más elegidos de los que permite el nivel, se quedan los últimos añadidos.
  useEffect(() => {
    if (!v) return;
    const kept = ids.filter((id) => !(v.unknown as string[]).includes(id));
    const next = kept.slice(-v.max);
    if (next.length !== ids.length) set({ compare: next });
  }, [v, ids, set]);
  if (!v) return null;
  const full = ids.length >= v.max;
  const remove = (id: string) => set({ compare: ids.filter((x) => x !== id) });
  const tpl = v.templates.find((x) => x.id === template) ?? v.templates[0];
  return (
    <div className="compare">
      <div className="row compare-tools">
        <input type="search" placeholder={t("cmp.search")} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t("cmp.search")} />
        <span className="hint">{t("cmp.upTo", { n: v.max })}</span>
        {v.seasons.length > 1 && (
          <label>
            {t("cmp.season")}{" "}
            <select value={season ?? v.season} onChange={(e) => setSeason(Number(e.target.value))}>
              {v.seasons.map((s) => <option key={s} value={s}>{s}/{String(s + 1).slice(2)}</option>)}
            </select>
          </label>
        )}
        {v.canFilterLine && (
          <label>
            <input type="checkbox" checked={scope === "line"} onChange={(e) => setScope(e.target.checked ? "line" : "all")} /> {t("cmp.sameLine")}
          </label>
        )}
      </div>
      {query.trim().length >= 2 && results && (
        <ul className="search-results">
          {results.length === 0 && <li className="hint">{t("ui.none")}</li>}
          {results.map((r) => (
            <li key={r.id}>
              <span>{r.name} <span className="hint">· {t(`pos.${r.position}`)} · {r.age} · {r.club ?? ""} · {t(`cmp.info.${r.info}`)}</span></span>
              <button disabled={full || ids.includes(r.id)} onClick={() => { addToCompare(r.id, v.max); setQuery(""); }}>{t("cmp.add")}</button>
            </li>
          ))}
        </ul>
      )}
      {v.unknown.length > 0 && <p className="hint">{t("cmp.unknown")}</p>}
      {v.players.length === 0 ? <p className="hint">{t("cmp.empty")}</p> : (
        <>
          <div className="compare-cards">
            {v.players.map((p, i) => (
              <div key={p.id} className="compare-card">
                <i className={`swatch big s-${COLORS[i]}`} />
                <div>
                  <strong>{p.name}</strong> <span className="hint">({p.age}) · {t(`pos.${p.position}`)}</span>
                  <div className="hint">{p.club?.name ?? t("cmp.free")}{p.league ? ` · ${comp(p.league)}` : ""}</div>
                  <div className="hint">{t("cmp.minutes", { n: p.minutes.toLocaleString(locale) })} · {t("cmp.goalsAssists", { g: p.goals, a: p.assists })}</div>
                  <div className={`info-level ${p.info.level}`}>
                    {t(`cmp.info.${p.info.level}`)}
                    {p.info.scout && <span className="hint"> · {t("cmp.byScout", { name: p.info.scout, n: p.info.reports })}</span>}
                  </div>
                </div>
                <button className="link" onClick={() => remove(p.id)} aria-label={t("cmp.remove")}>✕</button>
              </div>
            ))}
          </div>
          {tpl && (
            <>
              <div className="subtabs">
                {v.templates.map((x) => <button key={x.id} className={x.id === tpl.id ? "active" : ""} onClick={() => setTemplate(x.id)}>{t(`cmp.tpl.${x.id}`)}</button>)}
              </div>
              <Radar
                title={t(`cmp.tpl.${tpl.id}`)}
                subtitle={t("cmp.per90")}
                axes={tpl.axes.map((a) => ({ label: t(`cmp.m.${a.metric}`), lo: a.lo, hi: a.hi, format: (x: number) => formatMetric(a.metric, x) }))}
                series={v.players.map((p, i) => ({ name: p.name, color: COLORS[i]!, values: tpl.axes.map((a) => p.values[a.metric] ?? null) }))}
                extra={(si, ai) => {
                  const pct = v.players[si]?.pct?.[tpl.axes[ai]!.metric];
                  return pct === undefined ? undefined : t("cmp.pct", { n: pct });
                }}
              />
            </>
          )}
          {v.players.some((p) => p.info.level !== "exact") && <p className="hint">{t("cmp.estimates")}</p>}
          <p className="hint">{t(v.scope === "line" ? "cmp.scaleLine" : "cmp.scale", { n: v.poolSize })}{tpl?.axes.some((a) => a.lowerIsBetter) ? ` ${t("cmp.inverted")}` : ""}</p>
          <CompareTable v={v} t={t} />
        </>
      )}
    </div>
  );
}

/** Tabla con todas las medidas que permite el nivel; resalta la mejor de cada fila. */
function CompareTable({ v, t }: { v: CompareView; t: T }) {
  const lower: ReadonlySet<CompareMetric> = new Set(v.templates.flatMap((x) => x.axes.filter((a) => a.lowerIsBetter).map((a) => a.metric)));
  return (
    <div className="chart-card wide compare-table">
      <table className="grid">
        <thead>
          <tr><th className="left">{t("cmp.metric")}</th>{v.players.map((p, i) => <th key={p.id}><i className={`swatch s-${COLORS[i]}`} />{p.name}</th>)}</tr>
        </thead>
        <tbody>
          {v.metrics.map((m) => {
            const vals = v.players.map((p) => p.values[m] ?? null);
            const nums = vals.filter((x): x is number => x !== null);
            const best = nums.length > 1 ? (lower.has(m) ? Math.min(...nums) : Math.max(...nums)) : null;
            return (
              <tr key={m}>
                <td className="left">{t(`cmp.m.${m}`)}</td>
                {vals.map((x, i) => (
                  <td key={i} className={x !== null && x === best ? "best" : ""}>
                    {x === null ? "—" : formatMetric(m, x)}
                    {v.players[i]?.pct?.[m] !== undefined && <span className="hint"> · {t("cmp.pct", { n: v.players[i]!.pct![m]! })}</span>}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
