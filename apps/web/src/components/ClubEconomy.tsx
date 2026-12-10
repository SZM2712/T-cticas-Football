import { dateOfDay, money } from "../format";
import { useView } from "../hooks";
import { useT } from "../i18n";
import { useUi } from "../store";

/** Ficha del club: dinero, directiva, clima y afición. Todo en palabras salvo el dinero (que es público). */
export function ClubEconomy() {
  const { t, locale } = useT();
  const team = useUi((s) => s.team);
  const v = useView("clubEconomy", team ? { team } : null);
  if (!team) return <p>{t("match.noWatch")}</p>;
  if (!v) return null;
  const f = v.finances;
  const m = (x: number) => money(x, locale);
  return (
    <div className="club-economy">
      <h3>{v.club.name}</h3>
      <section>
        <h4>{t("club.money")} <span className={`chip ${f.stress === "ok" ? "ok" : "bad"}`}>{t(`club.stress.${f.stress}`)}</span></h4>
        {f.crisisCause && <p className="bad">{t("club.crisisCause", { cause: t(`crisisCause.${f.crisisCause}`) })}</p>}
        <table className="grid">
          <tbody>
            <tr><td className="left">{t("club.balance")}</td><td>{m(f.balance)}</td><td className="left">{t("club.revenue")}</td><td>{m(f.revenue)}</td></tr>
            <tr><td className="left">{t("club.transferBudget")}</td><td>{m(f.transferBudget)}</td><td className="left">{t("club.wageBill")}</td><td>{m(f.wageBill)}</td></tr>
            <tr><td className="left">{t("club.wageRoom")}</td><td>{m(f.wageRoom)}</td><td className="left">{t("club.debt")}</td><td>{m(f.debt)}</td></tr>
            <tr><td className="left">{t("club.installments")}</td><td>{m(f.pendingInstallments)}</td><td className="left">{t("club.arrears")}</td><td className={f.arrears ? "bad" : ""}>{m(f.arrears)}</td></tr>
            <tr><td className="left">{t("club.cashFlow")}</td><td className={f.lastMonth.cashFlow < 0 ? "bad" : "ok"}>{m(f.lastMonth.cashFlow)}</td><td className="left">{t("club.profit")}</td><td className={f.lastMonth.profit < 0 ? "bad" : "ok"}>{m(f.lastMonth.profit)}</td></tr>
          </tbody>
        </table>
      </section>
      {v.board && (
        <section>
          <h4>{t("club.board")} <span className={`chip ${v.board.stage === "ok" ? "ok" : "bad"}`}>{t(`boardStage.${v.board.stage}`)}</span></h4>
          <p>
            {t(`boardIdentity.${v.board.identity}`)} · {t("club.boardMood", { mood: t(`boardMood.${v.board.mood}`) })} · {t("club.objective", { objective: t(`objective.${v.board.objective}`) })}
          </p>
          {v.board.ultimatum && (
            <p className="bad">{t("club.ultimatum", { earned: v.board.ultimatum.earned, points: v.board.ultimatum.points, date: dateOfDay(v.board.ultimatum.deadline, locale) })}</p>
          )}
          {v.board.project && <p className="hint">{t("club.project", { investment: t(`investment.${v.board.project.investment}`), support: t(`support.${v.board.project.support}`) })}</p>}
        </section>
      )}
      <section>
        <h4>{t("club.climate")} <span className={`chip ${v.climate.level === "calm" ? "ok" : "bad"}`}>{t(`climate.${v.climate.level}`)}</span></h4>
        {v.climate.causes.length > 0 && <p>{t("club.climateCauses", { causes: v.climate.causes.map((c) => t(`front.${c}`)).join(", ") })}</p>}
        <p>
          {t("club.fans", { mood: t(`moodBand.${v.fans.overall}`) })}{" "}
          <span className="hint">({v.fans.segments.map((s) => `${t(`segment.${s.segment}`)}: ${t(`moodBand.${s.mood}`)}`).join(" · ")})</span>
        </p>
        <p>{t("club.reputation", { sporting: t(`standing.${v.reputation.sporting}`), institutional: t(`standing.${v.reputation.institutional}`) })}</p>
      </section>
      {f.ledger.length > 0 && (
        <section>
          <h4>{t("club.ledger")}</h4>
          <table className="grid">
            <tbody>
              {f.ledger.map((e, i) => (
                <tr key={i}><td className="hint">{dateOfDay(e.day, locale)}</td><td className="left">{t(`ledger.${e.kind}`)}</td><td className={e.amount < 0 ? "bad" : "ok"}>{m(e.amount)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
