// Monedas (diales). El núcleo guarda todo importe en euros como unidad de cuenta; cada liga usa la
// moneda de su país y la UI convierte al cambio de referencia. El tipo de cambio es fijo por ahora:
// un cambio diario (traspasos entre ligas al cambio del día) sería una fase posterior.

/** Unidades de cada moneda por 1 € (cambio de referencia del juego, aproximado). */
export const CURRENCY_PER_EUR: Readonly<Record<string, number>> = {
  EUR: 1, GBP: 0.85, GIP: 0.85, CHF: 0.94, DKK: 7.46, SEK: 11.2, NOK: 11.6, ISK: 145, PLN: 4.3, CZK: 25, HUF: 395,
  RON: 5, RSD: 117, BAM: 1.96, ALL: 98, MKD: 61.5, UAH: 45, TRY: 45, GEL: 3, RUB: 95, ILS: 4, BYN: 3.5, AMD: 430,
  AZN: 1.9, KZT: 560, MDL: 19.5,
  ARS: 1250, BRL: 6.2, UYU: 46, COP: 4500, USD: 1.1, PYG: 8500, CLP: 1050, PEN: 4.1, VES: 60, BOB: 7.6,
  MXN: 21, CAD: 1.55, CRC: 560, JMD: 175, HNL: 28.5, GTQ: 8.5, HTG: 145, TTD: 7.5, XCG: 1.98, NIO: 40.5, SRD: 40,
  MAD: 10.8, XOF: 655.96, XAF: 655.96, NGN: 1700, EGP: 55, DZD: 147, TND: 3.35, GHS: 16, ZAR: 20, CDF: 3100,
  GNF: 9500, CVE: 110.27, ZMW: 30, AOA: 1000, UGX: 4000, KES: 142, TZS: 2900, GMD: 78, ZWG: 30, MZN: 70,
  JPY: 165, KRW: 1500, IRR: 1_100_000, AUD: 1.65, SAR: 4.1, QAR: 4, IQD: 1440, AED: 4, UZS: 14000, JOD: 0.78,
  OMR: 0.42, CNY: 7.9, BHD: 0.41, SYP: 14000, THB: 37, VND: 28000, IDR: 18000, NZD: 1.85, FJD: 2.5, XPF: 119.33,
  SBD: 9.2, PGK: 4.4,
};

/** Moneda de las naciones sin dato (no debería pasar: hay test). */
export const DEFAULT_CURRENCY = "EUR";
