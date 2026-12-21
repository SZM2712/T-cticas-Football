import type { Locale } from "@tf/i18n";
import { useEffect, useState } from "react";
import { call } from "./client";
import { setDisplayCurrency } from "./format";
import { LeagueTable } from "./components/LeagueTable";
import { MatchPanel } from "./components/MatchPanel";
import { Results } from "./components/Results";
import { Scorers } from "./components/Scorers";
import { Dressing } from "./components/Dressing";
import { Inbox } from "./components/Inbox";
import { Press } from "./components/Press";
import { Social } from "./components/Social";
import { Discipline } from "./components/Discipline";
import { PlayerModal } from "./components/PlayerModal";
import { ClubPicker } from "./components/ClubPicker";
import { Settings } from "./components/Settings";
import { Squad } from "./components/Squad";
import { TacticsPanel } from "./components/TacticsPanel";
import { ClubEconomy } from "./components/ClubEconomy";
import { Market } from "./components/Market";
import { Career, DECISION_TAB } from "./components/Career";
import { Awards } from "./components/Awards";
import { Analytics } from "./components/Analytics";
import { act, useView } from "./hooks";
import { useT } from "./i18n";
import { useUi, type Tab } from "./store";

const TABS: Tab[] = ["career", "table", "results", "squad", "analytics", "club", "market", "dressing", "press", "social", "inbox", "discipline", "scorers", "awards", "tactics", "match"];

