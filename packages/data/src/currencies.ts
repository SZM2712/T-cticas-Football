// Moneda oficial de cada nación (ISO 4217). Dato público: qué país usa qué moneda.
// Cada liga paga y cobra en la moneda de su país; el núcleo guarda los importes en euros como
// unidad de cuenta y la UI los muestra en la moneda de la liga del club (ver core/config/currency).

export const NATION_CURRENCY: Readonly<Record<string, string>> = {
  // Europa
  "GB-ENG": "GBP", "GB-SCT": "GBP", "GB-WLS": "GBP", "GB-NIR": "GBP", GI: "GIP",
  ES: "EUR", IT: "EUR", DE: "EUR", FR: "EUR", PT: "EUR", NL: "EUR", BE: "EUR", HR: "EUR", AT: "EUR", IE: "EUR",
  SK: "EUR", SI: "EUR", GR: "EUR", FI: "EUR", LU: "EUR", CY: "EUR", EE: "EUR", LV: "EUR", LT: "EUR", MT: "EUR",
  AD: "EUR", SM: "EUR", ME: "EUR", XK: "EUR", BG: "EUR",
  CH: "CHF", LI: "CHF", DK: "DKK", FO: "DKK", SE: "SEK", NO: "NOK", IS: "ISK", PL: "PLN", CZ: "CZK", HU: "HUF",
  RO: "RON", RS: "RSD", BA: "BAM", AL: "ALL", MK: "MKD", UA: "UAH", TR: "TRY", GE: "GEL", RU: "RUB", IL: "ILS",
  BY: "BYN", AM: "AMD", AZ: "AZN", KZ: "KZT", MD: "MDL",
  // Sudamérica
  AR: "ARS", BR: "BRL", UY: "UYU", CO: "COP", EC: "USD", PY: "PYG", CL: "CLP", PE: "PEN", VE: "VES", BO: "BOB",
  // Norte, Centroamérica y Caribe
  MX: "MXN", US: "USD", CA: "CAD", CR: "CRC", PA: "USD", JM: "JMD", HN: "HNL", SV: "USD", GT: "GTQ", HT: "HTG",
  TT: "TTD", CW: "XCG", NI: "NIO", SR: "SRD",
  // África
  MA: "MAD", SN: "XOF", NG: "NGN", EG: "EGP", CI: "XOF", DZ: "DZD", CM: "XAF", TN: "TND", GH: "GHS", ML: "XOF",
  ZA: "ZAR", BF: "XOF", CD: "CDF", GN: "GNF", CV: "CVE", GA: "XAF", ZM: "ZMW", AO: "AOA", UG: "UGX", BJ: "XOF",
  KE: "KES", TZ: "TZS", GM: "GMD", GW: "XOF", ZW: "ZWG", MZ: "MZN", TG: "XOF", GQ: "XAF",
  // Asia y Oceanía
  JP: "JPY", KR: "KRW", IR: "IRR", AU: "AUD", SA: "SAR", QA: "QAR", IQ: "IQD", AE: "AED", UZ: "UZS", JO: "JOD",
  OM: "OMR", CN: "CNY", BH: "BHD", SY: "SYP", PS: "ILS", TH: "THB", VN: "VND", ID: "IDR", NZ: "NZD", FJ: "FJD",
  NC: "XPF", PF: "XPF", SB: "SBD", PG: "PGK",
};
