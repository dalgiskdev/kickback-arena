import * as THREE from 'three';
import { CFG } from '../config';
import { Weapon, WeaponId } from '../game/weapons';

interface FloatingTextSlot {
  active: boolean;
  el: HTMLDivElement;
  age: number;
  maxLife: number;
  x: number;
  y: number;
}

export interface HudRenderState {
  frameDt: number;
  screenX: number;
  screenY: number;
  hp: number;
  maxHp: number;
  weapon: Weapon;
  weaponReady: boolean;
  shotsFired: number;
  wave: number;
  hostiles: number;
  score: number;
  chain: number;
  multiplier: number;
  comboRatio: number;
  muted: boolean;
  paused: boolean;
  gameOver: boolean;
}

const LOW_HP_THRESHOLD_RATIO = 0.32;
const NDC_HALF = 0.5;
const POPUP_WORLD_Y = 1.6;
const PERCENT = 100;

export class HudController {
  private readonly crosshairEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private readonly pauseBannerEl: HTMLDivElement;
  private readonly gameOverBannerEl: HTMLDivElement;
  private readonly gameOverSubEl: HTMLDivElement;
  private readonly waveBannerEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;

  private readonly hpTextEl: HTMLSpanElement;
  private readonly hpFillEl: HTMLDivElement;
  private readonly weaponPillEl: HTMLDivElement;

  private readonly scoreValEl: HTMLDivElement;
  private readonly waveSubEl: HTMLDivElement;
  private readonly comboBoxEl: HTMLDivElement;
  private readonly comboTextEl: HTMLDivElement;
  private readonly comboFillEl: HTMLDivElement;

  private readonly mutePillEl: HTMLDivElement;
  private readonly pausePillEl: HTMLDivElement;

  private readonly floatingPool: FloatingTextSlot[] = [];
  private floatingCursor = 0;
  private readonly projScratch = new THREE.Vector3();

  private waveBannerTimer = 0;
  private toastTimer = 0;

  private lastMutedState = false;
  private lastPausedState = false;
  private lastGameOverState = false;
  private lastCooldownState = false;
  private lastWeaponId: WeaponId = 'shotgun';
  private lastAmmo = -1;
  private lastHpInt = -1;
  private lastScore = -1;
  private lastWave = -1;
  private lastHostiles = -1;
  private lastChain = -1;
  private hintHidden = false;

