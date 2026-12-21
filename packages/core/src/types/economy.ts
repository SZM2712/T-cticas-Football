// Economía, mercado y directiva (Fase 6, DISEÑO §6, §11.1, §11.2 y §11.5). Datos planos.
// Todo contrato y traspaso es un objeto con cláusulas que el motor ejecuta y recuerda.

import type { ClubId, GameDay, PlayerId } from "./ids";
import type { ManagerId, MeetingObjective, MeetingStyle } from "./social";

// ── Cláusulas de contrato ───────────────────────────────────────────────────

/**
 * Bonus deportivos (solo de fútbol: nada de pagas extra). Los de umbral se pagan una vez si se
 * llega (goals, apps); los de título, si el club gana la liga o la copa; los "per" se pagan por
 * cada gol, asistencia, partido jugado o convocatoria con la selección de la temporada.
 */
export const BONUS_KINDS = ["goals", "apps", "title", "cup", "perGoal", "perAssist", "perApp", "perCap"] as const;
export type BonusKind = (typeof BONUS_KINDS)[number];

/** Bonus por objetivos: se liquida al cerrar la temporada. */
export interface Bonus {
  kind: BonusKind;
  /** Goles o partidos para los de umbral (title, cup y "per": 0). */
  threshold: number;
  /** Euros (en los "per", por unidad). */
  amount: number;
}

export const RELEASE_SCOPES = ["any", "foreign", "higherLeague"] as const;
export type ReleaseScope = (typeof RELEASE_SCOPES)[number];

export interface ContractClauses {
  /** Cláusula de rescisión: quien la paga se lleva al jugador si él quiere. */
  releaseClause?: { amount: number; scope: ReleaseScope };
  /** Puede irse por este precio si su club desciende. */
  relegationExit?: number;
  bonuses?: Bonus[];
  /** Subida anual, por ascenso y rebaja por descenso (fracciones del salario). */
  raises?: { yearly?: number; promotion?: number; relegationCut?: number };
}

/** Cesión: el contrato sigue siendo del club propietario; el jugador juega en otro. */
export interface LoanTerms {
  owner: ClubId;
  until: GameDay;
  /** Parte del salario que paga el club que lo recibe (0..1). */
  wageShare: number;
  /** Opción de compra: el club cedido puede comprarlo por este precio al acabar. */
  option?: number;
  /** Obligación de compra si se cumple la condición. */
  obligation?: { amount: number; condition: "apps50" | "survive" };
}

// ── Traspasos ───────────────────────────────────────────────────────────────

export interface Installment {
  day: GameDay;
  amount: number;
  paid: boolean;
}

/** Condiciones de un traspaso entre clubes. */
export interface TransferTerms {
  fee: number;
  /** Número de pagos (1 = al contado; hasta 4, uno por año). */
  installments: number;
  /** Porcentaje de una futura venta para el club vendedor (0..0,5). */
  sellOnPct: number;
  /** Recompra: precio para el vendedor en cada una de las temporadas siguientes (hasta 3). */
  buyBack?: number[];
  /** Cesión en lugar de traspaso. */
  loan?: { wageShare: number; option?: number; obligation?: { amount: number; condition: "apps50" | "survive" } };
}

/** Condiciones personales del jugador. */
export interface PersonalTerms {
  /** Salario semanal (€). */
  wage: number;
  years: number;
  /** Papel prometido en el equipo. */
  role: "keyPlayer" | "firstTeam" | "rotation" | "backup" | "prospect";
  clauses: ContractClauses;
  /** Se le presentó el proyecto del club. */
  project?: boolean;
}

// ── Renovaciones negociadas (contrato escrito) ──────────────────────────────

/** Borrador de contrato que el club pone delante del jugador y su representante. */
export interface ContractOffer {
  /** Salario semanal (€). */
  wage: number;
  years: number;
  role: PersonalTerms["role"];
  /** Prima por firma, pago único (€). */
  signingBonus: number;
  bonuses: Bonus[];
  /** Cláusula de rescisión (€); sin ella, el club decide si vende. */
  releaseClause?: number;
}

