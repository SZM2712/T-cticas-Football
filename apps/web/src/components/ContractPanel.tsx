import { BONUS_KINDS, type Bonus, type BonusKind, type ContractOffer, type ContractView } from "@tf/core";
import { useEffect, useState } from "react";
import { call } from "../client";
import { dateOfDay, displayCurrency, moneyFull } from "../format";
import { act, useView } from "../hooks";
import { useT } from "../i18n";

const ROLES: ContractOffer["role"][] = ["keyPlayer", "firstTeam", "rotation", "backup", "prospect"];
const THRESHOLD: Partial<Record<BonusKind, number>> = { goals: 10, apps: 25 };
/** Importe sugerido de cada bonus al marcarlo (múltiplo del salario semanal): solo un punto de partida. */
const SUGGEST: Record<BonusKind, number> = { goals: 4, apps: 4, title: 8, cup: 4, perGoal: 0.5, perAssist: 0.25, perApp: 0.1, perCap: 0.2 };
const round50 = (x: number) => Math.max(50, Math.round(x / 50) * 50);

/**
 * El contrato escrito de la renovación: el técnico rellena el borrador (salario, años, papel, prima,
 * bonus deportivos y cláusula), ve la postura del jugador en palabras y lo envía a su representante,
 * que firma, devuelve notas con una contrapropuesta o se levanta de la mesa.
 */
