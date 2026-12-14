import * as THREE from 'three';
import { CFG } from '../config';

export interface LoopCallbacks {
  fixedUpdate: (dt: number) => void;
  render: (alpha: number, frameDt: number, simTimeScale: number) => void;
}

const MS_TO_SEC = 0.001;

export class FixedLoop {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly callbacks: LoopCallbacks;
  private accumulator = 0;
  private lastTimestampMs = -1;
  private paused = false;
  private hidden = false;

  private hitStopRemaining = 0;
  private slowMoRemaining = 0;
  private slowMoScale = 1;
  private externalTimeScale = 1;

  private readonly handleVisibilityChange = (): void => {
    this.hidden = document.hidden;
    if (this.hidden) {
      this.lastTimestampMs = -1;
    } else {
      this.lastTimestampMs = -1;
      this.accumulator = 0;
    }
  };

  public constructor(renderer: THREE.WebGLRenderer, callbacks: LoopCallbacks) {
    this.renderer = renderer;
    this.callbacks = callbacks;
    this.hidden = document.hidden;
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public start(): void {
    this.lastTimestampMs = -1;
    this.accumulator = 0;
    this.renderer.setAnimationLoop(this.tick);
  }

  public stop(): void {
    this.renderer.setAnimationLoop(null);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) {
      this.lastTimestampMs = -1;
    }
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public resetAccumulator(): void {
    this.accumulator = 0;
    this.lastTimestampMs = -1;
    this.hitStopRemaining = 0;
    this.slowMoRemaining = 0;
    this.slowMoScale = 1;
    this.externalTimeScale = 1;
  }

  public setExternalTimeScale(scale: number): void {
    this.externalTimeScale = Math.max(0.01, Math.min(1, scale));
  }

  public triggerHitStop(durationSec: number): void {
    this.hitStopRemaining = Math.min(
      CFG.combo.maxHitStopStackSec,
      this.hitStopRemaining + durationSec
    );
  }

  public triggerSlowMo(durationSec: number, timescale: number): void {
    this.slowMoRemaining = Math.max(this.slowMoRemaining, durationSec);
    this.slowMoScale = timescale;
  }

  public getActiveTimeScale(): number {
    if (this.hitStopRemaining > 0) {
      return CFG.juice.hitStopTimescale;
    }
    if (this.slowMoRemaining > 0) {
      return this.slowMoScale;
    }
    return 1;
  }

  private readonly tick = (timestampMs: number): void => {
    if (this.hidden || document.hidden) {
      this.lastTimestampMs = -1;
      return;
    }

    if (this.lastTimestampMs < 0) {
      this.lastTimestampMs = timestampMs;
    }

    const rawDt = (timestampMs - this.lastTimestampMs) * MS_TO_SEC;
    this.lastTimestampMs = timestampMs;
    const frameDt = Math.min(Math.max(rawDt, 0), CFG.sim.maxFrameDelta);

    let timeScale = this.externalTimeScale;
    if (!this.paused) {
      if (this.hitStopRemaining > 0) {
        this.hitStopRemaining = Math.max(0, this.hitStopRemaining - frameDt);
        timeScale = Math.min(timeScale, CFG.juice.hitStopTimescale);
      } else if (this.slowMoRemaining > 0) {
        this.slowMoRemaining = Math.max(0, this.slowMoRemaining - frameDt);
        timeScale = Math.min(timeScale, this.slowMoScale);
      }

      this.accumulator += frameDt * timeScale;

      let steps = 0;
      const simDt = CFG.sim.dt;
      while (this.accumulator >= simDt && steps < CFG.sim.maxStepsPerFrame) {
        this.callbacks.fixedUpdate(simDt);
        this.accumulator -= simDt;
        steps++;
      }

      if (steps >= CFG.sim.maxStepsPerFrame && this.accumulator >= simDt) {
        this.accumulator = 0;
      }
    }

    const alpha = this.accumulator / CFG.sim.dt;
    this.callbacks.render(alpha, frameDt, timeScale);
  };
}
