const memoryFallback = new Map<string, string>();
let warnedOnce = false;

function warnFallbackOnce(err: unknown): void {
  if (warnedOnce) {
    return;
  }
  warnedOnce = true;
  try {
    console.warn(
      '[Storage] localStorage unavailable (cross-origin iframe or blocked cookies); using in-memory fallback.',
      err
    );
  } catch {
    // Ignore console errors
  }
}

export function safeGetItem(key: string): string | null {
  try {
    const val = window.localStorage.getItem(key);
    if (val !== null) {
      memoryFallback.set(key, val);
      return val;
    }
    return memoryFallback.get(key) ?? null;
  } catch (err) {
    warnFallbackOnce(err);
    return memoryFallback.get(key) ?? null;
  }
}

export function safeSetItem(key: string, value: string): void {
  memoryFallback.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch (err) {
    warnFallbackOnce(err);
  }
}

export function safeRemoveItem(key: string): void {
  memoryFallback.delete(key);
  try {
    window.localStorage.removeItem(key);
  } catch (err) {
    warnFallbackOnce(err);
  }
}

export function loadNumber(key: string, fallback: number): number {
  const raw = safeGetItem(key);
  if (raw === null || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadBool(key: string, fallback: boolean): boolean {
  const raw = safeGetItem(key);
  if (raw === null) {
    return fallback;
  }
  if (raw === '1' || raw === 'true') {
    return true;
  }
  if (raw === '0' || raw === 'false') {
    return false;
  }
  return fallback;
}