/** Nota del representante en el margen del borrador (clave i18n y parámetros). */
export interface ContractNote {
  key: string;
  params?: Record<string, string | number>;
}

/** Postura del jugador ante un borrador (cualitativa: nunca el número detrás). */
export type ContractStance = "signs" | "thinking" | "rejects";

/** Negociación de renovación de un jugador con su club humano. */
export interface RenewalTalk {
  player: PlayerId;
  club: ClubId;
  manager: ManagerId;
  opened: GameDay;
  /** Borradores enviados. */
  rounds: number;
  status: "open" | "broken";
  /** Último borrador, la respuesta y la contrapropuesta del representante. */
  last?: { day: GameDay; offer: ContractOffer; stance: ContractStance; notes: ContractNote[]; counter?: ContractOffer };
  /** Rota: hasta qué día no se vuelve a sentar. */
  until?: GameDay;
}

/** Traspaso, cesión o fichaje libre ya cerrado (memoria del mercado y deudas pendientes). */
export interface TransferRecord {
  id: string;
  day: GameDay;
  player: PlayerId;
  from: ClubId | null;
  to: ClubId;
  kind: "transfer" | "loan" | "free" | "loanReturn" | "buyBack" | "releaseClause" | "relegationExit" | "loanPurchase";
  fee: number;
  installments: Installment[];
  sellOn?: { club: ClubId; pct: number };
  buyBack?: { club: ClubId; prices: { season: number; amount: number }[] };
  /** Valor estimado en el momento (para el detector de traspasos absurdos). */
  value: number;
  /** Amortización: el precio se reparte en meses a lo largo del contrato. */
  amortization?: { perMonth: number; until: GameDay };
}

/** Salud financiera de un club: caja frente a resultado, deuda y tensión de liquidez. */
export interface ClubAccounts {
  /** Deuda bancaria viva (€) y pagos atrasados (salarios o plazos que no se pudieron pagar). */
  debt: number;
  arrears: number;
  /** Último mes: flujo de caja y resultado contable (con amortizaciones e intereses). */
  cashFlow: number;
  profit: number;
  amortization: number;
  interest: number;
  stress: "ok" | "tight" | "crisis";
  /** Meses seguidos en crisis. */
  crisisMonths: number;
  /** Estructura de costes (M€): los ingresos a los que está dimensionado el club. */
  costBase?: number;
  /** Diagnóstico de la última crisis: la causa principal y su peso (€/año). */
  crisisCause?: { cause: CrisisCause; amount: number; day: GameDay };
}

/** Frentes del clima de un club: resultados, afición, estrellas descontentas y dinero. */
export const CLIMATE_FRONTS = ["results", "fans", "stars", "money"] as const;
export type ClimateFront = (typeof CLIMATE_FRONTS)[number];

/** Clima de un club (se revisa cada semana): calma, tensión o crisis, y por qué. */
export interface ClubClimate {
  level: "calm" | "tense" | "crisis";
  since: GameDay;
  /** Presión de cada frente (0..1). Es del club, no un rasgo oculto; la UI la cuenta con palabras. */
  pressure: Record<ClimateFront, number>;
  /** Frentes que la explican (de más a menos). */
  causes: ClimateFront[];
  /** Última protesta de la afición (para no repetirla cada semana). */
  lastProtest?: GameDay;
}

/** Por qué un club entra en crisis. */
export const CRISIS_CAUSES = ["wages", "revenueDrop", "transfers", "debt", "fans", "thinMargin"] as const;
export type CrisisCause = (typeof CRISIS_CAUSES)[number];
export type SpendingProfile = "prudent" | "normal" | "reckless";

export type NegotiationStatus =
  | "offered" | "countered" | "rejected" | "agreedClub" | "personalOffered" | "personalCountered" | "completed" | "collapsed" | "withdrawn";

