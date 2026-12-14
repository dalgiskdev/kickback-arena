import { CFG } from '../config';
import { TypedSignal } from '../core/events';
import { safeGetItem, safeSetItem } from '../core/storage';

export type CosmeticCategory = 'chassis' | 'trail' | 'crosshair';

export interface CosmeticSelection {
  chassis: string;
  trail: string;
  crosshair: string;
}

export interface PlayerStats {
  bestWave: number;
  bestCombo: number;
  totalKills: number;
  maxComboRun: number;
}

export interface CosmeticUnlockEvent {
  id: string;
  label: string;
  category: CosmeticCategory;
}

export type ChassisDef = (typeof CFG.cosmetics.chassis)[number];
export type TrailDef = (typeof CFG.cosmetics.trails)[number];
export type CrosshairDef = (typeof CFG.cosmetics.crosshairs)[number];

const DEFAULT_SELECTION: CosmeticSelection = {
  chassis: CFG.cosmetics.chassis[0].id,
  trail: CFG.cosmetics.trails[0].id,
  crosshair: CFG.cosmetics.crosshairs[0].id,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeParseJson(raw: string | null): unknown {
  if (raw === null || raw.trim() === '') {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function toSafeNonNegInt(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  return fallback;
}

export class CosmeticsManager {
  public readonly onUnlocked = new TypedSignal<CosmeticUnlockEvent>();
  public readonly onSelectionChanged = new TypedSignal<CosmeticSelection>();

  private readonly unlocks: Record<string, true> = {};
  private readonly selection: CosmeticSelection;
  private readonly stats: PlayerStats;

  public constructor() {
    this.ensureDefaultsUnlocked();
    this.loadUnlocks();
    this.stats = this.loadStats();
    this.selection = this.loadSelection();
    this.validateSelection();
  }

  public isUnlocked(id: string): boolean {
    return this.unlocks[id] === true;
  }

  public getSelection(): Readonly<CosmeticSelection> {
    return this.selection;
  }

  public getStats(): Readonly<PlayerStats> {
    return this.stats;
  }

  public getActiveChassis(): ChassisDef {
    for (let i = 0; i < CFG.cosmetics.chassis.length; i++) {
      const item = CFG.cosmetics.chassis[i]!;
      if (item.id === this.selection.chassis) {
        return item;
      }
    }
    return CFG.cosmetics.chassis[0];
  }

  public getActiveTrail(): TrailDef {
    for (let i = 0; i < CFG.cosmetics.trails.length; i++) {
      const item = CFG.cosmetics.trails[i]!;
      if (item.id === this.selection.trail) {
        return item;
      }
    }
    return CFG.cosmetics.trails[0];
  }

  public getActiveCrosshair(): CrosshairDef {
    for (let i = 0; i < CFG.cosmetics.crosshairs.length; i++) {
      const item = CFG.cosmetics.crosshairs[i]!;
      if (item.id === this.selection.crosshair) {
        return item;
      }
    }
    return CFG.cosmetics.crosshairs[0];
  }

  public select(category: CosmeticCategory, id: string): boolean {
    if (!this.isUnlocked(id)) {
      return false;
    }
    if (category === 'chassis') {
      if (this.selection.chassis === id) {
        return false;
      }
      this.selection.chassis = id;
    } else if (category === 'trail') {
      if (this.selection.trail === id) {
        return false;
      }
      this.selection.trail = id;
    } else {
      if (this.selection.crosshair === id) {
        return false;
      }
      this.selection.crosshair = id;
    }
    this.persistSelection();
    this.onSelectionChanged.emit(this.selection);
    return true;
  }

  public startNewRun(): void {
    this.stats.maxComboRun = 0;
    this.persistStats();
  }

  public recordKill(): void {
    this.stats.totalKills += 1;
    this.persistStats();
  }

  public recordWaveReached(wave: number): void {
    if (wave > this.stats.bestWave) {
      this.stats.bestWave = wave;
      this.persistStats();
    }
    this.evaluateWaveUnlocks(wave);
  }

  public recordChain(chain: number): void {
    let changed = false;
    if (chain > this.stats.maxComboRun) {
      this.stats.maxComboRun = chain;
      changed = true;
    }
    if (chain > this.stats.bestCombo) {
      this.stats.bestCombo = chain;
      changed = true;
    }
    if (changed) {
      this.persistStats();
    }
    this.evaluateChainUnlocks(chain);
  }

  public recordRailgunBeamKills(killsInBeam: number): void {
    if (killsInBeam <= 0) {
      return;
    }
    for (let i = 0; i < CFG.cosmetics.chassis.length; i++) {
      const item = CFG.cosmetics.chassis[i]!;
      if (item.rule.kind === 'railgun_multi' && killsInBeam >= item.rule.value) {
        this.grantUnlock(item.id, item.label, 'chassis');
      }
    }
  }

  private evaluateWaveUnlocks(wave: number): void {
    for (let i = 0; i < CFG.cosmetics.chassis.length; i++) {
      const item = CFG.cosmetics.chassis[i]!;
      if (item.rule.kind === 'wave' && wave >= item.rule.value) {
        this.grantUnlock(item.id, item.label, 'chassis');
      }
    }
    for (let i = 0; i < CFG.cosmetics.trails.length; i++) {
      const item = CFG.cosmetics.trails[i]!;
      if (item.rule.kind === 'wave' && wave >= item.rule.value) {
        this.grantUnlock(item.id, item.label, 'trail');
      }
    }
    for (let i = 0; i < CFG.cosmetics.crosshairs.length; i++) {
      const item = CFG.cosmetics.crosshairs[i]!;
      if (item.rule.kind === 'wave' && wave >= item.rule.value) {
        this.grantUnlock(item.id, item.label, 'crosshair');
      }
    }
  }

  private evaluateChainUnlocks(chain: number): void {
    for (let i = 0; i < CFG.cosmetics.chassis.length; i++) {
      const item = CFG.cosmetics.chassis[i]!;
      if (item.rule.kind === 'chain' && chain >= item.rule.value) {
        this.grantUnlock(item.id, item.label, 'chassis');
      }
    }
  }

  private grantUnlock(
    id: string,
    label: string,
    category: CosmeticCategory
  ): void {
    if (this.unlocks[id] === true) {
      return;
    }
    this.unlocks[id] = true;
    this.persistUnlocks();
    this.onUnlocked.emit({ id, label, category });
  }

  private ensureDefaultsUnlocked(): void {
    for (let i = 0; i < CFG.cosmetics.chassis.length; i++) {
      const item = CFG.cosmetics.chassis[i]!;
      if (item.rule.kind === 'default') {
        this.unlocks[item.id] = true;
      }
    }
    for (let i = 0; i < CFG.cosmetics.trails.length; i++) {
      const item = CFG.cosmetics.trails[i]!;
      if (item.rule.kind === 'default') {
        this.unlocks[item.id] = true;
      }
    }
    for (let i = 0; i < CFG.cosmetics.crosshairs.length; i++) {
      const item = CFG.cosmetics.crosshairs[i]!;
      if (item.rule.kind === 'default') {
        this.unlocks[item.id] = true;
      }
    }
  }

  private loadUnlocks(): void {
    const parsed = safeParseJson(safeGetItem(CFG.storage.unlocksKey));
    if (!isRecord(parsed)) {
      return;
    }
    for (const [key, val] of Object.entries(parsed)) {
      if (val === true) {
        this.unlocks[key] = true;
      }
    }
  }

  private loadSelection(): CosmeticSelection {
    const parsed = safeParseJson(safeGetItem(CFG.storage.selectionKey));
    if (!isRecord(parsed)) {
      return { ...DEFAULT_SELECTION };
    }
    return {
      chassis:
        typeof parsed.chassis === 'string'
          ? parsed.chassis
          : DEFAULT_SELECTION.chassis,
      trail:
        typeof parsed.trail === 'string' ? parsed.trail : DEFAULT_SELECTION.trail,
      crosshair:
        typeof parsed.crosshair === 'string'
          ? parsed.crosshair
          : DEFAULT_SELECTION.crosshair,
    };
  }

  private loadStats(): PlayerStats {
    const parsed = safeParseJson(safeGetItem(CFG.storage.statsKey));
    if (!isRecord(parsed)) {
      return { bestWave: 0, bestCombo: 0, totalKills: 0, maxComboRun: 0 };
    }
    return {
      bestWave: toSafeNonNegInt(parsed.bestWave, 0),
      bestCombo: toSafeNonNegInt(parsed.bestCombo, 0),
      totalKills: toSafeNonNegInt(parsed.totalKills, 0),
      maxComboRun: toSafeNonNegInt(parsed.maxComboRun, 0),
    };
  }

  private validateSelection(): void {
    if (!this.isUnlocked(this.selection.chassis)) {
      this.selection.chassis = DEFAULT_SELECTION.chassis;
    }
    if (!this.isUnlocked(this.selection.trail)) {
      this.selection.trail = DEFAULT_SELECTION.trail;
    }
    if (!this.isUnlocked(this.selection.crosshair)) {
      this.selection.crosshair = DEFAULT_SELECTION.crosshair;
    }
  }

  private persistUnlocks(): void {
    try {
      safeSetItem(CFG.storage.unlocksKey, JSON.stringify(this.unlocks));
    } catch {
      // Ignore serialization errors
    }
  }

  private persistSelection(): void {
    try {
      safeSetItem(CFG.storage.selectionKey, JSON.stringify(this.selection));
    } catch {
      // Ignore serialization errors
    }
  }

  private persistStats(): void {
    try {
      safeSetItem(CFG.storage.statsKey, JSON.stringify(this.stats));
    } catch {
      // Ignore serialization errors
    }
  }
}
