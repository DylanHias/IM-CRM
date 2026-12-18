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

/**
 * The entries of a Dynamics request that differ from the request for at least one of `versions`: what Dynamics may
 * hold now. Without versions nothing is known about that, and all entries are returned.
 */
export function onlyChanges(body: Record<string, unknown>, versions: Record<string, unknown>[]): Record<string, unknown> {
  if (versions.length === 0) return body;
  return Object.fromEntries(
    Object.entries(body).filter(([key, value]) =>
      versions.some((version) => {
        if (value === false && version[key] == null) return false; // the app shows an unset yes/no as "no"
        return comparable(value) !== comparable(version[key]);
      }),
    ),
  );
}

/** The push failed and certainly changed nothing in Dynamics. After any other error that is unknown. */
export class NotAppliedError extends Error {}

/** The error for a refused request. A server error or timeout can come after the change was made. */
export function pushError(status: number, message: string): Error {
  return status >= 400 && status < 500 && status !== 408 ? new NotAppliedError(message) : new Error(message);
}