function formatDay(day: number, locale: Locale): string {
  // GameDay = días desde el 1/1/2000 (UTC). Solo la UI usa Date.
  return new Date(Date.UTC(2000, 0, 1) + day * 86400000).toLocaleDateString(locale, {
    weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
}

/** Preferencia del jugador: empezar con clubes y jugadores reales (opcional, regla 7). */
const savedReal = (() => {
  try {
    return localStorage.getItem("tf.real") === "1";
  } catch {
    return false;
  }
})();

export function App() {
  const { t, comp, locale } = useT();
  const ui = useUi();
  const [seed, setSeed] = useState("123");
  const [real, setReal] = useState(savedReal);
  const [settings, setSettings] = useState(false);
  const leagues = useView("leagues", ui.summary ? {} : null);
  const managers = useView("managers", ui.summary ? {} : null);
  const mine = managers?.[0];
  // Los importes se muestran en la moneda de la liga del club que diriges.
  const currency = useView("currency", ui.summary ? {} : null);
  setDisplayCurrency(currency);

  useEffect(() => {
    void act(async () => {
      const summary = await call("newGame", { seed: "123", real: savedReal });
      useUi.getState().set({ summary, picker: true });
    });
  }, []);

  useEffect(() => {
    if (!leagues?.length) return;
    const s = useUi.getState();
    if (!s.competition || !leagues.some((l) => l.competitionId === s.competition)) s.set({ competition: leagues[0]!.competitionId });
  }, [leagues]);

  const start = (newSeed: string, newReal: boolean) =>
    act(async () => {
      try {
        localStorage.setItem("tf.real", newReal ? "1" : "0");
      } catch {
        /* sin almacenamiento: solo esta sesión */
      }
      setSeed(newSeed);
      setReal(newReal);
      setSettings(false);
      useUi.getState().set({ summary: null, team: null, competition: null, player: null });
      const summary = await call("newGame", { seed: newSeed, real: newReal });
      useUi.getState().set({ summary, picker: true });
    });
  const advance = (days: number) => act(async () => useUi.getState().set({ summary: await call("advance", { days }) }));
  const toMatch = () =>
    ui.team && act(async () => useUi.getState().set({ summary: await call("advanceToMatch", { team: ui.team! }) }));

  return (
    <div className="app">
      <header>
        <h1>{t("ui.title")}</h1>
        <div className="controls">
          <button onClick={() => advance(1)} disabled={ui.busy || !ui.summary}>{t("ui.advanceDay")}</button>
          <button onClick={() => advance(7)} disabled={ui.busy || !ui.summary}>{t("ui.advanceWeek")}</button>
          <button onClick={toMatch} disabled={ui.busy || !ui.team}>{t("ui.toNextMatch")}</button>
          <span style={{ flex: 1 }} />
          <button onClick={() => setSettings(true)} title={t("ui.settings")}>⚙ {t("ui.settings")}</button>
        </div>
        <div className="controls my-club">
          {mine?.club ? (
            <button className="primary" onClick={() => ui.set({ team: mine.club, tab: "squad" })}>
              {t("picker.yourClub", { club: mine.clubName ?? "" })}
            </button>
          ) : (
            <button className="primary" onClick={() => ui.set({ picker: true })} disabled={!ui.summary}>{t("picker.open")}</button>
          )}
        </div>
        <div className="status">
          {ui.summary ? (
            <>
              <strong>{t("ui.today", { date: formatDay(ui.summary.today, locale) })}</strong> · {t("ui.matchesPlayed", { n: ui.summary.played })}
            </>
          ) : t("ui.loading")}
          {ui.busy && ui.summary && <span className="busy"> · {t("ui.working")}</span>}
          {ui.error && <span className="error"> · {ui.error}</span>}
          {ui.summary?.stoppedBy && !ui.busy && (() => {
            const { stoppedBy: s, ...rest } = ui.summary;
            const tab = DECISION_TAB[s.kind];
            return (
              <div className="stopped" role="status">
                <strong>{t("ui.stopped")}</strong> {t(`decision.${s.kind}`, { player: s.player ?? "", club: s.club ?? "" })}{" "}
                {tab && <button className="primary" onClick={() => ui.set({ tab, summary: rest })}>{t("ui.stoppedGo")}</button>}
              </div>
            );
          })()}
        </div>
        <div className="controls">
          <label>
            {t("ui.league")}{" "}
            <select value={ui.competition ?? ""} onChange={(e) => ui.set({ competition: e.target.value as never })}>
              {leagues?.map((l) => l.competitionId && <option key={l.leagueId} value={l.competitionId}>{comp(l.nameKey)}</option>)}
            </select>
          </label>
        </div>
        <nav>
          {TABS.map((tab) => (
            <button key={tab} className={ui.tab === tab ? "active" : ""} onClick={() => ui.set({ tab })}>{t(`tab.${tab}`)}</button>
          ))}
        </nav>
      </header>
      <main>
        {ui.summary && ui.tab === "table" && <LeagueTable />}
        {ui.summary && ui.tab === "results" && <Results />}
        {ui.summary && ui.tab === "squad" && <Squad />}
        {ui.summary && ui.tab === "dressing" && <Dressing />}
        {ui.summary && ui.tab === "press" && <Press />}
        {ui.summary && ui.tab === "social" && <Social />}
        {ui.summary && ui.tab === "inbox" && <Inbox />}
        {ui.summary && ui.tab === "discipline" && <Discipline />}
        {ui.summary && ui.tab === "scorers" && <Scorers />}
        {ui.summary && ui.tab === "tactics" && <TacticsPanel />}
        {ui.summary && ui.tab === "match" && <MatchPanel />}
        {ui.summary && ui.tab === "club" && <ClubEconomy />}
        {ui.summary && ui.tab === "market" && <Market />}
        {ui.summary && ui.tab === "career" && <Career />}
        {ui.summary && ui.tab === "analytics" && <Analytics />}
        {ui.summary && ui.tab === "awards" && <Awards />}
      </main>
      {ui.summary && ui.player && <PlayerModal id={ui.player} />}
      {settings && <Settings seed={seed} real={real} onRestart={start} onClose={() => setSettings(false)} />}
      {ui.summary && ui.picker && leagues && <ClubPicker
        leagues={leagues.filter((l) => l.competitionId)}
        real={!!ui.summary.real}
        onData={(r) => act(async () => {
          try {
            localStorage.setItem("tf.real", r ? "1" : "0");
          } catch {
            /* sin almacenamiento: solo esta sesión */
          }
          setReal(r);
          useUi.getState().set({ summary: null, team: null, competition: null });
          const summary = await call("newGame", { seed, real: r });
          useUi.getState().set({ summary, picker: true });
        })}
      />}
    </div>
  );
}
