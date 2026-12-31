/** The stored value, or the fallback if there is none, it can't be read, or `valid` turns it down. Call it in the browser only. */
export function loadLocal<T>(key: string, fallback: T, valid: (value: unknown) => boolean = () => true): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const value: unknown = JSON.parse(raw);
    return valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

/** False when the browser refused, so you can say it wasn't saved. */
export function saveLocal(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function dropLocal(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage is blocked, so there was nothing to remove.
  }
}
