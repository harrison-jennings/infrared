const known = new Map<string, string>();

/**
 * The zone if this runtime's time zone data knows it, otherwise "UTC". The build checks each zone
 * against Node.js's data, but the Workers runtime has its own, which could lack a zone that is new
 * or renamed; Intl throws on a zone it doesn't know, and an email or page in UTC beats none.
 */
export function usableTimeZone(zone: string): string {
  let usable = known.get(zone);
  if (usable === undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      usable = zone;
    } catch {
      console.warn(JSON.stringify({ event: "time_zone_unknown", zone, using: "UTC" }));
      usable = "UTC";
    }
    known.set(zone, usable);
  }
  return usable;
}
