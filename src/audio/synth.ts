import { CFG } from '../config';
import { loadBool, safeSetItem } from '../core/storage';

const NOISE_MIN = -1;
const NOISE_SPAN = 2;
const GAIN_RAMP_TC = 0.012;

type AudioContextCtor = typeof AudioContext;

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
  private noiseBuffer: AudioBuffer | null = null;
  private skidGain: GainNode | null = null;

  private userMuted: boolean;
  private adMuted = false;
  private hasUserGesture = false;
  private minigunToggle = false;

  private shotgunBuffer: AudioBuffer | null = null;
  private minigunBuffer: AudioBuffer | null = null;
  private samplesLoadStarted = false;
  private readonly activeMinigunSources: AudioBufferSourceNode[] = [];
  private lastHitTime = -1;
  private lastBounceTime = -1;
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
    if (this.adMuted || this.userMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    if (this.shotgunBuffer) {
      const cfg = CFG.audio.samples;
      const src = ctx.createBufferSource();
      src.buffer = this.shotgunBuffer;
      src.playbackRate.value =
        cfg.shotgunRateMin +
        Math.random() * (cfg.shotgunRateMax - cfg.shotgunRateMin);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(cfg.shotgunSampleGain, ctx.currentTime);
      src.connect(gain);
      gain.connect(this.masterGain);
      src.start(ctx.currentTime);
      return;
    }

    if (!this.noiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.shotgun;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.setValueAtTime(cfg.bandpassFreq, now);
    bandpass.Q.setValueAtTime(cfg.bandpassQ, now);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(cfg.noiseGain, now);
    noiseGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.noiseDuration);

    noiseSrc.connect(bandpass);
    bandpass.connect(noiseGain);
    noiseGain.connect(this.masterGain);

    const randomOffset =
      Math.random() * Math.max(0, CFG.audio.noiseBufferSeconds - cfg.noiseDuration);
    noiseSrc.start(now, randomOffset, cfg.noiseDuration);
    noiseSrc.stop(now + cfg.noiseDuration);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(cfg.thumpStartFreq, now);
    osc.frequency.exponentialRampToValueAtTime(cfg.thumpEndFreq, now + cfg.thumpDecay);

    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(cfg.thumpGain, now);
    thumpGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.thumpDecay);

    osc.connect(thumpGain);
    thumpGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + cfg.thumpDecay);
  }

  public minigun(): void {
    if (this.adMuted || this.userMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    if (this.minigunBuffer) {
      const cfg = CFG.audio.samples;
      while (this.activeMinigunSources.length >= cfg.maxConcurrentMinigun) {
        const oldest = this.activeMinigunSources.shift();
        if (oldest) {
          try {
            oldest.stop();
          } catch {
            // Ignore already-stopped source
          }
        }
      }

      const src = ctx.createBufferSource();
      src.buffer = this.minigunBuffer;
      src.playbackRate.value =
        cfg.minigunRateMin +
        Math.random() * (cfg.minigunRateMax - cfg.minigunRateMin);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(cfg.minigunSampleGain, ctx.currentTime);
      src.connect(gain);
      gain.connect(this.masterGain);

      this.activeMinigunSources.push(src);
      src.onended = () => {
        const idx = this.activeMinigunSources.indexOf(src);
        if (idx !== -1) {
          this.activeMinigunSources.splice(idx, 1);
        }
      };

      src.start(ctx.currentTime);
      return;
    }

    if (!this.noiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.minigun;
    this.minigunToggle = !this.minigunToggle;
    const sign = this.minigunToggle ? 1 : -1;
    const pitchMult = 1 + sign * cfg.pitchVariance * (0.65 + Math.random() * 0.35);

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(cfg.baseFreq * pitchMult, now);

    const sqGain = ctx.createGain();
    sqGain.gain.setValueAtTime(cfg.squareGain, now);
    sqGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.duration);

    osc.connect(sqGain);
    sqGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + cfg.duration);

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(cfg.highpassFreq, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(cfg.noiseGain, now);
    nGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.noiseDuration);

    noiseSrc.connect(hp);
    hp.connect(nGain);
    nGain.connect(this.masterGain);

    const offset =
      Math.random() * Math.max(0, CFG.audio.noiseBufferSeconds - cfg.noiseDuration);
    noiseSrc.start(now, offset, cfg.noiseDuration);
    noiseSrc.stop(now + cfg.noiseDuration);
  }

  public railgunCharge(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.railgunCharge;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(cfg.startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(cfg.endFreq, now + cfg.duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(cfg.minGain, now);
    gain.gain.linearRampToValueAtTime(cfg.gain, now + cfg.duration);
    gain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.duration + GAIN_RAMP_TC);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + cfg.duration + GAIN_RAMP_TC);
  }

  public railgun(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.railgun;

    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(cfg.sweepStartFreq, now);
    saw.frequency.exponentialRampToValueAtTime(
      cfg.sweepEndFreq,
      now + cfg.sweepDuration
    );

    const sawGain = ctx.createGain();
    sawGain.gain.setValueAtTime(cfg.sawGain, now);
    sawGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.sweepDuration);

    saw.connect(sawGain);
    sawGain.connect(this.masterGain);
    saw.start(now);
    saw.stop(now + cfg.sweepDuration);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(cfg.subFreq, now);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(cfg.subGain, now);
    subGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.subDuration);

    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + cfg.subDuration);

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(cfg.noiseGain, now);
    nGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.noiseDuration);

    noiseSrc.connect(nGain);
    nGain.connect(this.masterGain);
    const offset =
      Math.random() * Math.max(0, CFG.audio.noiseBufferSeconds - cfg.noiseDuration);
    noiseSrc.start(now, offset, cfg.noiseDuration);
    noiseSrc.stop(now + cfg.noiseDuration);
  }

  public pickup(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.pickup;
    this.playToneNote(ctx, 'triangle', cfg.note1Freq, now, cfg.noteDuration, cfg.gain);
    this.playToneNote(
      ctx,
      'triangle',
      cfg.note2Freq,
      now + cfg.note2Delay,
      cfg.noteDuration,
      cfg.gain
    );
  }

  public hit(dmg: number): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    if (
      this.lastHitTime >= 0 &&
      now - this.lastHitTime < CFG.audio.hitMinIntervalSec
    ) {
      return;
    }
    this.lastHitTime = now;

    const cfg = CFG.audio.hit;
    const scale = Math.min(1, Math.max(cfg.minScale, dmg / cfg.refDamage));

    const tri = ctx.createOscillator();
    tri.type = 'triangle';
    tri.frequency.setValueAtTime(cfg.freq, now);

    const triGain = ctx.createGain();
    triGain.gain.setValueAtTime(cfg.triMaxGain * scale, now);
    triGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.duration);

    tri.connect(triGain);
    triGain.connect(this.masterGain);
    tri.start(now);
    tri.stop(now + cfg.duration);

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(cfg.bandpassFreq, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(cfg.noiseMaxGain * scale, now);
    nGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.noiseDuration);

    noiseSrc.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.masterGain);
    const offset =
      Math.random() * Math.max(0, CFG.audio.noiseBufferSeconds - cfg.noiseDuration);
    noiseSrc.start(now, offset, cfg.noiseDuration);
    noiseSrc.stop(now + cfg.noiseDuration);
  }

  public explosion(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.explosion;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.noiseBuffer;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cfg.lpStartFreq, now);
    lp.frequency.exponentialRampToValueAtTime(cfg.lpEndFreq, now + cfg.duration);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(cfg.noiseGain, now);
    nGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.duration);

    noiseSrc.connect(lp);
    lp.connect(nGain);
    nGain.connect(this.masterGain);
    const offset =
      Math.random() * Math.max(0, CFG.audio.noiseBufferSeconds - cfg.duration);
    noiseSrc.start(now, offset, cfg.duration);
    noiseSrc.stop(now + cfg.duration);

    const sine = ctx.createOscillator();
    sine.type = 'sine';
    sine.frequency.setValueAtTime(cfg.sineStartFreq, now);
    sine.frequency.exponentialRampToValueAtTime(cfg.sineEndFreq, now + cfg.duration);

    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(cfg.sineGain, now);
    sGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.duration);

    sine.connect(sGain);
    sGain.connect(this.masterGain);
    sine.start(now);
    sine.stop(now + cfg.duration);
  }

  public waveStart(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.waveStart;
    this.playToneNote(ctx, 'sawtooth', cfg.note1Freq, now, cfg.noteDuration, cfg.gain);
    this.playToneNote(
      ctx,
      'sawtooth',
      cfg.note2Freq,
      now + cfg.note2Delay,
      cfg.noteDuration,
      cfg.gain
    );
  }

  public killChime(chain: number): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }
    const cfg = CFG.audio.killChime;
    const semitones = Math.min(Math.max(0, chain), CFG.combo.chimeMaxSemitones);
    const freq = cfg.baseFreq * Math.pow(2, semitones / 12);
    this.playToneNote(ctx, 'triangle', freq, ctx.currentTime, cfg.duration, cfg.gain);
  }

  public waveClear(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }
    const now = ctx.currentTime;
    const cfg = CFG.audio.waveClear;
    for (let i = 0; i < cfg.notes.length; i++) {
      const freq = cfg.notes[i]!;
      this.playToneNote(
        ctx,
        'triangle',
        freq,
        now + i * cfg.stepDelay,
        cfg.noteDuration,
        cfg.gain
      );
    }
  }

  public gameOver(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.gameOver;
    for (let i = 0; i < cfg.notes.length; i++) {
      const freq = cfg.notes[i]!;
      this.playToneNote(
        ctx,
        'triangle',
        freq,
        now + i * cfg.stepDelay,
        cfg.noteDuration,
        cfg.gain
      );
    }
  }

  public bounce(intensity: number): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }

    const clamped = Math.min(1, Math.max(0, intensity));
    if (clamped <= 0) {
      return;
    }

    const now = ctx.currentTime;
    if (
      this.lastBounceTime >= 0 &&
      now - this.lastBounceTime < CFG.audio.bounceMinIntervalSec
    ) {
      return;
    }
    this.lastBounceTime = now;

    const cfg = CFG.audio.bounce;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(cfg.sineStartFreq, now);
    osc.frequency.exponentialRampToValueAtTime(cfg.sineEndFreq, now + cfg.sineDuration);

    const oscGain = ctx.createGain();
    const peakSine = Math.max(cfg.minGain * 2, cfg.sineMaxGain * clamped);
    oscGain.gain.setValueAtTime(peakSine, now);
    oscGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.sineDuration);

    osc.connect(oscGain);
    oscGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + cfg.sineDuration);

    const tickSrc = ctx.createBufferSource();
    tickSrc.buffer = this.noiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(cfg.tickHighpassFreq, now);

    const tickGain = ctx.createGain();
    const peakTick = Math.max(cfg.minGain * 2, cfg.tickMaxGain * clamped);
    tickGain.gain.setValueAtTime(peakTick, now);
    tickGain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.tickDuration);

    tickSrc.connect(hp);
    hp.connect(tickGain);
    tickGain.connect(this.masterGain);

    const offset =
      Math.random() * Math.max(0, CFG.audio.noiseBufferSeconds - cfg.tickDuration);
    tickSrc.start(now, offset, cfg.tickDuration);
    tickSrc.stop(now + cfg.tickDuration);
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

  public uiClick(): void {
    if (this.adMuted) {
      return;
    }
    const ctx = this.ensureActive();
    if (!ctx || !this.masterGain) {
      return;
    }

    const now = ctx.currentTime;
    const cfg = CFG.audio.uiClick;

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(cfg.freq, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(cfg.gain, now);
    gain.gain.exponentialRampToValueAtTime(cfg.minGain, now + cfg.duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + cfg.duration);
  }

  private playToneNote(
    ctx: AudioContext,
    type: OscillatorType,
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number
  ): void {
    if (!this.masterGain) {
      return;
    }
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(peakGain, startTime);
    gain.gain.exponentialRampToValueAtTime(
      CFG.audio.uiClick.minGain,
      startTime + duration
    );

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration);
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
      this.noiseBuffer = buffer;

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
    void this.loadSampleBuffer(ctx, CFG.audio.samples.shotgunUrl, 'shotgun');
    void this.loadSampleBuffer(ctx, CFG.audio.samples.minigunUrl, 'minigun');
  }

  private async loadSampleBuffer(
    ctx: AudioContext,
    url: string,
    slot: 'shotgun' | 'minigun'
  ): Promise<void> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        console.warn(
          `[Audio] Failed to load ${url} (HTTP ${response.status}); using procedural ${slot} fallback.`
        );
        return;
      }
      const data = await response.arrayBuffer();
      const decoded = await ctx.decodeAudioData(data);
      if (slot === 'shotgun') {
        this.shotgunBuffer = decoded;
      } else {
        this.minigunBuffer = decoded;
      }
    } catch (err) {
      console.warn(
        `[Audio] Could not decode ${url}; using procedural ${slot} fallback.`,
        err
      );
    }
  }
}
