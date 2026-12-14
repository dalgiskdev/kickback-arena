import { CFG } from '../config';
import { TypedSignal } from '../core/events';

export interface ScorePopupEvent {
  points: number;
  chain: number;
  multiplier: number;
  worldX: number;
  worldZ: number;
}

export interface MultiKillEvent {
  count: number;
  label: string;
  avgX: number;
  avgZ: number;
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
  public readonly onMultiKill = new TypedSignal<MultiKillEvent>();
  public readonly onWaveBonus = new TypedSignal<WaveBonusEvent>();
  public readonly onChanged = new TypedSignal<ScoreSnapshot>();

  private score = 0;
  private chain = 0;
  private multiplier = 1;
  private comboTimer = 0;

  private multiKillCount = 0;
  private multiKillTimer = 0;
  private multiKillSumX = 0;
  private multiKillSumZ = 0;

  private readonly popupScratch: ScorePopupEvent = {
    points: 0,
    chain: 0,
    multiplier: 1,
    worldX: 0,
    worldZ: 0,
  };
  private readonly multiKillScratch: MultiKillEvent = {
    count: 0,
    label: 'DOUBLE!',
    avgX: 0,
    avgZ: 0,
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
    this.multiKillCount = 0;
    this.multiKillTimer = 0;
    this.multiKillSumX = 0;
    this.multiKillSumZ = 0;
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
    this.popupScratch.chain = this.chain;
    this.popupScratch.multiplier = this.multiplier;
    this.popupScratch.worldX = worldX;
    this.popupScratch.worldZ = worldZ;
    this.onScorePopup.emit(this.popupScratch);

    if (this.multiKillTimer > 0) {
      this.multiKillCount += 1;
      this.multiKillSumX += worldX;
      this.multiKillSumZ += worldZ;
    } else {
      this.multiKillCount = 1;
      this.multiKillSumX = worldX;
      this.multiKillSumZ = worldZ;
    }
    this.multiKillTimer = CFG.combo.multiKillWindow;

    if (this.multiKillCount >= 2) {
      this.multiKillScratch.count = this.multiKillCount;
      this.multiKillScratch.label =
        this.multiKillCount === 2
          ? 'DOUBLE!'
          : this.multiKillCount === 3
            ? 'TRIPLE!'
            : 'RAMPAGE!';
      this.multiKillScratch.avgX = this.multiKillSumX / this.multiKillCount;
      this.multiKillScratch.avgZ = this.multiKillSumZ / this.multiKillCount;
      this.onMultiKill.emit(this.multiKillScratch);
    }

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
    if (this.multiKillTimer > 0) {
      this.multiKillTimer = Math.max(0, this.multiKillTimer - dt);
      if (this.multiKillTimer <= 0) {
        this.multiKillCount = 0;
      }
    }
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
