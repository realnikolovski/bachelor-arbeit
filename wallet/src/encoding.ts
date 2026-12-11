// Umrechnung der Credential-Attribute in die Zahlen, die das Circuit erwartet.

/** "1999-04-15" oder "2031-01-01T00:00:00Z" → 19990415 (UTC). */
export function dateToInt(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) throw new Error(`Ungültiges Datum: ${iso}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new Error(`Kein gültiges Kalenderdatum: ${iso}`);
  }
  return y * 10000 + mo * 100 + d;
}

/** Unix-Zeitstempel in Sekunden → JJJJMMTT (UTC), wie DateLib.sol. */
export function timestampToInt(seconds: number | bigint): number {
  return dateToInt(new Date(Number(seconds) * 1000).toISOString());
}

/**
 * ISO 3166-1 alpha-2 → numerisch. Die EUDI-PID speichert Länder als alpha-2,
 * das Circuit vergleicht numerische Codes.
 */
export const COUNTRY_NUMERIC: Readonly<Record<string, number>> = {
  // 27 EU-Mitgliedstaaten
  AT: 40, BE: 56, BG: 100, HR: 191, CY: 196, CZ: 203, DK: 208, EE: 233, FI: 246,
  FR: 250, DE: 276, GR: 300, HU: 348, IE: 372, IT: 380, LV: 428, LT: 440, LU: 442,
  MT: 470, NL: 528, PL: 616, PT: 620, RO: 642, SK: 703, SI: 705, ES: 724, SE: 752,
  // Auswahl von Nicht-EU-Staaten für Tests und Demo
  CH: 756, NO: 578, GB: 826, US: 840, IS: 352, LI: 438,
};

export const EU_MEMBERS: ReadonlySet<string> = new Set(Object.keys(COUNTRY_NUMERIC).slice(0, 27));

export function countryToNumeric(alpha2: string): number {
  const n = COUNTRY_NUMERIC[alpha2.toUpperCase()];
  if (n === undefined) throw new Error(`Unbekannter Ländercode: ${alpha2}`);
  return n;
}
