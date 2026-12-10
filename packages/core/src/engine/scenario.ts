// Reproducción de escenarios (Fase 6A, §11.8): una semilla, un motor y una lista de comandos con
// su día. Reproducirlo da siempre el mismo mundo (mismo hash): sirve para reproducir un error,
// comparar dos versiones del balance con las mismas decisiones y fijar casos en los tests.

import { applyCommand, type Command, type CommandResult } from "../commands";
import type { GenerateOptions } from "../gen/world";
import type { ManagerId } from "../types/social";
import { hashValue } from "../world/hash";
import type { EngineMode } from "../match/play";
import { advanceDay, newGame, type Game } from "./game";

export interface ScenarioStep {
  /** Días desde el inicio del mundo en que se aplica (antes de avanzar ese día). */
  day: number;
  cmd: Command;
  by?: ManagerId;
}

export interface Scenario {
  world: GenerateOptions;
  engine?: EngineMode;
  steps: ScenarioStep[];
  /** Días desde el inicio del mundo hasta los que se simula. */
  until: number;
}

export interface ScenarioRun {
  game: Game;
  results: { step: number; day: number; result: CommandResult }[];
  hash: string;
}

/** Reproduce un escenario de principio a fin. */
export function runScenario(s: Scenario, onDay?: (game: Game) => void): ScenarioRun {
  const game = newGame(s.world, s.engine ?? "quick");
  const start = game.world.meta.today;
  const steps = s.steps.map((st, i) => ({ ...st, i })).sort((a, b) => a.day - b.day || a.i - b.i);
  const results: ScenarioRun["results"] = [];
  let next = 0;
  for (;;) {
    const offset = game.world.meta.today - start;
    while (next < steps.length && steps[next]!.day <= offset) {
      const st = steps[next++]!;
      results.push({ step: st.i, day: offset, result: applyCommand(game.world, st.cmd, st.by) });
    }
    if (offset >= s.until) break;
    advanceDay(game);
    onDay?.(game);
  }
  return { game, results, hash: hashValue(game.world) };
}

/** Grabadora: aplica comandos como siempre y los anota para reproducirlos después. */
export class ScenarioRecorder {
  readonly steps: ScenarioStep[] = [];
  constructor(private readonly game: Game, private readonly start = game.world.meta.today) {}

  apply(cmd: Command, by?: ManagerId): CommandResult {
    const step: ScenarioStep = { day: this.game.world.meta.today - this.start, cmd: JSON.parse(JSON.stringify(cmd)) as Command };
    if (by) step.by = by;
    this.steps.push(step);
    return applyCommand(this.game.world, cmd, by);
  }

  scenario(world: GenerateOptions, engine: EngineMode = "quick"): Scenario {
    return { world, engine, steps: [...this.steps], until: this.game.world.meta.today - this.start };
  }
}
