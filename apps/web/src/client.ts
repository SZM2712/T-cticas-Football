// Cliente RPC del Worker del juego.

import type { Api, Method, Request, Response } from "./protocol";

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
let next = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

worker.onmessage = (e: MessageEvent<Response>) => {
  const p = pending.get(e.data.id);
  if (!p) return;
  pending.delete(e.data.id);
  if (e.data.ok) p.resolve(e.data.data);
  else p.reject(new Error(e.data.error));
};

/**
 * Tokens de las órdenes en vuelo, por contenido. Un doble clic manda la misma orden antes de que
 * llegue la respuesta: lleva el mismo token y el Worker la aplica una sola vez. Cuando llega la
 * respuesta, la misma orden vuelve a ser una intención nueva (felicitar dos veces es legítimo).
 */
const inFlight = new Map<string, { token: string; count: number }>();

type CommandArgs = Omit<Parameters<Api["command"]>[0], "clientToken">;
export type CallArgs<M extends Method> = M extends "command" ? CommandArgs : Parameters<Api[M]>[0];

export function call<M extends Method>(method: M, args: CallArgs<M>): Promise<Awaited<ReturnType<Api[M]>>> {
  if (method !== "command") return send(method, args as Parameters<Api[M]>[0]);
  const key = JSON.stringify((args as CommandArgs).cmd);
  const slot = inFlight.get(key) ?? { token: crypto.randomUUID(), count: 0 };
  slot.count++;
  inFlight.set(key, slot);
  const release = () => {
    if (--slot.count === 0) inFlight.delete(key);
  };
  const p = send(method, { ...(args as CommandArgs), clientToken: slot.token } as Parameters<Api[M]>[0]);
  p.then(release, release);
  return p;
}

function send<M extends Method>(method: M, args: Parameters<Api[M]>[0]): Promise<Awaited<ReturnType<Api[M]>>> {
  const id = next++;
  const req: Request<M> = { id, method, args };
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker.postMessage(req);
  });
}

// Depuración: permite llamar al Worker desde la consola del navegador (y desde Playwright).
(globalThis as unknown as { tf: typeof call }).tf = call;
