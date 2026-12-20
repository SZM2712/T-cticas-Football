// Serialización canónica de valores JSON (subconjunto de RFC 8785, JCS) para las huellas de
// parámetros (`paramsHash`). Mismo valor lógico → mismos bytes, sea cual sea el orden en que se
// insertaron las claves. La 6C.2 la amplía a los bloques del guardado con sus vectores de prueba.
//
// Reglas:
// - Objetos: claves ordenadas por unidades UTF-16 (el orden por defecto de JS, el de RFC 8785).
//   Las propiedades `undefined` se omiten, como en JSON.stringify.
// - Números: la forma de ECMAScript (Number::toString), que es la de RFC 8785. NaN e ±Infinity
//   no son JSON: error. −0 se escribe 0.
// - Strings: escapado de JSON.stringify (el mismo que exige RFC 8785).
// - Arrays: `undefined`, funciones o símbolos dentro de un array son un error (JSON los cambiaría
//   por null en silencio y dos valores distintos darían la misma huella).

import { sha256 } from "./sha256";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json | undefined };

export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError("canonicalJson: número no finito");
      return Object.is(value, -0) ? "0" : String(value);
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((v) => {
          if (v === undefined || typeof v === "function" || typeof v === "symbol") throw new TypeError("canonicalJson: valor no JSON en un array");
          return canonicalJson(v);
        }).join(",")}]`;
      }
      const proto = Object.getPrototypeOf(value) as unknown;
      if (proto !== Object.prototype && proto !== null) throw new TypeError("canonicalJson: solo objetos planos");
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
    }
    default:
      throw new TypeError(`canonicalJson: tipo no serializable (${typeof value})`);
  }
}

/** Huella SHA-256 (hex) de la serialización canónica de un valor JSON. */
export function hashJson(value: unknown): string {
  return sha256(canonicalJson(value));
}