/** Negociación de un traspaso (de un humano o recibida por un humano). */
export interface Negotiation {
  id: string;
  player: PlayerId;
  buyer: ClubId;
  /** Club vendedor (null: agente libre). */
  seller: ClubId | null;
  status: NegotiationStatus;
  /** Última oferta del comprador. */
  terms: TransferTerms;
  /** Contraoferta del vendedor. */
  counter?: TransferTerms;
  personal?: PersonalTerms;
  /** Contraoferta del jugador (salario que pide, años y papel). */
  personalCounter?: Pick<PersonalTerms, "wage" | "years" | "role">;
  /** Clave del motivo de la última respuesta ("market.reason.lowFee"…). */
  reason?: string;
  created: GameDay;
  /** Se responde al día siguiente; caduca si nadie se mueve. */
  deadline: GameDay;
  /** Iniciada por un humano (comprador) o recibida por un humano (vendedor). */
  humanBuyer: boolean;
  humanSeller: boolean;
}

// ── Directiva y proyecto ────────────────────────────────────────────────────

export type BoardObjective = "title" | "europe" | "topHalf" | "survival" | "promotion";

/** Proyecto deportivo presentado a la directiva (§11.5). */
export interface Project {
  day: GameDay;
  style: MeetingStyle;
  objective: MeetingObjective;
  /** Apuesta por la cantera y los jóvenes. */
  youth: boolean;
  /** Lo que se pide a la directiva. */
  investment: "none" | "transfers" | "facilities" | "youthAcademy";
  /** Respaldo de la directiva. */
  support: "full" | "partial" | "none";
  /** Temporadas de confianza que se compromete a dar. */
  horizon: number;
  /** Presupuesto extra de fichajes que pone (€). */
  budgetBoost: number;
}

/**
 * Identidad de la directiva: qué mira de verdad al juzgar al técnico. Negocio (cuentas), deportiva
 * (resultados), cantera (minutos de los jóvenes), ambiciosa (pide más), conservadora (paciente,
 * pero no tolera deudas) e institucional (imagen, afición y comportamiento).
 */
export const BOARD_IDENTITIES = ["business", "sporting", "youth", "ambitious", "conservative", "institutional"] as const;
export type BoardIdentity = (typeof BOARD_IDENTITIES)[number];

export interface Board {
  club: ClubId;
  identity: BoardIdentity;
  /** Paciencia y ambición de la directiva (0..1): un rasgo, nunca se enseña como número. */
  patience: number;
  ambition: number;
  /** Confianza en el técnico (−1..1). */
  confidence: number;
  objective: BoardObjective;
  /** Posición de liga esperada para el objetivo (1 = primero). */
  targetPosition: number;
  stage: "ok" | "warning" | "ultimatum";
  /** Ultimátum: puntos que hay que sumar antes del día límite. */
  ultimatum?: { points: number; deadline: GameDay; startPoints: number };
  project?: Project;
  /** Proyectos que la directiva respaldó y fracasaron (memoria). */
  failedProjects: number;
  lastReview: GameDay;
}

/** Movimiento de caja de un club dirigido por un humano (para la UI). */
export interface LedgerEntry {
  day: GameDay;
  kind: "income" | "wages" | "operations" | "transferIn" | "transferOut" | "installment" | "bonus" | "fine" | "prize" | "interest" | "loan" | "repayment" | "capital" | "compensation" | "analytics" | "signingBonus";
  amount: number;
}

// ── Negocio del club (§11.7) ───────────────────────────────────────────────

