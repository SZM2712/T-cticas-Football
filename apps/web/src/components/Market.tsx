import { POSITIONS, type MarketFilter, type MarketPlayerRow, type NegotiationRow, type Position, type TransferTerms } from "@tf/core";
import { Fragment, useState } from "react";
import { call } from "../client";
import { dateOfDay, money } from "../format";
import { act, useView } from "../hooks";
import { useT } from "../i18n";
import { useUi } from "../store";
import { addToCompare } from "./Compare";

type Cmd = Parameters<typeof call<"command">>[1]["cmd"];
const ROLES = ["keyPlayer", "firstTeam", "rotation", "backup", "prospect"] as const;

function useRun() {
  const { t } = useT();
  const [error, setError] = useState<string | null>(null);
  /** Devuelve si el núcleo aceptó el comando (si no, enseña el motivo). */
  const run = async (cmd: Cmd): Promise<boolean> => {
    const r = await act(() => call("command", { cmd }));
    setError(!r || r.ok ? null : t(r.error));
    return !!r?.ok;
  };
  return { error, run };
}

/** Formulario de oferta a un club (o fichaje libre). */
function OfferForm({ p, negotiation, start, onDone }: { p: MarketPlayerRow | { id: string; name: string }; negotiation?: string; start?: TransferTerms; onDone(): void }) {
  const { t } = useT();
  const { error, run } = useRun();
  const asking = "asking" in p ? p.asking : 0;
  const [fee, setFee] = useState(start?.fee ?? asking);
  const [installments, setInstallments] = useState(start?.installments ?? 1);
  const [sellOn, setSellOn] = useState(Math.round((start?.sellOnPct ?? 0) * 100));
  const [loan, setLoan] = useState(!!start?.loan);
  const [wageShare, setWageShare] = useState(Math.round((start?.loan?.wageShare ?? 1) * 100));
  const send = () => {
    const terms: TransferTerms = { fee: loan ? 0 : fee, installments: loan ? 1 : installments, sellOnPct: loan ? 0 : sellOn / 100 };
    if (loan) terms.loan = { wageShare: wageShare / 100 };
    void run({ type: "makeOffer", player: p.id as never, terms, ...(negotiation ? { negotiation } : {}) }).then((ok) => ok && onDone());
  };
  return (
    <div className="row offer-form">
      <label><input type="checkbox" checked={loan} onChange={(e) => setLoan(e.target.checked)} /> {t("market.loan")}</label>
      {loan ? (
        <label>{t("market.wageShare")} <input type="number" min={0} max={100} step={10} value={wageShare} onChange={(e) => setWageShare(+e.target.value)} /> %</label>
      ) : (
        <>
          <label>{t("market.fee")} <input type="number" min={0} step={100000} value={fee} onChange={(e) => setFee(+e.target.value)} /></label>
          <label>{t("market.installments")} <select value={installments} onChange={(e) => setInstallments(+e.target.value)}>{[1, 2, 3, 4].map((n) => <option key={n}>{n}</option>)}</select></label>
          <label>{t("market.sellOn")} <input type="number" min={0} max={50} step={5} value={sellOn} onChange={(e) => setSellOn(+e.target.value)} /> %</label>
        </>
      )}
      <button className="primary" onClick={send}>{t("market.send")}</button>
      <button onClick={onDone}>{t("settings.restartNo")}</button>
      {error && <span className="error">{error}</span>}
    </div>
  );
}

/** Condiciones personales para el jugador (tras el acuerdo con su club). */
function ContractForm({ n }: { n: NegotiationRow }) {
  const { t } = useT();
  const { error, run } = useRun();
  const base = n.personalCounter ?? n.personal;
  const [wage, setWage] = useState(base?.wage ?? n.wageDemand);
  const [years, setYears] = useState(base?.years ?? 3);
  const [role, setRole] = useState<(typeof ROLES)[number]>(base?.role ?? "rotation");
  return (
    <div className="row">
      <label>{t("market.wage")} <input type="number" min={0} step={500} value={wage} onChange={(e) => setWage(+e.target.value)} /></label>
      <label>{t("market.years")} <select value={years} onChange={(e) => setYears(+e.target.value)}>{[1, 2, 3, 4, 5].map((y) => <option key={y}>{y}</option>)}</select></label>
      <label>{t("market.role")} <select value={role} onChange={(e) => setRole(e.target.value as never)}>{ROLES.map((r) => <option key={r} value={r}>{t(`promisedRole.${r}`)}</option>)}</select></label>
      <button className="primary" onClick={() => run({ type: "offerContract", negotiation: n.id, personal: { wage, years, role, clauses: {} } })}>{t("market.offerContract")}</button>
      {error && <span className="error">{error}</span>}
    </div>
  );
}