  public constructor(root: HTMLElement) {
    const topbar = document.createElement('div');
    topbar.className = 'hud-topbar';

    const leftStack = document.createElement('div');
    leftStack.className = 'hud-left-stack';

    const hpCard = document.createElement('div');
    hpCard.className = 'hud-hp-card';
    const hpHeader = document.createElement('div');
    hpHeader.className = 'hud-hp-header';
    const hpLabel = document.createElement('span');
    hpLabel.textContent = 'HULL';
    this.hpTextEl = document.createElement('span');
    this.hpTextEl.textContent = '100 / 100';
    hpHeader.appendChild(hpLabel);
    hpHeader.appendChild(this.hpTextEl);

    const hpTrack = document.createElement('div');
    hpTrack.className = 'hud-hp-track';
    this.hpFillEl = document.createElement('div');
    this.hpFillEl.className = 'hud-hp-fill';
    hpTrack.appendChild(this.hpFillEl);
    hpCard.appendChild(hpHeader);
    hpCard.appendChild(hpTrack);
    leftStack.appendChild(hpCard);

    this.weaponPillEl = document.createElement('div');
    this.weaponPillEl.className = 'hud-pill';
    this.weaponPillEl.textContent = 'SHOTGUN // INF';
    leftStack.appendChild(this.weaponPillEl);
    topbar.appendChild(leftStack);

    const centerStack = document.createElement('div');
    centerStack.className = 'hud-center-stack';

    this.scoreValEl = document.createElement('div');
    this.scoreValEl.className = 'hud-score-val';
    this.scoreValEl.textContent = '0';
    centerStack.appendChild(this.scoreValEl);

    this.waveSubEl = document.createElement('div');
    this.waveSubEl.className = 'hud-wave-sub';
    this.waveSubEl.textContent = 'WAVE 1 // HOSTILES: 0';
    centerStack.appendChild(this.waveSubEl);

    this.comboBoxEl = document.createElement('div');
    this.comboBoxEl.className = 'hud-combo-box';
    this.comboTextEl = document.createElement('div');
    this.comboTextEl.textContent = 'x2 COMBO';
    const comboBar = document.createElement('div');
    comboBar.className = 'hud-combo-bar';
    this.comboFillEl = document.createElement('div');
    this.comboFillEl.className = 'hud-combo-bar-fill';
    comboBar.appendChild(this.comboFillEl);
    this.comboBoxEl.appendChild(this.comboTextEl);
    this.comboBoxEl.appendChild(comboBar);
    centerStack.appendChild(this.comboBoxEl);

    topbar.appendChild(centerStack);

    const controls = document.createElement('div');
    controls.className = 'hud-controls';

    this.mutePillEl = document.createElement('div');
    this.mutePillEl.className = 'hud-pill';
    this.mutePillEl.textContent = '[M] AUDIO: ON';
    controls.appendChild(this.mutePillEl);

    this.pausePillEl = document.createElement('div');
    this.pausePillEl.className = 'hud-pill';
    this.pausePillEl.textContent = '[P] PAUSE';
    controls.appendChild(this.pausePillEl);

    const resetPill = document.createElement('div');
    resetPill.className = 'hud-pill';
    resetPill.textContent = '[R] RESTART';
    controls.appendChild(resetPill);

    topbar.appendChild(controls);
    root.appendChild(topbar);

    this.waveBannerEl = document.createElement('div');
    this.waveBannerEl.className = 'hud-wave-banner';
    root.appendChild(this.waveBannerEl);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'hud-toast';
    root.appendChild(this.toastEl);

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'hud-hint';
    this.hintEl.textContent = 'SHOOT TO MOVE';
    root.appendChild(this.hintEl);

    this.pauseBannerEl = document.createElement('div');
    this.pauseBannerEl.className = 'hud-pause-banner';
    this.pauseBannerEl.innerHTML =
      'PAUSED<div class="hud-pause-sub">PRESS P TO RESUME</div>';
    root.appendChild(this.pauseBannerEl);

    this.gameOverBannerEl = document.createElement('div');
    this.gameOverBannerEl.className = 'hud-gameover-banner';
    const goTitle = document.createElement('div');
    goTitle.textContent = 'SHATTERED';
    this.gameOverSubEl = document.createElement('div');
    this.gameOverSubEl.className = 'hud-pause-sub';
    this.gameOverSubEl.textContent = 'PRESS R OR CLICK TO RESTART';
    this.gameOverBannerEl.appendChild(goTitle);
    this.gameOverBannerEl.appendChild(this.gameOverSubEl);
    root.appendChild(this.gameOverBannerEl);

    this.crosshairEl = document.createElement('div');
    this.crosshairEl.className = 'hud-crosshair';
    const ring = document.createElement('div');
    ring.className = 'hud-crosshair-ring';
    this.crosshairEl.appendChild(ring);
    root.appendChild(this.crosshairEl);

    for (let i = 0; i < CFG.pools.floatingTexts; i++) {
      const el = document.createElement('div');
      el.style.position = 'fixed';
      el.style.top = '0';
      el.style.left = '0';
      el.style.display = 'none';
      el.style.pointerEvents = 'none';
      el.style.fontWeight = '900';
      el.style.fontSize = '15px';
      el.style.letterSpacing = '0.06em';
      el.style.textShadow = '0 2px 6px rgba(0,0,0,0.9)';
      root.appendChild(el);
      this.floatingPool.push({
        active: false,
        el,
        age: 0,
        maxLife: CFG.juice.floatingTextDefaultLife,
        x: 0,
        y: 0,
      });
    }
  }

  public showWaveBanner(text: string): void {
    this.waveBannerEl.textContent = text;
    this.waveBannerEl.classList.add('visible');
    this.waveBannerTimer = CFG.waves.bannerShowDuration;
  }

  public showToast(text: string, colorCss: string = '#ffe066'): void {
    this.toastEl.textContent = text;
    this.toastEl.style.color = colorCss;
    this.toastEl.style.borderColor = colorCss;
    this.toastEl.classList.add('visible');
    this.toastTimer = CFG.pickups.toastDuration;
  }

  public spawnWorldPopup(
    text: string,
    worldX: number,
    worldZ: number,
    camera: THREE.Camera,
    colorCss: string
  ): void {
    this.projScratch.set(worldX, POPUP_WORLD_Y, worldZ);
    this.projScratch.project(camera);
    const sx = (this.projScratch.x * NDC_HALF + NDC_HALF) * window.innerWidth;
    const sy = (-this.projScratch.y * NDC_HALF + NDC_HALF) * window.innerHeight;
    this.spawnFloatingText(text, sx, sy, colorCss, CFG.juice.floatingTextDefaultLife);
  }

  public spawnFloatingText(
    text: string,
    screenX: number,
    screenY: number,
    colorCss: string,
    durationSec: number
  ): void {
    const slot = this.floatingPool[this.floatingCursor]!;
    this.floatingCursor = (this.floatingCursor + 1) % this.floatingPool.length;
    slot.active = true;
    slot.age = 0;
    slot.maxLife = durationSec;
    slot.x = screenX;
    slot.y = screenY;
    slot.el.textContent = text;
    slot.el.style.color = colorCss;
    slot.el.style.opacity = '1';
    slot.el.style.display = 'block';
    slot.el.style.transform = `translate3d(${screenX}px, ${screenY}px, 0)`;
  }

