// Pruebas de arquitectura de la 6C.1 (Arquitectura v2.1, §16): registros (V-REG), contratos
// provisionales caducados (V-PROV). Los manifiestos (V-MAN) están en `manifests.test.ts`.

import { describe, expect, it } from "vitest";
import { hasKey } from "@tf/i18n";
import { ACTION_TARGET } from "../src/commands";
import { EVENT_REGISTRY } from "../src/events/registry";
import { SUBSCRIPTIONS, checkSubscriptions } from "../src/events/subscriptions";
import { PHASES, RULE_KEYS, SYSTEMS } from "../src/events/types";

// El núcleo compila sin tipos de Node: firmas mínimas para leer el repositorio.
type Fs = { readFileSync(p: string, enc: "utf8"): string; readdirSync(p: string, o: { recursive: true }): string[] };
const fs = (await import("node:fs" as string)) as Fs;
const root = `${(import.meta as unknown as { dirname: string }).dirname}/../../../`;
const sources = (dir: string) =>
  fs.readdirSync(root + dir, { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => ({ file: `${dir}/${f}`, text: fs.readFileSync(`${root}${dir}/${f}`, "utf8") }));

describe("V-REG: registros", () => {
  it("cada tipo de hecho tiene un dueño, una fase y una versión válidos", () => {
    for (const [type, spec] of Object.entries(EVENT_REGISTRY)) {
      expect(SYSTEMS, type).toContain(spec.source);
      expect(PHASES, type).toContain(spec.phase);
      expect(spec.phase, type).not.toBe("unscheduled");
      expect(Number.isInteger(spec.v) && spec.v >= 1, type).toBe(true);
    }
  });

  it("todo tipo que el núcleo emite está registrado", () => {
    const emitted = new Set<string>();
    for (const { text } of sources("packages/core/src")) {
      for (const m of text.matchAll(/\b(?:emit|pushEvent)\(\s*world\s*,\s*"([^"]+)"/g)) emitted.add(m[1]!);
    }
    expect(emitted.size).toBeGreaterThan(40);
    for (const t of emitted) expect(Object.keys(EVENT_REGISTRY), t).toContain(t);
  });

  it("cada acción del jugador tiene un sistema que la resuelve", () => {
    for (const [action, system] of Object.entries(ACTION_TARGET)) expect(SYSTEMS, action).toContain(system);
  });

  it("todo motivo de rechazo (`error.*`) que el núcleo devuelve tiene texto en los cinco idiomas", () => {
    const reasons = new Set<string>();
    for (const { text } of sources("packages/core/src")) for (const m of text.matchAll(/"(error\.[A-Za-z]+)"/g)) reasons.add(m[1]!);
    expect(reasons.size).toBeGreaterThan(20);
    const missing = [...reasons].filter((k) => !hasKey(k)).sort();
    expect(missing).toEqual([]);
  });

  it("toda regla citada en el bucle está registrada y el orden de fases y sistemas no tiene repetidos", () => {
    const cited = new Set<string>();
    for (const { text } of sources("packages/core/src")) for (const m of text.matchAll(/rule(?:\(|: )"([a-zA-Z]+\.[a-zA-Z]+)"/g)) cited.add(m[1]!);
    expect(cited.size).toBeGreaterThan(5);
    for (const r of cited) expect(Object.keys(RULE_KEYS), r).toContain(r);
    expect(new Set(PHASES).size).toBe(PHASES.length);
    expect(new Set(SYSTEMS).size).toBe(SYSTEMS.length);
  });

  it("las suscripciones del juego pasan su registro", () => {
    expect(() => checkSubscriptions(SUBSCRIPTIONS)).not.toThrow();
  });
});

/** Fases cerradas según el registro de cambios (`## Fase X — …`). */
function closedPhases(changelog: string): string[] {
  return [...changelog.matchAll(/^## Fase ([0-9A-Za-z.]+) —/gm)].map((m) => m[1]!);
}
/** Marcas `@provisional("X")` en el código. */
function provisionalMarks(files: { file: string; text: string }[]): { file: string; phase: string }[] {
  return files.flatMap(({ file, text }) => [...text.matchAll(/@provisional\("([^"]+)"\)/g)].map((m) => ({ file, phase: m[1]! })));
}

describe("V-PROV: contratos provisionales", () => {
  it("el detector encuentra marcas y fases cerradas (prueba del propio detector)", () => {
    expect(closedPhases("## Fase 6C.1 — Hechos\n## Fase 5 — Medios\n### Fase 9 — no")).toEqual(["6C.1", "5"]);
    expect(provisionalMarks([{ file: "x.ts", text: '/** @provisional("6D.1") */' }])).toEqual([{ file: "x.ts", phase: "6D.1" }]);
  });

  it("ninguna marca @provisional sobrevive al cierre de su fase", () => {
    const closed = new Set(closedPhases(fs.readFileSync(`${root}docs/CHANGELOG.md`, "utf8")));
    const files = ["packages/core/src", "packages/data/src", "packages/i18n/src", "apps/web/src", "tools/sim/src"].flatMap(sources);
    const stale = provisionalMarks(files).filter((m) => closed.has(m.phase));
    expect(stale).toEqual([]);
  });
});
