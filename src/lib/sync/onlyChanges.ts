/**
 * Numbers lose their last digits in the stored copy (SQLite writes 15), and the edit forms drop seconds and
 * write ".000Z", so neither of those is a change.
 */
const comparable = (value: unknown): string | undefined =>
  JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'number') return Number(v.toPrecision(15));
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(v)) return v.slice(0, 16);
    return v;
  });

/** The entries of a Dynamics request that differ from the request for the last synced version of the record. */
export function onlyChanges(body: Record<string, unknown>, base: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(body).filter(([key, value]) => {
      if (value === false && base[key] == null) return false; // the app shows an unset yes/no as "no"
      return comparable(value) !== comparable(base[key]);
    }),
  );
}
