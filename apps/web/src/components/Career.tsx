import { useState } from "react";
import { call } from "../client";
import { dateOfDay, money } from "../format";
import { act, useView } from "../hooks";
import { useT } from "../i18n";
import { useUi, type Tab } from "../store";

type Cmd = Parameters<typeof call<"command">>[1]["cmd"];

/** Dónde se resuelve cada decisión. */
/** Pestaña donde se atiende cada decisión (también la usa el aviso de avance detenido). */
export const DECISION_TAB: Partial<Record<string, Tab>> = {
  jobOffer: "career", offerReceived: "market", clubCountered: "market", playerCountered: "market", pressConference: "press",
  caseAllegations: "discipline", caseAppeal: "discipline", commitmentAtRisk: "dressing", transferRequest: "squad",
  contractExpiring: "squad", boardUltimatum: "club", boardWarning: "club", clubCrisis: "club",
};

/** Carrera del técnico: centro de decisiones, contrato, directiva, ofertas, vacantes y trayectoria. */
export function Career() {
  const { t, locale } = useT();
  const v = useView("career", {});
  const decisions = useView("decisions", {});
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const run = (cmd: Cmd) => act(async () => {
    const r = await call("command", { cmd });
    setError(r.ok ? null : t(r.error));
  });
  if (!v) return <p className="hint">{t("ui.none")}</p>;
  const date = (d: number) => dateOfDay(d, locale);
  return (
    <div className="career">
      <h3>{v.manager.name} <span className="chip">{t(`standing.${v.standing}`)}</span></h3>
      {error && <p className="error">{error}</p>}

      <h4>{t("career.decisions")}</h4>
      {decisions && decisions.length ? (
        <ul className="decisions">
          {decisions.map((d, i) => (
            <li key={i} className={`prio-${d.priority}`} onClick={() => DECISION_TAB[d.kind] && useUi.getState().set({ tab: DECISION_TAB[d.kind]! })}>
              <span className={`chip ${d.priority === 1 ? "bad" : ""}`}>{t(`priority.${d.priority}`)}</span>
              {t(`decision.${d.kind}`, { player: d.player?.name ?? "", club: d.club?.name ?? "" })}
              {d.deadline !== undefined && <span className="hint"> · {t("discipline.deadline", { date: date(d.deadline) })}</span>}
              <div className="hint">{d.delegated ? t("decision.delegated") : t("decision.ifNothing", { what: t(d.fallback) })}</div>
            </li>
          ))}
        </ul>
      ) : <p className="hint">{t("career.noDecisions")}</p>}

      {v.manager.club ? (
        <section>
          <h4>{v.manager.clubName}</h4>
          {v.contract && <p>{t("career.contract", { wage: money(v.contract.wage, locale), date: date(v.contract.expires) })}</p>}
          {v.board && <p>{t(`boardIdentity.${v.board.identity}`)} · {t("club.boardMood", { mood: t(`boardMood.${v.board.mood}`) })} · {t("club.objective", { objective: t(`objective.${v.board.objective}`) })}</p>}
          {!confirm ? <button onClick={() => setConfirm(true)}>{t("career.resign")}</button> : (
            <p className="row">
              {t("career.resignConfirm")}
              <button className="primary" onClick={() => { setConfirm(false); void run({ type: "resign" }); }}>{t("career.resignYes")}</button>
              <button onClick={() => setConfirm(false)}>{t("settings.restartNo")}</button>
            </p>
          )}
        </section>
      ) : <p className="bad">{t("career.unemployed")}</p>}

      {v.offers.length > 0 && (
        <section>
          <h4>{t("career.offers")}</h4>
          <ul>
            {v.offers.map((o) => (
              <li key={o.id}>
                <strong>{o.clubName}</strong> · {t("career.offerTerms", { wage: money(o.wage, locale), years: o.years })}
                {o.poach && <span className="chip">{t("career.poach")}</span>}
                <span className="hint"> · {t("discipline.deadline", { date: date(o.deadline) })}</span>{" "}
                <button className="primary" onClick={() => run({ type: "answerJob", offer: o.id, accept: true })}>{t("market.accept")}</button>
                <button onClick={() => run({ type: "answerJob", offer: o.id, accept: false })}>{t("market.reject")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h4>{t("career.vacancies")}</h4>
        {v.vacancies.length ? (
          <ul>
            {v.vacancies.map((x) => (
              <li key={x.id}>
                <strong>{x.clubName}</strong> <span className="chip">{t(`vacancyLevel.${x.level}`)}</span>
                <span className="hint"> · {t("career.decides", { date: date(x.decides) })}</span>{" "}
                {x.applied ? <span className="ok">{t("career.applied")}</span> : <button onClick={() => run({ type: "applyJob", vacancy: x.id })}>{t("career.apply")}</button>}
              </li>
            ))}
          </ul>
        ) : <p className="hint">{t("ui.none")}</p>}
        {v.manager.club && v.vacancies.length > 0 && <p className="hint">{t("career.applyWarning")}</p>}
      </section>

      {v.stints.length > 0 && (
        <section>
          <h4>{t("career.history")}</h4>
          <table className="grid">
            <tbody>
              {v.stints.map((s, i) => (
                <tr key={i}>
                  <td className="left">{s.clubName}</td>
                  <td>{date(s.from)}</td><td>{s.to !== undefined ? date(s.to) : "—"}</td>
                  <td className="left">{s.reason ? t(`leaveReason.${s.reason}`) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {v.mail.length > 0 && (
        <section>
          <h4>{t("career.mail")}</h4>
          <ul className="inbox-list">
            {v.mail.map((m) => (
              <li key={m.id} className={m.read ? "read" : ""}><span className="hint">{date(m.day)}</span> {t(`inbox.${m.kind}`, { player: "", other: m.clubName, about: "", channel: "" })}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
