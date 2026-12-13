import { CFG } from '../config';
import { TypedSignal } from '../core/events';

export interface ScorePopupEvent {
  points: number;
  multiplier: number;
  worldX: number;
  worldZ: number;
}

export interface WaveBonusEvent {
  wave: number;
  bonus: number;
}

export interface ScoreSnapshot {
  score: number;
  chain: number;
  multiplier: number;
  comboTimeRatio: number;
}

export class ScoringSystem {
  public readonly onScorePopup = new TypedSignal<ScorePopupEvent>();
  public readonly onWaveBonus = new TypedSignal<WaveBonusEvent>();
  public readonly onChanged = new TypedSignal<ScoreSnapshot>();

  private score = 0;
  private chain = 0;
  private multiplier = 1;
  private comboTimer = 0;

  private readonly popupScratch: ScorePopupEvent = {
    points: 0,
    multiplier: 1,
    worldX: 0,
    worldZ: 0,
  };
  private readonly bonusScratch: WaveBonusEvent = {
    wave: 1,
    bonus: CFG.combo.waveClearBonus,
  };
  private readonly snapshotScratch: ScoreSnapshot = {
    score: 0,
    chain: 0,
    multiplier: 1,
    comboTimeRatio: 0,
  };

  public reset(): void {
    this.score = 0;
    this.chain = 0;
    this.multiplier = 1;
    this.comboTimer = 0;
    this.emitSnapshot();
  }

  public getScore(): number {
    return this.score;
  }

  public getChain(): number {
    return this.chain;
  }

  public getMultiplier(): number {
    return this.multiplier;
  }

  public getComboTimeRatio(): number {
    if (this.chain <= 0 || this.comboTimer <= 0) {
      return 0;
    }
    return Math.min(1, Math.max(0, this.comboTimer / CFG.combo.window));
  }

  public registerKill(baseScore: number, worldX: number, worldZ: number): void {
    this.chain += 1;
    this.multiplier = Math.min(this.chain, CFG.combo.maxMultiplier);
    this.comboTimer = CFG.combo.window;

    const points = baseScore * this.multiplier;
    this.score += points;

    this.popupScratch.points = points;
    this.popupScratch.multiplier = this.multiplier;
    this.popupScratch.worldX = worldX;
    this.popupScratch.worldZ = worldZ;
    this.onScorePopup.emit(this.popupScratch);
    this.emitSnapshot();
  }

  public registerWaveClear(wave: number): void {
    const bonus = CFG.combo.waveClearBonus;
    this.score += bonus;

    this.bonusScratch.wave = wave;
    this.bonusScratch.bonus = bonus;
    this.onWaveBonus.emit(this.bonusScratch);
    this.emitSnapshot();
  }

  public registerPlayerDamaged(): void {
    if (!CFG.combo.resetOnDamage) {
      return;
    }
    if (this.chain > 0 || this.comboTimer > 0) {
      this.chain = 0;
      this.multiplier = 1;
      this.comboTimer = 0;
      this.emitSnapshot();
    }
  }

  public fixedUpdate(dt: number): void {
    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer <= 0) {
        this.chain = 0;
        this.multiplier = 1;
        this.emitSnapshot();
      }
    }
  }

  private emitSnapshot(): void {
    this.snapshotScratch.score = this.score;
    this.snapshotScratch.chain = this.chain;
    this.snapshotScratch.multiplier = this.multiplier;
    this.snapshotScratch.comboTimeRatio = this.getComboTimeRatio();
    this.onChanged.emit(this.snapshotScratch);
  }
}
