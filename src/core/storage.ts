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

export interface RunCheckpoint {
  wave: number;
  score: number;
}

export interface RunProgress {
  activeWave: number;
  checkpoints: RunCheckpoint[];
  reachedWaves: number[];
  runScore: number;
  pendingMilestoneBreak: boolean;
}

export function createDefaultRunProgress(): RunProgress {
  return {
    activeWave: 1,
    checkpoints: [{ wave: 1, score: 0 }],
    reachedWaves: [1],
    runScore: 0,
    pendingMilestoneBreak: false,
  };
}

export function loadRunProgress(key: string): RunProgress {
  const raw = safeGetItem(key);
  if (raw === null || raw.trim() === '') {
    return createDefaultRunProgress();
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return createDefaultRunProgress();
    }
    const obj = parsed as Record<string, unknown>;
    const rawCheckpoints: unknown[] = Array.isArray(obj['checkpoints'])
      ? (obj['checkpoints'] as unknown[])
      : [];
    const rawReached: unknown[] = Array.isArray(obj['reachedWaves'])
      ? (obj['reachedWaves'] as unknown[])
      : [];

    const byWave = new Map<number, number>();
    for (let i = 0; i < rawCheckpoints.length; i++) {
      const entry: unknown = rawCheckpoints[i];
      if (typeof entry !== 'object' || entry === null) {
        continue;
      }
      const rec = entry as Record<string, unknown>;
      const w = rec['wave'];
      const s = rec['score'];
      if (
        typeof w === 'number' &&
        Number.isFinite(w) &&
        w >= 1 &&
        typeof s === 'number' &&
        Number.isFinite(s) &&
        s >= 0
      ) {
        byWave.set(Math.floor(w), Math.floor(s));
      }
    }

    for (let i = 0; i < rawReached.length; i++) {
      const w: unknown = rawReached[i];
      if (typeof w === 'number' && Number.isFinite(w) && w >= 1) {
        const fw = Math.floor(w);
        if (!byWave.has(fw)) {
          byWave.set(fw, 0);
        }
      }
    }

    if (!byWave.has(1)) {
      byWave.set(1, 0);
    }

    const checkpoints: RunCheckpoint[] = Array.from(byWave.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([wave, score]) => ({ wave, score }));

    const rawActive = obj['activeWave'];
    const parsedActive =
      typeof rawActive === 'number' && Number.isFinite(rawActive) && rawActive >= 1
        ? Math.floor(rawActive)
        : checkpoints[checkpoints.length - 1]!.wave;
    const activeWave = byWave.has(parsedActive)
      ? parsedActive
      : checkpoints[checkpoints.length - 1]!.wave;

    const pendingMilestoneBreak =
      typeof obj['pendingMilestoneBreak'] === 'boolean'
        ? obj['pendingMilestoneBreak']
        : false;

    const rawScore = obj['runScore'];
    const runScore =
      typeof rawScore === 'number' && Number.isFinite(rawScore) && rawScore >= 0
        ? Math.floor(rawScore)
        : 0;
    const reachedWaves = checkpoints.map((cp) => cp.wave);

    return {
      activeWave,
      checkpoints,
      reachedWaves,
      runScore,
      pendingMilestoneBreak,
    };
  } catch {
    return createDefaultRunProgress();
  }
}

export function saveRunProgress(key: string, progress: RunProgress): void {
  try {
    progress.reachedWaves = progress.checkpoints.map((cp) => cp.wave);
    safeSetItem(key, JSON.stringify(progress));
  } catch {
    // Ignore serialization errors
  }
}

export function clearRunProgress(key: string): void {
  safeRemoveItem(key);
}
