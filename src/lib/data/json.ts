/**
 * Central safe JSON parsing for stored setting values. A corrupt or
 * hand-edited stored value must never surface a raw SyntaxError to the
 * page: callers get null and apply their own fallback / plain error.
 */
export function parseStoredJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}
