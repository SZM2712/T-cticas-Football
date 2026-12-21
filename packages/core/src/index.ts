// API pública del núcleo.

export * from "./types/ids";
export * from "./types/domain";
export * from "./config/attributes";
export * from "./config/psych";
export * from "./config/generation";
export { Rng, splitmix32, seedToInt, type RngState } from "./rng/rng";
export * from "./rng/dist";
export { fnv1a32, cyrb53 } from "./rng/hash";
export * from "./time/calendar";
export { hashValue } from "./world/hash";
export { sha256, sha256Bytes, utf8 } from "./hash/sha256";
export { canonicalJson, hashJson } from "./hash/canonical";
export * from "./events/types";
export { EVENT_REGISTRY, isEventType, type EventPayloads, type EventType, type EventSpec } from "./events/registry";
export { isEvent, readEvent, actorRefOf, type DomainEvent, type AnyEvent, type CausalClock } from "./events/log";
export { validateCausality } from "./events/validate";
export { SUBSCRIPTIONS, type Subscription, type AnySubscription, type WaveOutput } from "./events/subscriptions";
export { waveStats } from "./events/waves";
export type { CommandRecord, ActionRequest, RequestLedgerEntry, Resolution, ResolutionStatus, Ledger } from "./events/ledgerTypes";
export { worldRng } from "./world/rng";
export { generateWorld, callUps, type GenerateOptions } from "./gen/world";
export { generatePsych, classifyArchetype } from "./gen/psych";
export { generateClubName } from "./gen/clubs";
export { currentAbility, bestAbility, attributeMap, abilityFor } from "./player/ability";
export { roundRobin } from "./competition/roundRobin";
export { leaguePhaseDraw, drawGroups, pairKnockout } from "./competition/draw";
export { knockoutPlan, playersThisRound } from "./competition/build";
export { groupTable, type TableRow } from "./competition/standings";
export { windowsOf, continentalDates, isInWindow, type InternationalWindow } from "./competition/seasonPlan";
export { TeamSchedule } from "./competition/schedule";
export { tournamentStart } from "./competition/international";
export * from "./config/match";
export { teamRating, squadRating, quickMatch, updateElo } from "./match/quick";
export * from "./match/types";
export { INSTRUCTION_KEYS } from "./types/tactics";
export { applyCommand, validatePlan, validateDevPlan, type Command, type CommandResult } from "./commands";
export { submitCommand, markSaved, pruneInbox, emptyInbox, type SessionInbox, type CommandEnvelope, type SubmitResult, type InboxEntry } from "./commands/inbox";
export * from "./types/development";
export * from "./config/development";
export { monthlyDevelopment, dailyDevelopment, devDayOf, curve, volatilityFor } from "./development/tick";
export { monthlyScouting, observe, scoutReportsView, starsOf, scoutBias, type ScoutReportView } from "./development/scouting";
export { fillSquadGaps, seasonTurnover, type TurnoverSummary } from "./development/season";
export { purgeRetired, type PurgeSummary } from "./development/purge";
export { planEffects, rollAdherence, staffQuality, activeParts, type PlanEffects, type StaffQuality } from "./development/plan";
export { simulateMatch, simulateWithInterventions, startMatch, type LiveMatch, type SimulateOptions } from "./match/engine";
export {
  buildMatchInput, pickLineup, teamSheet, coachAuthority, invalidateAbilityCache, fitnessOn, isInjured, isSuspended, skillsOf, familiarity, type Lineup,
} from "./match/lineup";
export {
  FORMATIONS, FORMATION_IDS, shapePosition, toAbsolute, aiTactics, teamStyle, defaultSetPieces, resolveTactics,
  instructionCompliance, type Slot,
} from "./match/tactics";
export { applyReport, resultFromReport } from "./match/apply";
export { playMatch, engineFor, type EngineMode, type PlayedMatch } from "./match/play";
export { migrateWorld } from "./world/migrations";
export {
  newGame, openGame, advanceDay, advanceDays, advanceSeasons, liveReport, liveIntervene, finishLive, type Game,
  type AdvanceOptions, type LiveSession,
} from "./engine/game";
export { runScenario, ScenarioRecorder, type Scenario, type ScenarioStep, type ScenarioRun } from "./engine/scenario";
export { playerView, clubSummary, displayName, playerName, type PlayerView, type ClubSummary } from "./views/player";
export * from "./views/game";
export * from "./views/contract";
export { playerDevelopmentView, type PlayerDevelopmentView } from "./views/development";
export { monthlyRetirementCheck, retirementChance, retireNow } from "./development/retirement";
export * from "./types/social";
export { takeCharge, dailySocial, afterMatch } from "./social";
export { weeklySocial, initDressingRoom, louvain, recomputeStructure, squadPlayers, performance, participation, statusRank } from "./social/graph";
export { dailyEgo, EGO_DYNAMICS, symbolicOverlap, relieve, type EgoDynamic, type Trigger } from "./social/ego";
export { makeCommitment, reviewCommitments, measure, liveCommitments } from "./social/commitments";
export { talk, talkChance, managerAuthority, minutesDemand, type TalkArgs, type TalkResult } from "./social/talk";
export { teamMeeting, styleSuit, clubStanding, type MeetingArgs } from "./social/meeting";
export { fitOf, type FitBreakdown } from "./social/fit";
export { remember, salience, halfLife, valence, pairKey, trustOf, managerOf, notify } from "./social/store";
export * from "./views/social";
export * from "./views/career";
export * from "./views/decisions";
export * from "./views/economy";
export * from "./views/analytics";
export * from "./views/compare";
export * from "./views/awards";
export { leagueCoefficients } from "./media/awards";
export { marketValue } from "./player/value";
export * from "./config/market";
export * from "./config/economy";
export * from "./config/currency";
export { expectedBonusValue, type RenewalAnswer } from "./economy/renewal";
// ── Medios, redes y disciplina (Fase 5) ──
export * from "./types/media";
export { emptyMedia, subjectKey } from "./media/state";
export { afterMatchMedia, dailyMedia } from "./media";
export { activeNarratives, feedNarrative } from "./media/narratives";
export { journalistsOf, ensureJournalistsFor } from "./media/journalists";
export { assistantIntent, canAsk, directivesOf, forbiddenBy } from "./media/press";
export { findControversies, refereeMemory } from "./media/referees";
export * from "./views/media";
export { marketFunnel, needsOf, askingPrice, wageDemand, windowOf } from "./economy/market";
export * from "./types/economy";