export const PRODUCT_KINDS = ["shirt", "scarf", "cap", "jacket", "ball", "poster", "mug", "kids", "special"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
export const PRODUCT_TIERS = ["budget", "standard", "premium"] as const;
export type ProductTier = (typeof PRODUCT_TIERS)[number];
export const KIT_STYLES = ["classic", "bold", "retro"] as const;
export type KitStyle = (typeof KIT_STYLES)[number];
export const SPONSOR_SLOTS = ["front", "sleeve", "shorts", "stadium"] as const;
export type SponsorSlot = (typeof SPONSOR_SLOTS)[number];

export interface Store {
  city: string;
  nation: string;
  opened: GameDay;
}

export interface SponsorDeal {
  slot: SponsorSlot;
  /** Patrocinador ficticio: sector y número (la UI genera un nombre genérico). */
  sector: string;
  brand: number;
  /** Euros por temporada. */
  perSeason: number;
  untilSeason: number;
}

export interface SponsorOffer extends SponsorDeal {
  id: string;
  expires: GameDay;
}

export interface Commercial {
  /** Volumen (precios bajos, mucha gente), equilibrada o exclusividad (premium). */
  strategy: "volume" | "balanced" | "premium";
  /** Crecer en la nación o también fuera. */
  reach: "domestic" | "global";
  products: Partial<Record<ProductKind, ProductTier>>;
  stores: Store[];
  kit: { season: number; style: KitStyle; reception: "loved" | "ok" | "disliked" };
  sponsors: SponsorDeal[];
  offers: SponsorOffer[];
  /** Ventas y beneficio del último mes (para la UI). */
  lastMonth: { sales: number; profit: number; byProduct: Partial<Record<ProductKind, number>> };
  /** Estrategia aprobada por la directiva (si no, solo lo básico). */
  approved: boolean;
}

/** Niveles del departamento de análisis: de lo básico a la élite. */
export const ANALYTICS_LEVELS = ["basic", "standard", "advanced", "elite"] as const;
export type AnalyticsTier = (typeof ANALYTICS_LEVELS)[number];

/** Inversión de un club en su departamento de análisis. */
export interface AnalyticsDepartment {
  /** Nivel conseguido invirtiendo (el efectivo es el mayor entre este y el que da el tamaño del club). */
  invested: AnalyticsTier;
  /** Mejora en curso: nivel y día en que estará lista. */
  building?: { tier: AnalyticsTier; ready: GameDay };
}

// ── Mercado de entrenadores (§11.6) ────────────────────────────────────────

export interface CareerStint {
  club: ClubId;
  from: GameDay;
  to?: GameDay;
  /** Cómo llegó (hired) y, al terminar, cómo se fue. */
  reason?: "sacked" | "resigned" | "hired" | "expired" | "poached";
  objectivesMet: number;
  titles: number;
  /** Indemnización cobrada al ser despedido (€). */
  compensation?: number;
}

/** Contrato del técnico humano con su club. */
export interface CoachContract {
  club: ClubId;
  /** Salario anual (€). */
  wage: number;
  signed: GameDay;
  expires: GameDay;
}

/** Oferta de trabajo a un técnico humano (en paro o con club). */
export interface JobOffer {
  id: string;
  manager: ManagerId;
  club: ClubId;
  vacancy: string;
  wage: number;
  years: number;
  day: GameDay;
  deadline: GameDay;
  /** Con club: el nuevo paga la indemnización al actual. */
  poach: boolean;
  status: "open" | "accepted" | "declined" | "expired";
}

/** Qué deja el técnico en manos de su asistente (lo decide con reglas y deja constancia). */
export interface Delegation {
  /** Ofertas recibidas por jugadores: aceptar las buenas por quien no es clave, rechazar el resto. */
  offers: boolean;
  /** Renovar a los útiles que acaban contrato (si hay margen salarial). */
  renewals: boolean;
  /** Ruedas de prensa: va el asistente. */
  press: boolean;
}

/** Reputaciones del club por separado (0..1): la deportiva y la institucional mueven la general. */
export interface ClubReputation {
  sporting: number;
  institutional: number;
}

export interface Vacancy {
  id: string;
  club: ClubId;
  opened: GameDay;
  /** La directiva decide este día entre los candidatos. */
  decides: GameDay;
  /** Mánagers humanos que han postulado. */
  applicants: ManagerId[];
  /** Técnico que se acaba de ir (no se le vuelve a contratar). */
  previous?: string;
  /** Técnicos humanos a los que se les ofreció y dijeron que no. */
  declined?: ManagerId[];
  filled?: { by: "manager" | "staff"; id: string; day: GameDay };
}

// ── Representantes y competencia por jugadores (Fase 6A, §11.8) ────────────

/** Representante ficticio: personalidad, comisión y memoria de su trato con cada club. */
export interface Agent {
  id: string;
  firstName: string;
  lastName: string;
  nation: string;
  /** Avaricia 0..1: comisión y salario que pide para sus clientes. Rasgo: nunca se enseña como número. */
  greed: number;
  /** Agresivo (mueve a sus clientes, filtra), cooperativo o oportunista. */
  style: "aggressive" | "cooperative" | "opportunist";
}

/** Interés de un club por un jugador en la ventana (para las pujas). */
export interface Interest {
  club: ClubId;
  day: GameDay;
  fee: number;
  wage: number;
  role: PersonalTerms["role"];
}

export interface EconomyState {
  transfers: TransferRecord[];
  negotiations: Record<string, Negotiation>;
  boards: Record<string, Board>;
  /** Jugadores que cada humano sigue (lista corta). */
  shortlists: Record<ManagerId, PlayerId[]>;
  /** Últimos movimientos de caja de cada club dirigido por un humano. */
  ledger: Record<string, LedgerEntry[]>;
  /** Fichajes de cada club en la ventana en curso (cupo de la IA). */
  windowSignings: Record<string, number>;
  /** Jugadores transferibles (la IA los vende más baratos), y desde qué día. */
  listed: Record<string, GameDay>;
  /** Objetivo de liga de cada club al empezar la temporada (puesto esperado), para todas las directivas. */
  expected: Record<string, number>;
  /** Cuentas de cada club con contabilidad. */
  accounts: Record<string, ClubAccounts>;
  /** Ventas forzadas por falta de caja (se venden más baratos). */
  forced: Record<string, GameDay>;
  agents: Record<string, Agent>;
  /** Relación representante–club (−1..1), clave "agente|club": su memoria del trato recibido. */
  agentRelations: Record<string, number>;
  /** Clubes interesados en cada jugador en la ventana en curso. */
  interest: Record<string, Interest[]>;
  /** Inversiones aprobadas pendientes (instalaciones o cantera) por club. */
  investments: Record<string, { kind: "facilities" | "youthAcademy"; from: GameDay }>;
  /** Negocio de cada club dirigido por un humano. */
  commercial: Record<string, Commercial>;
  vacancies: Record<string, Vacancy>;
  /** Trayectoria de cada mánager humano. */
  careers: Record<string, CareerStint[]>;
  /** Contrato vigente de cada mánager humano con club. */
  coachContracts: Record<string, CoachContract>;
  jobOffers: Record<string, JobOffer>;
  /** Desde cuándo dirige el técnico de la IA de cada club (para su directiva). */
  coachSince: Record<string, GameDay>;
  /** Clima de cada club de liga. */
  climate: Record<string, ClubClimate>;
  /** Departamento de análisis mejorado por cada club (nivel invertido y obra en curso). */
  analytics: Record<string, AnalyticsDepartment>;
  /** Jugadores en activo que el mundo mantiene (se fija el primer día): los regens solo reponen. */
  population: number;
  /** Desde cuándo está cada agente libre sin club (visto al cerrar la temporada). */
  freeSince: Record<string, GameDay>;
  /** Lo que cada técnico humano delega en su asistente. */
  delegation: Record<string, Delegation>;
  /** Renovaciones en curso o rotas con los jugadores de los clubes humanos, por jugador. */
  renewals: Record<string, RenewalTalk>;
  /** Reputación deportiva e institucional de cada club de liga. */
  reputation: Record<string, ClubReputation>;
}
