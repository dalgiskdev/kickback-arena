import { CFG } from '../config';
import { loadBool, safeSetItem } from '../core/storage';

const NOISE_MIN = -1;
const NOISE_SPAN = 2;
const GAIN_RAMP_TC = 0.012;

type AudioContextCtor = typeof AudioContext;
type SampleSlot = 'shotgun' | 'minigun' | 'railgun' | 'enemyPop' | 'explosion';

interface ActiveSampleHandle {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

function getAudioContextConstructor(): AudioContextCtor | null {
  try {
    const win = window as Window & { webkitAudioContext?: AudioContextCtor };
    return window.AudioContext ?? win.webkitAudioContext ?? null;
  } catch {
    return null;
  }
}

export class SynthAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private skidGain: GainNode | null = null;

  private userMuted: boolean;
  private adMuted = false;
  private hasUserGesture = false;

  private shotgunBuffer: AudioBuffer | null = null;
  private minigunBuffer: AudioBuffer | null = null;
  private railgunBuffer: AudioBuffer | null = null;
  private enemyPopBuffer: AudioBuffer | null = null;
  private explosionBuffer: AudioBuffer | null = null;
  private samplesLoadStarted = false;
  private readonly activeShotgunSources: ActiveSampleHandle[] = [];
  private readonly activeMinigunSources: ActiveSampleHandle[] = [];
  private readonly activeEnemyPopSources: ActiveSampleHandle[] = [];
  private readonly activeExplosionSources: ActiveSampleHandle[] = [];
  private lastSkidTarget = -1;

  public constructor() {
    this.userMuted = loadBool(CFG.storage.mutedKey, false);
  }

