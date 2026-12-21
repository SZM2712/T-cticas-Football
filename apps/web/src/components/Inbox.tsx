import { call } from "../client";
import { act, useView } from "../hooks";
import { useT } from "../i18n";
import { useUi } from "../store";

const MARKET_KINDS = new Set(["offerReceived", "offerAnswered", "personalAnswered", "transferDone"]);

/** Buzón del mánager: señales del vestuario, quejas, promesas en riesgo, cumplidas o rotas. */
export function Inbox() {
  const { t, locale } = useT();
  const team = useUi((s) => s.team);
  const items = useView("inbox", team ? { team } : null);
  if (!team) return <p>{t("match.noWatch")}</p>;
  if (!items) return null;
  if (!items.length) return <p className="hint">{t("inbox.empty")}</p>;
  const unread = items.filter((i) => !i.read).map((i) => i.id);
  // Cada aviso lleva a donde se resuelve: la ficha del jugador, la prensa o el expediente.
  const open = (i: (typeof items)[number]) => {
    if (i.kind === "pressConference") useUi.getState().set({ tab: "press" });
    else if (i.kind === "caseOpened" || i.kind === "caseResolved" || i.kind === "refereeStatement") useUi.getState().set({ tab: "discipline" });
    // Ofertas y respuestas del mercado: se contestan en Mercado, no en la ficha del jugador.
    else if (MARKET_KINDS.has(i.kind)) useUi.getState().set({ tab: "market" });
    else if (i.player) useUi.getState().set({ player: i.player.id });
  };
  const markRead = () => act(() => call("command", { cmd: { type: "markInboxRead", ids: unread } }));
  return (
    <div className="inbox">
      {unread.length > 0 && <button onClick={markRead}>{t("inbox.markRead")}</button>}
      <ul className="inbox-list">
        {items.map((i) => (
          <li key={i.id} className={i.read ? "read" : ""} onClick={() => open(i)}>
            <span className="hint">{new Date(Date.UTC(2000, 0, 1) + i.day * 86400000).toLocaleDateString(locale, { timeZone: "UTC" })}</span>{" "}
            {t(`inbox.${i.kind}`, {
              player: i.player?.name ?? "",
              other: i.other?.name ?? "",
              about: i.dynamic ? t(`dynamic.${i.dynamic}`) : "",
              channel: i.channel ? t(`channel.${i.channel}`) : "",
              award: i.ref && i.kind.startsWith("award") ? t(`award.${i.ref}`) : "",
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}