  public clearTransientBanners(): void {
    this.waveBannerTimer = 0;
    this.toastTimer = 0;
    this.waveBannerEl.classList.remove('visible');
    this.toastEl.classList.remove('visible');
    for (let i = 0; i < this.floatingPool.length; i++) {
      const f = this.floatingPool[i]!;
      f.active = false;
      f.el.style.display = 'none';
    }
  }

  public update(s: HudRenderState): void {
    this.crosshairEl.style.transform = `translate3d(${s.screenX}px, ${s.screenY}px, 0)`;

    const onCooldown = !s.weaponReady;
    if (onCooldown !== this.lastCooldownState) {
      this.lastCooldownState = onCooldown;
      this.crosshairEl.classList.toggle('cooldown', onCooldown);
    }

    const hpInt = Math.ceil(s.hp);
    if (hpInt !== this.lastHpInt) {
      this.lastHpInt = hpInt;
      const maxInt = Math.round(s.maxHp);
      this.hpTextEl.textContent = `${hpInt} / ${maxInt}`;
      const ratio = Math.max(0, Math.min(1, s.hp / s.maxHp));
      this.hpFillEl.style.width = `${(ratio * PERCENT).toFixed(1)}%`;
      this.hpFillEl.classList.toggle('low', ratio <= LOW_HP_THRESHOLD_RATIO);
    }

    const wId = s.weapon.id;
    const ammoVal = Number.isFinite(s.weapon.ammo) ? s.weapon.ammo : -999;
    if (wId !== this.lastWeaponId || ammoVal !== this.lastAmmo) {
      this.lastWeaponId = wId;
      this.lastAmmo = ammoVal;
      const ammoStr = Number.isFinite(s.weapon.ammo)
        ? `${s.weapon.ammo}`
        : 'INF';
      this.weaponPillEl.textContent = `${s.weapon.name} // ${ammoStr}`;
      this.weaponPillEl.classList.toggle('weapon-minigun', wId === 'minigun');
      this.weaponPillEl.classList.toggle('weapon-railgun', wId === 'railgun');
    }

    if (s.score !== this.lastScore) {
      this.lastScore = s.score;
      this.scoreValEl.textContent = `${s.score}`;
    }

    if (s.wave !== this.lastWave || s.hostiles !== this.lastHostiles) {
      this.lastWave = s.wave;
      this.lastHostiles = s.hostiles;
      this.waveSubEl.textContent = `WAVE ${s.wave} // HOSTILES: ${s.hostiles}`;
    }

    if (s.chain !== this.lastChain) {
      this.lastChain = s.chain;
      const showCombo = s.chain >= 2;
      this.comboBoxEl.classList.toggle('visible', showCombo);
      if (showCombo) {
        this.comboTextEl.textContent = `x${s.multiplier} COMBO (${s.chain} CHAIN)`;
      }
    }
    if (s.chain >= 2) {
      this.comboFillEl.style.width = `${(s.comboRatio * PERCENT).toFixed(1)}%`;
    }

    if (!this.hintHidden && s.shotsFired >= CFG.player.hintFadeShots) {
      this.hintHidden = true;
      this.hintEl.classList.add('hidden');
    }

    if (s.muted !== this.lastMutedState) {
      this.lastMutedState = s.muted;
      this.mutePillEl.textContent = s.muted ? '[M] AUDIO: MUTED' : '[M] AUDIO: ON';
      this.mutePillEl.classList.toggle('active', s.muted);
    }

    if (s.paused !== this.lastPausedState) {
      this.lastPausedState = s.paused;
      this.pausePillEl.textContent = s.paused ? '[P] RESUME' : '[P] PAUSE';
      this.pausePillEl.classList.toggle('active', s.paused);
      this.pauseBannerEl.classList.toggle('visible', s.paused && !s.gameOver);
    }

    if (s.gameOver !== this.lastGameOverState) {
      this.lastGameOverState = s.gameOver;
      this.gameOverBannerEl.classList.toggle('visible', s.gameOver);
      if (s.gameOver) {
        this.pauseBannerEl.classList.remove('visible');
        this.gameOverSubEl.textContent = `SCORE ${s.score} // WAVE ${s.wave} — PRESS R OR CLICK`;
      }
    }

    if (this.waveBannerTimer > 0) {
      this.waveBannerTimer -= s.frameDt;
      if (this.waveBannerTimer <= 0) {
        this.waveBannerEl.classList.remove('visible');
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= s.frameDt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
      }
    }

    for (let i = 0; i < this.floatingPool.length; i++) {
      const slot = this.floatingPool[i]!;
      if (!slot.active) {
        continue;
      }
      slot.age += s.frameDt;
      if (slot.age >= slot.maxLife) {
        slot.active = false;
        slot.el.style.display = 'none';
      } else {
        slot.y -= CFG.juice.floatingTextRiseSpeedPx * s.frameDt;
        const opacity = Math.max(0, 1 - slot.age / slot.maxLife);
        slot.el.style.opacity = opacity.toFixed(2);
        slot.el.style.transform = `translate3d(${slot.x}px, ${slot.y}px, 0)`;
      }
    }
  }
}
