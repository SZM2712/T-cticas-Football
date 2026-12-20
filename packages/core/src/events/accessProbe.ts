// Sonda de accesos para comprobar los manifiestos (Arquitectura v2.1, §11 "Manifiestos que
// reflejan dependencias efectivas", V-MAN). Envuelve el mundo en un proxy que apunta qué partes
// del estado (claves de primer nivel de `World`) lee y escribe cada paso del día.
//
// Solo para tests y la simulación de balance: en el juego los manifiestos son objetos planos y
// el mundo no lleva proxy. Los proxies anidados se guardan por objeto, así que la identidad se
// conserva (dos lecturas del mismo jugador devuelven el mismo objeto).

import type { World } from "../types/domain";
import { currentCause } from "./log";

/** Quién accede: la regla del paso, `fixture` (un partido), `command:<acción>` o `loop` (el bucle). */
export type Accessor = string;
export type WorldKey = keyof World & string;

export interface AccessLog {
  reads: Record<Accessor, Set<WorldKey>>;
  writes: Record<Accessor, Set<WorldKey>>;
}

export interface Probe {
  world: World;
  log: AccessLog;
}

/**
 * Devuelve un mundo envuelto: úsalo en lugar del original (`openGame(probe.world)`). Todo lo
 * que corre con él pasa por el proxy, también los WeakMap del planificador, que lo usan de clave.
 */
export function probeWorld(target: World): Probe {
  const log: AccessLog = { reads: {}, writes: {} };
  const proxies = new WeakMap<object, object>();
  const who = (): Accessor => {
    const c = currentCause(root);
    if (!c) return "loop";
    if (c.kind === "rule") return c.rule;
    if (c.kind === "schedule") return c.slot.split(":")[0]!;
    if (c.kind === "request") return `command:${target.ledger.requests[c.id]?.action ?? "?"}`;
    return "event";
  };
  const note = (kind: "reads" | "writes", key: WorldKey) => {
    const w = who();
    (log[kind][w] ??= new Set()).add(key);
  };

  const wrap = <T extends object>(obj: T, key: WorldKey): T => {
    const cached = proxies.get(obj);
    if (cached) return cached as T;
    const p = new Proxy(obj, {
      get(t, prop, recv) {
        const v = Reflect.get(t, prop, recv) as unknown;
        return v !== null && typeof v === "object" ? wrap(v as object, key) : v;
      },
      set(t, prop, value, recv) {
        note("writes", key);
        return Reflect.set(t, prop, value, recv);
      },
      deleteProperty(t, prop) {
        note("writes", key);
        return Reflect.deleteProperty(t, prop);
      },
    });
    proxies.set(obj, p);
    return p as T;
  };

  // `who` lo usa solo al llamarse, ya con `root` creado.
  const root: World = new Proxy(target, {
    get(t, prop, recv) {
      const v = Reflect.get(t, prop, recv) as unknown;
      if (typeof prop !== "string") return v;
      note("reads", prop as WorldKey);
      return v !== null && typeof v === "object" ? wrap(v as object, prop as WorldKey) : v;
    },
    set(t, prop, value, recv) {
      if (typeof prop === "string") note("writes", prop as WorldKey);
      return Reflect.set(t, prop, value, recv);
    },
  });
  return { world: root, log };
}
