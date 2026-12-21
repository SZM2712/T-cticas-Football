// Protocolo entre la UI y el Worker que hospeda el juego. La UI pide vistas y envía
// comandos; nunca toca el estado del mundo (regla 3 de CLAUDE.md).

import type { ContractOffer, ContractStance, ContractView, CurrencyView,
  ClubOptionView, Command, CommandResult, CommitmentView, GossipView, CompetitionId, DressingRoomView, FixtureView, InboxItemView, Intervention, LeagueOption,
  ManagerView, MatchChange, MatchId, MatchReport, PlayerDevelopmentView, PlayerSocialView, Position, ScorerView, SquadRowView,
  TableRowView, TacticsView, TeamId, PressView, NarrativeView, PostView, ControversyView, DisciplineView, FansView,
  ClubEconomyView, MarketView, MarketFilter, CareerView, DecisionItem, AnalyticsView, CompareView, PlayerSearchRow, AwardsSeasonView,
} from "@tf/core";

export interface Summary {
  seed: string;
  today: number;
  season: number;
  real: boolean;
  /** Partidos jugados desde el inicio. */
  played: number;
  /** El avance se detuvo antes de tiempo por una decisión nueva que caduca si no se atiende. */
  stoppedBy?: { kind: string; player?: string; club?: string };
}

export interface WatchedMatch {
  fixture: FixtureView;
  report: MatchReport;
  engine: "full" | "quick";
  /** Nombres de los jugadores que aparecen en el informe. */
  names: Record<string, string>;
  colors: [string, string];
  /** Partido en directo aún sin cerrar: el usuario puede pausar e intervenir. */
  live: boolean;
  /** Equipo que dirige el usuario en este partido (0 local, 1 visitante) o null si solo mira. */
  side: 0 | 1 | null;
  /** Convocados de cada equipo (once + banquillo) con su posición natural. */
  squads: [{ id: string; position: Position; bench: boolean }[], { id: string; position: Position; bench: boolean }[]];
  interventions: Intervention[];
}

export interface Api {
  newGame(args: { seed: string; real: boolean }): Summary;
  summary(args: object): Summary;
  advance(args: { days: number }): Summary;
  /** Avanza hasta el próximo partido del equipo (incluido). */
  advanceToMatch(args: { team: TeamId }): Summary;
  /** Avanza hasta el día del partido y lo deja listo para jugarlo en directo. */
  startLive(args: { match: MatchId; team: TeamId | null }): WatchedMatch | null;
  /** Intervención en una pausa del partido en directo. */
  intervene(args: { step: number; side: 0 | 1; change: MatchChange }): { ok: true; match: WatchedMatch } | { ok: false; error: string };
  /** Cierra el partido en directo: su resultado pasa al mundo. */
  finishLive(args: object): WatchedMatch | null;
  /** Último partido visto (para repetirlo sin volver a simularlo). */
  lastWatched(args: object): WatchedMatch | null;
  leagues(args: object): LeagueOption[];
  table(args: { competition: CompetitionId }): TableRowView[];
  results(args: { competition: CompetitionId }): FixtureView[];
  scorers(args: { competition: CompetitionId }): ScorerView[];
  squad(args: { team: TeamId; competition?: CompetitionId }): SquadRowView[];
  fixtures(args: { team: TeamId }): { past: FixtureView[]; next: FixtureView[] };
  tactics(args: { team: TeamId }): TacticsView;
  /** Ficha de desarrollo de un jugador (evolución, por qué, plan, ojeadores). */
  player(args: { id: string }): PlayerDevelopmentView;
  /** Vestuario del club (vacío si no lo dirige un humano). */
  dressing(args: { team: TeamId }): DressingRoomView;
  inbox(args: { team: TeamId }): InboxItemView[];
  commitments(args: { team: TeamId }): CommitmentView[];
  /** Lo que se comenta en el vestuario (rumores recientes). */
  gossip(args: { team: TeamId }): GossipView[];
  /** Vida social de un jugador: relaciones, recuerdos, promesas y conversación. */
  playerSocial(args: { id: string }): PlayerSocialView;
  /** Contrato escrito de un jugador de tu club (renovación). */
  contract(args: { player: string }): ContractView | null;
  /** Moneda de la liga del club del técnico (la UI muestra los importes en ella). */
  currency(args: Record<string, never>): CurrencyView | null;
  /** Postura del jugador ante un borrador sin enviarlo. */
  contractStance(args: { player: string; offer: ContractOffer }): ContractStance | null;
  managers(args: object): ManagerView[];
  /** Clubes de una liga para elegir club al empezar. */
  clubs(args: { league: string }): ClubOptionView[];
  /** Medios (Fase 5): ruedas de prensa, narrativas, redes, disciplina y afición del club. */
  press(args: { team: TeamId }): PressView;
  narratives(args: { team: TeamId }): NarrativeView[];
  feed(args: { team: TeamId }): PostView[];
  discipline(args: { team: TeamId }): DisciplineView;
  /** Polémicas arbitrales de un partido ya jugado. */
  controversies(args: { match: MatchId }): ControversyView[];
  fans(args: { team: TeamId }): FansView;
  /** Economía (Fase 6A): ficha del club, mercado del técnico, carrera y centro de decisiones. */
  clubEconomy(args: { team: TeamId }): ClubEconomyView | null;
  market(args: { filter: MarketFilter }): MarketView;
  career(args: object): CareerView | null;
  decisions(args: object): DecisionItem[];
  /** Tableros del departamento de análisis (su profundidad depende del nivel del departamento). */
  analytics(args: { team: TeamId }): AnalyticsView | null;
  compare(args: { team: TeamId; ids: string[]; season?: number; scope?: "all" | "line" }): CompareView | null;
  playerSearch(args: { team: TeamId; query: string }): PlayerSearchRow[];
  awards(args: Record<string, never>): AwardsSeasonView[];
  /**
   * Una orden del jugador. `clientToken` identifica la intención (lo pone `client.ts`): el mismo
   * token con el mismo contenido devuelve la misma respuesta sin aplicarla dos veces.
   */
  command(args: { cmd: Command; clientToken: string }): CommandResult;
  /** Huella del mundo (para comprobar el determinismo navegador = Node). */
  hash(args: object): string;
}

export type Method = keyof Api;
export interface Request<M extends Method = Method> {
  id: number;
  method: M;
  args: Parameters<Api[M]>[0];
}
export type Response = { id: number; ok: true; data: unknown } | { id: number; ok: false; error: string };
