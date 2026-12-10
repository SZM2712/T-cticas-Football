import type { AwardBlock, AwardRow } from "@tf/core";
import { useState } from "react";
import { dateOfDay } from "../format";
import { useView } from "../hooks";
import { useT } from "../i18n";

type T = ReturnType<typeof useT>["t"];

/** Premios anuales: gala de cada temporada (o nominados antes de la gala). */
export function Awards() {
  const { t, locale } = useT();
  const v = useView("awards", {});
  const [idx, setIdx] = useState(0);
  if (!v) return null;
  if (!v.length) return <p className="hint">{t("award.none")}</p>;
  const s = v[Math.min(idx, v.length - 1)]!;
  return (
    <div className="awards">
      <div className="row">
        <label>
          {t("cmp.season")}{" "}
          <select value={idx} onChange={(e) => setIdx(Number(e.target.value))}>
            {v.map((x, i) => <option key={x.season} value={i}>{x.season}/{String(x.season + 1).slice(2)}</option>)}
          </select>
        </label>
        <span className="hint">{t(s.presented ? "award.galaHeld" : "award.galaOn", { date: dateOfDay(s.gala, locale) })}</span>
      </div>
      <div className="dash">
        {s.awards.map((a) => <AwardCard key={a.kind} a={a} presented={s.presented} t={t} />)}
      </div>
    </div>
  );
}

function AwardCard({ a, presented, t }: { a: AwardBlock; presented: boolean; t: T }) {
  const { comp } = useT();
  const winners = a.rows.filter((r) => r.winner);
  return (
    <div className="chart-card award-card">
      <strong>{t(`award.${a.kind}`)}</strong>
      <div className="hint">{t(`award.${a.kind}.how`)}</div>
      {presented && winners.length > 0 && (
        <div className="award-winner">
          🏆 {winners.map((w) => w.name).join(" · ")}
          <span className="hint"> {winners[0]!.club ? `· ${winners[0]!.club}` : ""}</span>
        </div>
      )}
      {!presented && <div className="hint">{t("award.nominees", { n: a.rows.length })}</div>}
      <table className="grid award-table">
        <tbody>
          {a.rows.map((r, i) => (
            <tr key={`${r.id}-${i}`} className={r.winner ? "followed" : ""}>
              {presented && <td className="rank">{i + 1}</td>}
              <td className="left">
                {r.name}
                {r.club && <span className="hint club-inline"> · {r.club}</span>}
                <div className="hint">{detail(r, a.kind, t, comp)}</div>
              </td>
              <td className="left hint club">{r.club ?? ""}</td>
              {presented && <td className="pts">{points(r, a.kind, t)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function detail(r: AwardRow, kind: AwardBlock["kind"], t: T, comp: (k: string) => string): string {
  const l = r.line;
  if (r.goal) return t("award.goalLine", { minute: r.goal.minute, kind: t(`goalKind.${r.goal.kind}`), against: r.goal.against, comp: comp(r.goal.competition) });
  if (kind === "bestCoach") return t("award.coachLine", { pos: l.position ?? "–", expected: l.expected ?? "–" });
  if (kind === "topScorer") return t("award.shoeLine", { goals: l.goals ?? 0 });
  if (kind === "bestKeeper") return t("award.keeperLine", { apps: l.apps ?? 0, cs: l.cleanSheets ?? 0, rating: (l.rating ?? 0).toFixed(2) });
  return t("award.playerLine", { apps: l.apps ?? 0, goals: l.goals ?? 0, assists: l.assists ?? 0, rating: (l.rating ?? 0).toFixed(2) });
}

function points(r: AwardRow, kind: AwardBlock["kind"], t: T): string {
  if (r.points === undefined) return "";
  if (kind === "bestGoal") return `${r.points}%`;
  return t("award.points", { n: r.points });
}