export function ContractPanel({ id }: { id: string }) {
  const { t, locale } = useT();
  const v = useView("contract", { player: id }) as ContractView | null;
  const [open, setOpen] = useState(false);
  const [offer, setOffer] = useState<ContractOffer | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // El borrador parte de la contrapropuesta o del contrato actual cada vez que cambia la negociación.
  const draftKey = v ? JSON.stringify([v.draft, v.talk?.rounds ?? 0, v.current.signed]) : "";
  useEffect(() => {
    if (v) setOffer(v.draft);
  }, [draftKey]);
  useEffect(() => setMsg(null), [id]);
  const stance = useView("contractStance", open && offer ? { player: id, offer } : null);
  if (!v || !offer) return null;

  const cur = displayCurrency();
  const toShown = (eur: number) => Math.round(eur * cur.perEur);
  const fromShown = (s: string) => Math.round(Number(s.replace(/\D/g, "") || 0) / cur.perEur);
  const set = (patch: Partial<ContractOffer>) => setOffer({ ...offer, ...patch });
  const bonusOf = (k: BonusKind) => offer.bonuses.find((b) => b.kind === k);
  const toggleBonus = (k: BonusKind) => {
    const has = bonusOf(k);
    const bonuses: Bonus[] = has ? offer.bonuses.filter((b) => b.kind !== k)
      : [...offer.bonuses, { kind: k, threshold: THRESHOLD[k] ?? 0, amount: round50(offer.wage * SUGGEST[k]) }];
    set({ bonuses });
  };
  const editBonus = (k: BonusKind, patch: Partial<Bonus>) => set({ bonuses: offer.bonuses.map((b) => (b.kind === k ? { ...b, ...patch } : b)) });
  const step = Math.max(50, round50(v.current.wage * 0.05));
  const broken = v.talk?.status === "broken";
  const last = v.talk?.last;
  const counter = v.talk?.status === "open" ? last?.counter : undefined;

  const send = (cmd: Parameters<typeof call<"command">>[1]["cmd"]) =>
    act(async () => {
      const r = await call("command", { cmd });
      if (!r.ok) setMsg({ ok: false, text: t(r.error) });
      else if (r.renewal?.signed) setMsg({ ok: true, text: t("contract.signed", { player: v.player.name }) });
      else if (r.renewal?.broken) setMsg({ ok: false, text: t("contract.brokenNow") });
      else setMsg({ ok: false, text: t("contract.returned") });
    });
  const propose = () => {
    const cmd = {
      type: "renewContract" as const, player: id as never, wage: offer.wage, years: offer.years, role: offer.role,
      signingBonus: offer.signingBonus, bonuses: offer.bonuses, releaseClause: offer.releaseClause ?? null,
    };
    return send(cmd);
  };

  return (
    <section className="contract-wrap">
      <h4>{t("contract.title")}</h4>
      <p className="hint">
        {t("contract.current", { wage: moneyFull(v.current.wage, locale), date: dateOfDay(v.current.expires, locale), role: t(`sstatus.${v.current.role}`) })}
      </p>
      {!open && <button onClick={() => setOpen(true)}>{t("contract.open")}</button>}
      {open && (
        <div className="contract-doc">
          <div className="contract-head">
            <b>{t("contract.docTitle")}</b>
            <span>{t("contract.docSub")}</span>
          </div>
          <div className="contract-block">
            <div className="contract-label">{t("contract.data")}</div>
            <dl>
              <dt>{t("contract.club")}</dt><dd>{v.club.name}</dd>
              <dt>{t("contract.player")}</dt><dd>{v.player.name}</dd>
              <dt>{t("contract.position")}</dt><dd>{t(`pos.${v.player.position}`)}</dd>
              <dt>{t("contract.agent")}</dt><dd>{v.agent.name}</dd>
              <dt>{t("contract.duration")}</dt>
              <dd>
                <select value={offer.years} onChange={(e) => set({ years: Number(e.target.value) })} aria-label={t("social.years")}>
                  {[1, 2, 3, 4, 5].map((y) => <option key={y} value={y}>{t("contract.years", { n: y })}</option>)}
                </select>{" "}
                <span className="hint">{t("contract.until", { date: dateOfDay(v.today + offer.years * 365, locale) })}</span>
              </dd>
              <dt>{t("contract.role")}</dt>
              <dd>
                <select value={offer.role} onChange={(e) => set({ role: e.target.value as ContractOffer["role"] })} aria-label={t("contract.role")}>
                  {ROLES.map((r) => <option key={r} value={r}>{t(`sstatus.${r}`)}</option>)}
                </select>
              </dd>
            </dl>
          </div>
          <div className="contract-block">
            <div className="contract-label">{t("contract.salary")}</div>
            <div className="row">
              <button onClick={() => set({ wage: Math.max(step, offer.wage - step) })} aria-label={t("contract.less")}>−</button>
              <label>
                {t("contract.weekly", { cur: cur.code })}{" "}
                <input value={toShown(offer.wage)} onChange={(e) => set({ wage: Math.max(1, fromShown(e.target.value)) })} size={9} inputMode="numeric" />
              </label>
              <button onClick={() => set({ wage: offer.wage + step })} aria-label={t("contract.more")}>+</button>
              <span className="hint">{t("contract.yearCost", { cost: moneyFull(offer.wage * 52 + offer.signingBonus / offer.years, locale) })}</span>
            </div>
            <div className="row">
              <label>
                {t("contract.signingBonus", { cur: cur.code })}{" "}
                <input value={toShown(offer.signingBonus)} onChange={(e) => set({ signingBonus: fromShown(e.target.value) })} size={10} inputMode="numeric" />
              </label>
            </div>
            <div className="row">
              <label>
                <input type="checkbox" checked={offer.releaseClause !== undefined}
                  onChange={(e) => {
                    const next = { ...offer };
                    if (e.target.checked) next.releaseClause = v.current.releaseClause ?? round50(offer.wage * 52 * 15);
                    else delete next.releaseClause;
                    setOffer(next);
                  }} />{" "}
                {t("contract.clause", { cur: cur.code })}
              </label>
              {offer.releaseClause !== undefined && (
                <input value={toShown(offer.releaseClause)} onChange={(e) => set({ releaseClause: Math.max(1, fromShown(e.target.value)) })} size={12} inputMode="numeric" aria-label={t("contract.clause", { cur: cur.code })} />
              )}
            </div>
          </div>
          <div className="contract-block">
            <div className="contract-label">{t("contract.bonuses")}</div>
            <ul className="contract-bonuses">
              {BONUS_KINDS.map((k) => {
                const b = bonusOf(k);
                return (
                  <li key={k}>
                    <label>
                      <input type="checkbox" checked={!!b} onChange={() => toggleBonus(k)} /> {t(`bonus.${k}`, { n: b?.threshold ?? THRESHOLD[k] ?? 0 })}
                    </label>
                    {b && THRESHOLD[k] !== undefined && (
                      <input value={b.threshold} onChange={(e) => editBonus(k, { threshold: Math.max(1, Number(e.target.value.replace(/\D/g, "") || 1)) })} size={3} inputMode="numeric" aria-label={t("contract.threshold")} />
                    )}
                    {b && (
                      <input value={toShown(b.amount)} onChange={(e) => editBonus(k, { amount: Math.max(1, fromShown(e.target.value)) })} size={9} inputMode="numeric" aria-label={t("contract.amount", { cur: cur.code })} />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          {last && last.notes.length > 0 && (
            <div className="contract-notes">
              {last.notes.map((n, i) => (
                <p key={i}>
                  {t(n.key, {
                    ...n.params,
                    wage: n.params?.wage !== undefined ? moneyFull(Number(n.params.wage), locale) : "",
                    amount: n.params?.amount !== undefined ? moneyFull(Number(n.params.amount), locale) : "",
                    role: n.params?.role !== undefined ? t(`sstatus.${String(n.params.role)}`) : "",
                  })}
                </p>
              ))}
              <p className="contract-sig">{v.agent.name}</p>
            </div>
          )}
          <div className="contract-foot">
            {stance && <span className={`stance stance-${stance}`}>{t("contract.stanceOf", { player: v.player.name, stance: t(`contract.stance.${stance}`) })}</span>}
            {broken && v.talk?.until !== undefined && <p className="bad">{t("contract.broken", { date: dateOfDay(v.talk.until, locale) })}</p>}
            <div className="row">
              <button className="primary" disabled={broken} onClick={() => void propose()}>{t(last ? "contract.sendAgain" : "contract.send")}</button>
              {counter && <button onClick={() => void send({ type: "acceptRenewalCounter", player: id as never })}>{t("contract.acceptCounter")}</button>}
              <button onClick={() => setOpen(false)}>{t("contract.close")}</button>
            </div>
          </div>
        </div>
      )}
      {msg && <p className={msg.ok ? "ok" : "bad"}>{msg.text}</p>}
    </section>
  );
}