  public unlock(): void {
    this.hasUserGesture = true;
    if (this.adMuted) {
      return;
    }
    if (!this.ctx) {
      this.initGraph();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {
          // Ignore resume rejections
        });
      } catch {
        // Ignore synchronous errors
      }
    }
  }

  public setAdMuted(on: boolean): void {
    this.adMuted = on;
    if (!this.ctx) {
      return;
    }

    const now = this.ctx.currentTime;
    if (on) {
      if (this.masterGain) {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(0, now);
      }
      if (this.skidGain) {
        this.skidGain.gain.cancelScheduledValues(now);
        this.skidGain.gain.setValueAtTime(0, now);
        this.lastSkidTarget = 0;
      }
      try {
        void this.ctx.suspend().catch(() => {
          // Ignore suspend rejections
        });
      } catch {
        // Ignore synchronous errors
      }
    } else {
      if (this.hasUserGesture && this.ctx.state === 'suspended') {
        try {
          void this.ctx.resume().catch(() => {
            // Ignore resume rejections
          });
        } catch {
          // Ignore synchronous errors
        }
      }
      if (this.masterGain) {
        const target = this.userMuted ? 0 : CFG.audio.masterGain;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(target, now);
      }
      if (this.userMuted && this.skidGain) {
        this.skidGain.gain.cancelScheduledValues(now);
        this.skidGain.gain.setValueAtTime(0, now);
        this.lastSkidTarget = 0;
      }
    }
  }

  public isAdMuted(): boolean {
    return this.adMuted;
  }

  public setMuted(muted: boolean): void {
    this.userMuted = muted;
    safeSetItem(CFG.storage.mutedKey, muted ? '1' : '0');

    if (!this.ctx) {
      return;
    }

    const now = this.ctx.currentTime;
    if (muted && this.skidGain) {
      this.skidGain.gain.cancelScheduledValues(now);
      this.skidGain.gain.setValueAtTime(0, now);
      this.lastSkidTarget = 0;
    }

    if (this.adMuted) {
      return;
    }

    if (this.masterGain) {
      const target = this.userMuted ? 0 : CFG.audio.masterGain;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(target, now, GAIN_RAMP_TC);
    }
  }

  public isMuted(): boolean {
    return this.userMuted;
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.userMuted);
    return this.userMuted;
  }

  public shotgun(): void {
    const cfg = CFG.audio.samples;
    this.playSample(
      this.shotgunBuffer,
      cfg.shotgunSampleGain,
      cfg.shotgunRateMin,
      cfg.shotgunRateMax,
      this.activeShotgunSources,
      cfg.maxConcurrentShotgun
    );
  }

  public minigun(): void {
    const cfg = CFG.audio.samples;
    this.playSample(
      this.minigunBuffer,
      cfg.minigunSampleGain,
      cfg.minigunRateMin,
      cfg.minigunRateMax,
      this.activeMinigunSources,
      cfg.maxConcurrentMinigun
    );
  }

  public railgun(): void {
    const cfg = CFG.audio.samples;
    this.playSample(
      this.railgunBuffer,
      cfg.railgunSampleGain,
      cfg.railgunRateMin,
      cfg.railgunRateMax
    );
  }

  public enemyPop(): void {
    const cfg = CFG.audio.samples;
    this.playSample(
      this.enemyPopBuffer,
      cfg.enemyPopSampleGain,
      cfg.enemyPopRateMin,
      cfg.enemyPopRateMax,
      this.activeEnemyPopSources,
      cfg.maxConcurrentEnemyPop
    );
  }

  public explosion(): void {
    const cfg = CFG.audio.samples;
    this.playSample(
      this.explosionBuffer,
      cfg.explosionSampleGain,
      cfg.explosionRateMin,
      cfg.explosionRateMax,
      this.activeExplosionSources,
      cfg.maxConcurrentExplosion
    );
  }

  public setSkid(intensity: number): void {
    if (this.adMuted || this.userMuted || !this.ctx || !this.skidGain) {
      return;
    }
    const target = Math.min(CFG.audio.skid.maxGain, Math.max(0, intensity));
    if (
      this.lastSkidTarget >= 0 &&
      Math.abs(target - this.lastSkidTarget) < CFG.audio.skidMinDelta
    ) {
      return;
    }
    this.lastSkidTarget = target;
    this.skidGain.gain.setTargetAtTime(
      target,
      this.ctx.currentTime,
      CFG.audio.skid.smoothingTimeConstant
    );
  }

  private playSample(
    buffer: AudioBuffer | null,
    sampleGain: number,
    rateMin: number,
    rateMax: number,
    activeList?: ActiveSampleHandle[],
    maxConcurrent?: number
  ): void {
    if (this.adMuted || this.userMuted || !buffer) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.samples;

    if (activeList && maxConcurrent !== undefined) {
      while (activeList.length >= maxConcurrent) {
        const oldest = activeList.shift();
        if (oldest) {
          try {
            oldest.gain.gain.cancelScheduledValues(now);
            oldest.gain.gain.setValueAtTime(oldest.gain.gain.value, now);
            oldest.gain.gain.linearRampToValueAtTime(0, now + cfg.evictFadeSec);
            oldest.src.stop(now + cfg.evictFadeSec + 0.002);
          } catch {
            // Ignore already-stopped source
          }
        }
      }
    }

    const rate = rateMin + Math.random() * (rateMax - rateMin);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;

    const gain = ctx.createGain();
    const playDuration = buffer.duration / Math.max(0.1, rate);
    const fadeIn = Math.min(cfg.fadeInSec, playDuration * 0.25);
    const fadeOut = Math.min(cfg.fadeOutSec, playDuration * 0.25);

    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(sampleGain, now + fadeIn);
    if (playDuration > fadeIn + fadeOut) {
      gain.gain.setValueAtTime(sampleGain, now + playDuration - fadeOut);
      gain.gain.linearRampToValueAtTime(0, now + playDuration);
    }

    src.connect(gain);
    gain.connect(this.masterGain);

    if (activeList) {
      const handle: ActiveSampleHandle = { src, gain };
      activeList.push(handle);
      src.onended = () => {
        const idx = activeList.indexOf(handle);
        if (idx !== -1) {
          activeList.splice(idx, 1);
        }
      };
    }

    src.start(now);
  }

  private ensureActive(): AudioContext | null {
    if (this.adMuted || this.userMuted) {
      return null;
    }
    if (!this.ctx) {
      this.initGraph();
    }
    if (!this.ctx) {
      return null;
    }
    if (this.ctx.state === 'suspended') {
      try {
        void this.ctx.resume().catch(() => {
          // Ignore resume rejections
        });
      } catch {
        // Ignore synchronous errors
      }
    }
    return this.ctx;
  }

  private initGraph(): void {
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      return;
    }

    try {
      const ctx = new Ctor();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(
        CFG.audio.compressorThreshold,
        ctx.currentTime
      );
      compressor.knee.setValueAtTime(CFG.audio.compressorKnee, ctx.currentTime);
      compressor.ratio.setValueAtTime(CFG.audio.compressorRatio, ctx.currentTime);
      compressor.attack.setValueAtTime(CFG.audio.compressorAttack, ctx.currentTime);
      compressor.release.setValueAtTime(CFG.audio.compressorRelease, ctx.currentTime);
      compressor.connect(ctx.destination);

      const master = ctx.createGain();
      const effectiveGain =
        this.userMuted || this.adMuted ? 0 : CFG.audio.masterGain;
      master.gain.setValueAtTime(effectiveGain, ctx.currentTime);
      master.connect(compressor);
      this.masterGain = master;

      const sampleCount = Math.floor(ctx.sampleRate * CFG.audio.noiseBufferSeconds);
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const channel = buffer.getChannelData(0);
      let seed = 0x6d2b79f5;
      const invMax = NOISE_SPAN / 4294967295;
      for (let i = 0; i < sampleCount; i++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        channel[i] = NOISE_MIN + (seed >>> 0) * invMax;
      }

      const skidSrc = ctx.createBufferSource();
      skidSrc.buffer = buffer;
      skidSrc.loop = true;

      const skidFilter = ctx.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.setValueAtTime(
        CFG.audio.skid.bandpassFreq,
        ctx.currentTime
      );
      skidFilter.Q.setValueAtTime(CFG.audio.skid.bandpassQ, ctx.currentTime);

      const skidGain = ctx.createGain();
      skidGain.gain.setValueAtTime(0, ctx.currentTime);

      skidSrc.connect(skidFilter);
      skidFilter.connect(skidGain);
      skidGain.connect(master);
      skidSrc.start();
      this.skidGain = skidGain;

      this.startSampleLoads(ctx);
    } catch (err) {
      console.warn('[Audio] Failed to initialize AudioContext', err);
      this.ctx = null;
    }
  }

  private startSampleLoads(ctx: AudioContext): void {
    if (this.samplesLoadStarted) {
      return;
    }
    this.samplesLoadStarted = true;
    const s = CFG.audio.samples;
    void this.loadSampleBuffer(ctx, s.shotgunUrl, 'shotgun');
    void this.loadSampleBuffer(ctx, s.minigunUrl, 'minigun');
    void this.loadSampleBuffer(ctx, s.railgunUrl, 'railgun');
    void this.loadSampleBuffer(ctx, s.enemyPopUrl, 'enemyPop');
    void this.loadSampleBuffer(ctx, s.explosionUrl, 'explosion');
  }

  private async loadSampleBuffer(
    ctx: AudioContext,
    url: string,
    slot: SampleSlot
  ): Promise<void> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        console.warn(`[Audio] Failed to load ${url} (HTTP ${response.status}).`);
        return;
      }
      const data = await response.arrayBuffer();
      const decoded = await ctx.decodeAudioData(data);
      if (slot === 'shotgun') {
        this.shotgunBuffer = decoded;
      } else if (slot === 'minigun') {
        this.minigunBuffer = decoded;
      } else if (slot === 'railgun') {
        this.railgunBuffer = decoded;
      } else if (slot === 'enemyPop') {
        this.enemyPopBuffer = decoded;
      } else {
        this.explosionBuffer = decoded;
      }
    } catch (err) {
      console.warn(`[Audio] Could not decode ${url}.`, err);
    }
  }
}
