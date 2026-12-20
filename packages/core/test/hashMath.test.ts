// core/hash y math de la 6C.1: SHA-256 puro, JSON canónico, detExp y pesos enteros.
import { describe, expect, it } from "vitest";
import { canonicalJson, hashJson } from "../src/hash/canonical";
import { sha256, sha256Bytes, utf8 } from "../src/hash/sha256";
import { pickWeighted, quantizeWeights } from "../src/math/choice";
import { detExp } from "../src/math/detExp";
import { DECISION_N_MAX, DECISION_TAU_MIN, DECISION_U_LIM, DECISION_WEIGHT_SCALE } from "../src/config/decision";
import { Rng } from "../src/rng/rng";

// El núcleo compila sin tipos de Node (regla 2): el test usa node:crypto con una firma mínima
// propia para no meter `Buffer` ni `process` en el programa que también ve `src`.
type NodeHash = { update(b: Uint8Array | string, enc?: "utf8"): NodeHash; digest(enc: "hex"): string };
const { createHash } = (await import("node:crypto" as string)) as { createHash(alg: "sha256"): NodeHash };
const node = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

describe("SHA-256 (V-HASH-1, parte de Node)", () => {
  it("vectores del estándar", () => {
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("coincide con node:crypto en 1.000 bloques aleatorios (todas las longitudes de relleno)", () => {
    const rng = Rng.create(42);
    for (let i = 0; i < 1000; i++) {
      const bytes = Uint8Array.from({ length: i % 200 }, () => rng.int(0, 255));
      expect(sha256Bytes(bytes)).toBe(node(bytes));
    }
  });

  it("UTF-8 igual que el de Node, también fuera del plano básico", () => {
    for (const s of ["ñandú", "Zürich", "北京", "🙂⚽", "a\u0000b"]) {
      expect(hex(utf8(s))).toBe(hex(new Uint8Array(Array.from(unescape(encodeURIComponent(s)), (c) => c.charCodeAt(0)))));
      expect(sha256(s)).toBe(node(s));
    }
    expect(() => utf8("\ud800")).toThrow();
  });
});

describe("JSON canónico", () => {
  it("el orden de inserción de las claves no cambia la huella", () => {
    expect(canonicalJson({ b: 1, a: [true, null, "x"], c: { z: 0, y: -0 } })).toBe('{"a":[true,null,"x"],"b":1,"c":{"y":0,"z":0}}');
    expect(hashJson({ x: 1, y: 2 })).toBe(hashJson({ y: 2, x: 1 }));
  });
  it("números en la forma de ECMAScript y claves por unidades UTF-16", () => {
    expect(canonicalJson([1e21, 1e-7, 0.1, 123.456, 2 ** 53])).toBe("[1e+21,1e-7,0.1,123.456,9007199254740992]");
    expect(canonicalJson({ "é": 1, z: 2, "€": 3 })).toBe('{"z":2,"é":1,"€":3}');
  });
  it("rechaza lo que JSON cambiaría en silencio", () => {
    expect(() => canonicalJson(NaN)).toThrow();
    expect(() => canonicalJson([undefined])).toThrow();
    expect(() => canonicalJson(new Date(0))).toThrow();
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
  });
});

describe("detExp (V-DEC-7, parte de Node)", () => {
  it("error relativo ≤ 1e-12 frente a Math.exp en 200.000 entradas", () => {
    const rng = Rng.create(7);
    let worst = 0;
    for (let i = 0; i < 200_000; i++) {
      // La mitad en el rango de las decisiones [−6, 0]; el resto en todo el dominio.
      const x = i % 2 ? -6 * rng.float() : -700 + 1400 * rng.float();
      const rel = Math.abs(detExp(x) - Math.exp(x)) / Math.exp(x);
      if (rel > worst) worst = rel;
    }
    expect(worst).toBeLessThanOrEqual(1e-12);
  });
  it("valores exactos donde deben serlo y dominio acotado", () => {
    expect(detExp(0)).toBe(1);
    expect(Math.abs(detExp(1) - Math.E) / Math.E).toBeLessThan(1e-15);
    expect(() => detExp(710)).toThrow();
    expect(() => detExp(Number.NaN)).toThrow();
  });
});

describe("pesos enteros (V-DEC-1, parte de biblioteca)", () => {
  const S = DECISION_WEIGHT_SCALE;
  it("con 32 opciones y utilidades extremas: Σ = 2^24 y toda opción ≥ 1 (suelo ≈ 1,03e-4)", () => {
    const opts = Array.from({ length: DECISION_N_MAX }, (_, i) => ({ key: `o${String(i).padStart(2, "0")}`, utility: i === 0 ? DECISION_U_LIM : -DECISION_U_LIM }));
    const w = quantizeWeights(opts, DECISION_TAU_MIN);
    expect(w.reduce((s, o) => s + o.weight, 0)).toBe(S);
    for (const o of w.slice(1)) expect(o.weight / S).toBeGreaterThanOrEqual(1e-4);
  });
  it("utilidades iguales: pesos casi iguales; el residuo va a las primeras claves", () => {
    const w = quantizeWeights([{ key: "c", utility: 0 }, { key: "a", utility: 0 }, { key: "b", utility: 0 }], 1);
    expect(w.map((o) => o.key)).toEqual(["a", "b", "c"]);
    expect(w.map((o) => o.weight)).toEqual([5592406, 5592405, 5592405]);
  });
  it("el orden de entrada no cambia nada", () => {
    const a = quantizeWeights([{ key: "x", utility: 0.3 }, { key: "y", utility: -0.2 }, { key: "z", utility: 0.9 }], 0.7);
    const b = quantizeWeights([{ key: "z", utility: 0.9 }, { key: "x", utility: 0.3 }, { key: "y", utility: -0.2 }], 0.7);
    expect(b).toEqual(a);
  });
  it("rechaza lo que el registro no admite", () => {
    expect(() => quantizeWeights(Array.from({ length: 33 }, (_, i) => ({ key: `k${i}`, utility: 0 })), 1)).toThrow();
    expect(() => quantizeWeights([{ key: "a", utility: 1.5 }], 1)).toThrow();
    expect(() => quantizeWeights([{ key: "a", utility: 0 }, { key: "a", utility: 0 }], 1)).toThrow();
    expect(() => quantizeWeights([{ key: "a", utility: 0 }], 0.1)).toThrow();
  });
  it("el sorteo recorre los pesos en orden de clave", () => {
    const w = [{ key: "a", weight: 10 }, { key: "b", weight: S - 10 }];
    expect(pickWeighted(w, 0)).toBe("a");
    expect(pickWeighted(w, 9)).toBe("a");
    expect(pickWeighted(w, 10)).toBe("b");
    expect(() => pickWeighted(w, S)).toThrow();
  });
});
