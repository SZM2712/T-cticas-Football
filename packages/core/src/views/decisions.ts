// Centro de decisiones (Fase 6A, §11.8): todo lo que espera una respuesta del técnico, ordenado
// por urgencia y plazo, con lo que pasa si no hace nada. Solo lectura.

import type { World } from "../types/domain";
import type { ManagerId } from "../types/social";
import { delegationOf } from "../economy/delegation";
import { displayName } from "./player";

export type DecisionKind =
  | "boardUltimatum" | "boardWarning" | "jobOffer" | "offerReceived" | "clubCountered" | "playerCountered" | "pressConference"
  | "caseAllegations" | "caseAppeal" | "commitmentAtRisk" | "transferRequest" | "contractExpiring" | "sponsorOffers" | "noClub" | "clubCrisis";

export interface DecisionItem {
  kind: DecisionKind;
  /** 1 = urgente, 2 = importante, 3 = cuando puedas. */
  priority: 1 | 2 | 3;
  deadline?: number;
  /** Negociación, oferta, rueda de prensa, expediente, promesa… a la que se refiere. */
  ref?: string;
  player?: { id: string; name: string };
  club?: { id: string; name: string };
  /** Si no hace nada: clave i18n de lo que pasará ("decision.default.*"). */
  fallback: string;
  /** Lo atiende el asistente si se le ha delegado. */
  delegated: boolean;
}

const EXPIRING_DAYS = 90;

/**
 * Decisiones que paran el avance de varios días: tienen un plazo corto y, si nadie las atiende,
 * se resuelven solas (una oferta que se rechaza, un trato que se cae). Las ruedas de prensa no
 * paran el avance: hay una cada partido y, sin respuesta, contesta el asistente.
 */
const INTERRUPTING: ReadonlySet<DecisionKind> = new Set(["jobOffer", "offerReceived", "clubCountered", "playerCountered", "boardUltimatum", "caseAllegations"]);

/** Clave estable de una decisión, para saber si es nueva entre dos días. */
export const decisionKey = (d: DecisionItem): string => `${d.kind}:${d.ref ?? ""}`;

/**
 * Decisiones que deben parar un avance de varios días: urgentes, con plazo y no delegadas.
 * El bucle de avance compara las de antes y después de cada día y se detiene si aparece una nueva.
 */
export function interruptingDecisions(world: World, managerId: ManagerId): DecisionItem[] {
  return decisionsView(world, managerId).filter((d) => INTERRUPTING.has(d.kind) && !d.delegated);
}

export function decisionsView(world: World, managerId: ManagerId): DecisionItem[] {
  const m = world.managers[managerId];
  if (!m) return [];
  const day = world.meta.today;
  const d = delegationOf(world, m.id);
  const out: DecisionItem[] = [];
  const pl = (id: string) => {
    const p = world.players[id];
    return p ? { id, name: displayName(p) } : undefined;
  };
  const cl = (id: string) => ({ id, name: world.clubs[id]?.name ?? id });
  const push = (x: Omit<DecisionItem, "delegated"> & { delegated?: boolean }, player?: string) => {
    const item: DecisionItem = { delegated: false, ...x };
    const p = player ? pl(player) : undefined;
    if (p) item.player = p;
    out.push(item);
  };

  for (const id of Object.keys(world.economy.jobOffers).sort()) {
    const o = world.economy.jobOffers[id]!;
    if (o.manager === m.id && o.status === "open") push({ kind: "jobOffer", priority: 1, deadline: o.deadline, ref: id, club: cl(o.club), fallback: "decision.default.offerExpires" });
  }
  const club = m.clubId;
  if (!club) {
    push({ kind: "noClub", priority: 2, fallback: "decision.default.unemployed" });
  } else {
    const b = world.economy.boards[club];
    if (b?.stage === "ultimatum") push({ kind: "boardUltimatum", priority: 1, ...(b.ultimatum ? { deadline: b.ultimatum.deadline } : {}), fallback: "decision.default.sacked" });
    else if (b?.stage === "warning") push({ kind: "boardWarning", priority: 2, fallback: "decision.default.ultimatum" });
    const climate = world.economy.climate[club];
    if (climate?.level === "crisis") push({ kind: "clubCrisis", priority: 1, ref: climate.causes.join(","), fallback: "decision.default.crisisDeepens" });
    for (const id of Object.keys(world.economy.negotiations).sort()) {
      const n = world.economy.negotiations[id]!;
      if (n.seller === club && n.humanSeller && n.status === "offered") {
        push({ kind: "offerReceived", priority: 2, deadline: n.deadline, ref: id, club: cl(n.buyer), fallback: "decision.default.offerRejected", delegated: d.offers }, n.player);
      } else if (n.buyer === club && n.humanBuyer && n.status === "countered") {
        push({ kind: "clubCountered", priority: 2, deadline: n.deadline, ref: id, club: cl(n.seller ?? ""), fallback: "decision.default.dealCollapses" }, n.player);
      } else if (n.buyer === club && n.humanBuyer && n.status === "personalCountered") {
        push({ kind: "playerCountered", priority: 2, deadline: n.deadline, ref: id, fallback: "decision.default.dealCollapses" }, n.player);
      }
    }
    for (const id of Object.keys(world.media.conferences).sort()) {
      const c = world.media.conferences[id]!;
      if (c.club === club && c.status === "pending") push({ kind: "pressConference", priority: 2, deadline: c.deadline, ref: id, fallback: "decision.default.assistantPress", delegated: d.press });
    }
    for (const id of Object.keys(world.media.cases).sort()) {
      const c = world.media.cases[id]!;
      if (c.club !== club) continue;
      if (c.status === "allegations" && !c.allegation) push({ kind: "caseAllegations", priority: 2, deadline: c.deadline, ref: id, fallback: "decision.default.sanctionStands" });
      else if (c.status === "sanctioned" && !c.appeal && c.deadline >= day) push({ kind: "caseAppeal", priority: 3, deadline: c.deadline, ref: id, fallback: "decision.default.sanctionStands" });
    }
    for (const id of Object.keys(world.commitments).sort()) {
      const c = world.commitments[id]!;
      if (c.madeBy === m.id && c.clubId === club && c.status === "atRisk") push({ kind: "commitmentAtRisk", priority: 2, deadline: c.deadline, ref: id, fallback: "decision.default.promiseBroken" }, c.madeTo);
    }
    for (const id of [...(world.clubs[club]?.squad ?? [])].sort()) {
      const p = world.players[id];
      if (!p) continue;
      if (p.transferRequest !== undefined) push({ kind: "transferRequest", priority: 2, ref: id, fallback: "decision.default.unrest" }, id);
      const k = p.contract;
      if (k && k.clubId === club && !k.loan && k.expires - day <= EXPIRING_DAYS && k.expires >= day) {
        push({ kind: "contractExpiring", priority: 3, deadline: k.expires, ref: id, fallback: "decision.default.leavesFree", delegated: d.renewals }, id);
      }
    }
    if (world.economy.commercial[club]?.offers.length) push({ kind: "sponsorOffers", priority: 3, fallback: "decision.default.offersLapse" });
  }
  return out.sort((a, b) => a.priority - b.priority || (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || a.kind.localeCompare(b.kind));
}
