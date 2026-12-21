// Formatos de la UI (solo presentación).

/**
 * Moneda en la que se muestran los importes: la de la liga del club del técnico. El núcleo guarda
 * euros (unidad de cuenta) y aquí se convierte al cambio de referencia.
 */
let display = { code: "EUR", perEur: 1 };

export function setDisplayCurrency(c: { code: string; perEur: number } | null | undefined): void {
  display = c ?? { code: "EUR", perEur: 1 };
}

/** Moneda en uso (para campos de entrada: lo que escribe el técnico va en esta moneda). */
export function displayCurrency(): { code: string; perEur: number } {
  return display;
}

/** Importe compacto en la moneda de la liga: "1,5 M €", "230 mil £". */
export function money(eur: number, locale: string, cur = display): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: cur.code, currencyDisplay: "narrowSymbol", notation: "compact", maximumFractionDigits: 1 }).format(eur * cur.perEur);
}

/** Importe completo (salarios, primas): "12.500 €". */
export function moneyFull(eur: number, locale: string, cur = display): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: cur.code, currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 }).format(eur * cur.perEur);
}

/** Fecha de un GameDay (días desde el 1/1/2000, UTC). Solo la UI usa Date. */
export function dateOfDay(day: number, locale: string): string {
  return new Date(Date.UTC(2000, 0, 1) + day * 86400000).toLocaleDateString(locale, { timeZone: "UTC" });
}