function termsText(t: ReturnType<typeof useT>["t"], locale: string, x: TransferTerms): string {
  if (x.loan) return t("market.loanTerms", { share: Math.round(x.loan.wageShare * 100) });
  return t("market.terms", { fee: money(x.fee, locale), n: x.installments, sellOn: Math.round(x.sellOnPct * 100) });
}

function Negotiation({ n }: { n: NegotiationRow }) {
  const { t, locale } = useT();
  const { error, run } = useRun();
  const [counter, setCounter] = useState(false);
  const [fee, setFee] = useState(n.terms.fee);
  const open = !["completed", "collapsed", "withdrawn", "rejected"].includes(n.status);
  return (
    <li className="negotiation">
      <strong>{n.player.name}</strong> · {t(`market.side.${n.side}`, { club: n.other?.name ?? t("market.freeAgent") })}{" "}
      <span className={`chip ${n.status === "completed" ? "ok" : open ? "" : "bad"}`}>{t(`negStatus.${n.status}`)}</span>
      <div className="hint">
        {termsText(t, locale, n.terms)}
        {n.counter && <> · {t("market.theyAsk", { terms: termsText(t, locale, n.counter) })}</>}
        {n.personalCounter && <> · {t("market.playerAsks", { wage: money(n.personalCounter.wage, locale), years: n.personalCounter.years, role: t(`promisedRole.${n.personalCounter.role}`) })}</>}
        {n.reason && <> · {t(n.reason)}</>}
        {open && <> · {t("discipline.deadline", { date: dateOfDay(n.deadline, locale) })}</>}
      </div>
      {open && n.side === "buying" && (
        <div className="row">
          {n.status === "countered" && n.counter && <button className="primary" onClick={() => run({ type: "makeOffer", player: n.player.id, terms: n.counter!, negotiation: n.id })}>{t("market.acceptCounter")}</button>}
          {n.status === "countered" && <button onClick={() => setCounter(true)}>{t("market.improve")}</button>}
          <button onClick={() => run({ type: "withdrawOffer", negotiation: n.id })}>{t("market.withdraw")}</button>
        </div>
      )}
      {open && n.side === "buying" && (n.status === "agreedClub" || n.status === "personalCountered") && <ContractForm n={n} />}
      {counter && <OfferForm p={n.player} negotiation={n.id} start={n.counter ?? n.terms} onDone={() => setCounter(false)} />}
      {open && n.side === "selling" && n.status === "offered" && (
        <div className="row">
          <button className="primary" onClick={() => run({ type: "respondOffer", negotiation: n.id, action: "accept" })}>{t("market.accept")}</button>
          <button onClick={() => run({ type: "respondOffer", negotiation: n.id, action: "reject" })}>{t("market.reject")}</button>
          <label>{t("market.fee")} <input type="number" min={0} step={100000} value={fee} onChange={(e) => setFee(+e.target.value)} /></label>
          <button onClick={() => run({ type: "respondOffer", negotiation: n.id, action: "counter", counter: { ...n.terms, fee } })}>{t("market.counter")}</button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </li>
  );
}

function PlayerTable({ rows }: { rows: MarketPlayerRow[] }) {
  const { t, locale } = useT();
  const { error, run } = useRun();
  const [offer, setOffer] = useState<string | null>(null);
  if (!rows.length) return <p className="hint">{t("ui.none")}</p>;
  return (
    <>
      {error && <p className="error">{error}</p>}
      <table className="grid">
        <thead>
          <tr>
            <th className="left">{t("squad.player")}</th><th>{t("squad.position")}</th><th>{t("squad.age")}</th><th>{t("squad.level")}</th>
            <th className="left">{t("market.club")}</th><th>{t("squad.value")}</th><th>{t("market.asking")}</th><th>{t("market.wageDemand")}</th><th>{t("market.expires")}</th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <Fragment key={p.id}>
              <tr>
                <td className="left">
                  <a href="#" onClick={(e) => { e.preventDefault(); useUi.getState().set({ player: p.id }); }}>{p.name}</a>
                  {p.listed && <span className="chip">{t("market.listed")}</span>}
                  {p.transferRequest && <span className="chip bad">{t("market.wantsOut")}</span>}
                </td>
                <td>{t(`pos.${p.position}`)}</td><td>{p.age}</td><td>{p.level.toFixed(1)}</td>
                <td className="left">{p.club?.name ?? <span className="hint">{t("market.freeAgent")}</span>}</td>
                <td>{money(p.value, locale)}</td><td>{p.club ? money(p.asking, locale) : "—"}</td><td>{money(p.wageDemand, locale)}</td>
                <td>{p.contractExpires !== null ? dateOfDay(p.contractExpires, locale) : "—"}</td>
                <td>
                  <button title={t(p.shortlisted ? "market.unfollow" : "market.follow")} onClick={() => run({ type: "shortlist", player: p.id, add: !p.shortlisted })}>{p.shortlisted ? "★" : "☆"}</button>
                  <button onClick={() => setOffer(offer === p.id ? null : p.id)}>{t("market.makeOffer")}</button>
                  <button title={t(p.scouted ? "cmp.compareThis" : "cmp.notScouted")} disabled={!p.scouted} onClick={() => { addToCompare(p.id); useUi.getState().set({ tab: "analytics", board: "compare" }); }}>⇄</button>
                </td>
              </tr>
              {offer === p.id && <tr><td colSpan={10} className="left"><OfferForm p={p} onDone={() => setOffer(null)} /></td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** Mercado: búsqueda, lista corta, negociaciones y lo que se mueve en el mundo. */
export function Market() {
  const { t, locale } = useT();
  const { run } = useRun();
  const [filter, setFilter] = useState<MarketFilter>({ listedOnly: false });
  const v = useView("market", { filter });
  if (!v) return null;
  if (!v.club) return <p className="hint">{t("market.noClub")}</p>;
  const set = (patch: { [K in keyof MarketFilter]?: MarketFilter[K] | undefined }) => {
    const next = { ...filter, ...patch } as MarketFilter;
    for (const k of Object.keys(next) as (keyof MarketFilter)[]) { const x: unknown = next[k]; if (x === undefined || x === "" || Number.isNaN(x)) delete next[k]; }
    setFilter(next);
  };
  const num = (s: string) => (s === "" ? undefined : Number(s));
  return (
    <div className="market">
      <p>
        <span className={`chip ${v.window.open ? "ok" : "bad"}`}>{t(v.window.open ? "market.windowOpen" : "market.windowClosed")}</span>
        {v.window.ends !== null && t("market.windowEnds", { date: dateOfDay(v.window.ends, locale) })}{" "}
        · {t("club.transferBudget")}: <strong>{money(v.transferBudget, locale)}</strong> · {t("club.wageRoom")}: <strong>{money(v.wageRoom, locale)}</strong>
      </p>
      <p className="row">
        {t("market.delegate")}:
        {(["offers", "renewals"] as const).map((k) => (
          <label key={k}><input type="checkbox" checked={v.delegation[k]} onChange={(e) => run({ type: "setDelegation", [k]: e.target.checked })} /> {t(`delegation.${k}`)}</label>
        ))}
      </p>
      <h4>{t("market.negotiations")}</h4>
      {v.negotiations.length ? <ul className="negotiations">{v.negotiations.map((n) => <Negotiation key={n.id} n={n} />)}</ul> : <p className="hint">{t("ui.none")}</p>}
      <h4>{t("market.shortlist")}</h4>
      <PlayerTable rows={v.shortlist} />
      <h4>{t("market.search")}</h4>
      <div className="row filters">
        <input placeholder={t("market.name")} value={filter.name ?? ""} onChange={(e) => set({ name: e.target.value })} />
        <select value={filter.position ?? ""} onChange={(e) => set({ position: (e.target.value || undefined) as Position | undefined })}>
          <option value="">{t("market.anyPosition")}</option>
          {POSITIONS.map((p) => <option key={p} value={p}>{t(`pos.${p}`)}</option>)}
        </select>
        <label>{t("market.maxAge")} <input type="number" min={15} max={45} value={filter.maxAge ?? ""} onChange={(e) => set({ maxAge: num(e.target.value) })} /></label>
        <label>{t("market.minLevel")} <input type="number" min={1} max={20} step={0.5} value={filter.minLevel ?? ""} onChange={(e) => set({ minLevel: num(e.target.value) })} /></label>
        <label>{t("market.maxPrice")} <input type="number" min={0} step={1000000} value={filter.maxPrice ?? ""} onChange={(e) => set({ maxPrice: num(e.target.value) })} /></label>
        <label><input type="checkbox" checked={!!filter.freeOnly} onChange={(e) => set({ freeOnly: e.target.checked || undefined })} /> {t("market.freeOnly")}</label>
        <label><input type="checkbox" checked={!!filter.listedOnly} onChange={(e) => set({ listedOnly: e.target.checked || undefined })} /> {t("market.listedOnly")}</label>
      </div>
      <PlayerTable rows={v.results} />
      {v.recent.length > 0 && (
        <>
          <h4>{t("market.recent")}</h4>
          <ul className="factors">
            {v.recent.map((r, i) => (
              <li key={i}><span className="hint">{dateOfDay(r.day, locale)}</span> {t(r.loan ? "market.recentLoan" : "market.recentTransfer", { player: r.player, from: r.from ?? t("market.freeAgent"), to: r.to, fee: money(r.fee, locale) })}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
