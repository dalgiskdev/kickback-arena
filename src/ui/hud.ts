import * as THREE from 'three';
import { CFG } from '../config';
import { detectTouchDevice } from '../core/input';
import { RunCheckpoint } from '../core/storage';
import { CosmeticCategory, CosmeticsManager } from '../game/cosmetics';
import { Weapon, WeaponId } from '../game/weapons';

export type GameLifecycleState =
  | 'BOOT'
  | 'MENU'
  | 'PLAYING'
  | 'DYING'
  | 'GAME_OVER';

interface FloatingTextSlot {
  active: boolean;
  el: HTMLDivElement;
  age: number;
  maxLife: number;
  x: number;
  y: number;
}

export interface HudCallbacks {
  onStartClicked: () => void;
  onRestartClicked: () => void;
  onReviveClicked: () => void;
  onMuteClicked: () => void;
  onPauseClicked: () => void;
  onMenuClicked: () => void;
  onCosmeticSelected: (category: CosmeticCategory, id: string) => void;
  onWaveSelected: (wave: number) => void;
}

export interface HudRenderState {
  frameDt: number;
  gameState: GameLifecycleState;
  screenX: number;
  screenY: number;
  isTouch: boolean;
  hp: number;
  maxHp: number;
  weapon: Weapon;
  weaponReady: boolean;
  shotsFired: number;
  wave: number;
  hostiles: number;
  score: number;
  bestScore: number;
  chain: number;
  multiplier: number;
  comboRatio: number;
  muted: boolean;
  paused: boolean;
  restartReady: boolean;
  reviveAvailable: boolean;
  countdownDigit: number;
  crosshairStyle: string;
}

interface UnlockToastItem {
  el: HTMLDivElement;
  remaining: number;
}

interface SwatchRef {
  category: CosmeticCategory;
  id: string;
  label: string;
  requirement: string;
  css: string;
  btn: HTMLButtonElement;
}

function makeUnfocusableButton(
  btn: HTMLButtonElement,
  onClick: () => void
): void {
  btn.type = 'button';
  btn.tabIndex = -1;
  btn.setAttribute('tabindex', '-1');
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  btn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    btn.blur();
    onClick();
  });
}

const LOW_HP_THRESHOLD_RATIO = 0.32;
const NDC_HALF = 0.5;
const POPUP_WORLD_Y = 1.6;
const PERCENT = 100;

export class HudController {
  private readonly topbarEl: HTMLDivElement;
  private readonly crosshairEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private readonly waveBannerEl: HTMLDivElement;
  private readonly waveBannerTitleEl: HTMLDivElement;
  private readonly waveBannerSubEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly countdownEl: HTMLDivElement;
  private readonly countdownNumEl: HTMLDivElement;
  private readonly unlockStackEl: HTMLDivElement;
  private readonly activeUnlockToasts: UnlockToastItem[] = [];
  private readonly queuedUnlockLabels: string[] = [];
  private readonly swatches: SwatchRef[] = [];

  private readonly menuModalEl: HTMLDivElement;
  private readonly menuBestEl: HTMLDivElement;
  private readonly menuRunEl: HTMLDivElement;
  private readonly wavesBtnEl: HTMLButtonElement;
  private readonly wavesBadgeEl: HTMLSpanElement;
  private readonly wavesDrawerEl: HTMLDivElement;
  private wavesDrawerOpen = false;
  private readonly onWaveSelected: (wave: number) => void;

  private readonly pauseModalEl: HTMLDivElement;

  private readonly gameOverModalEl: HTMLDivElement;
  private readonly goScoreValEl: HTMLDivElement;
  private readonly goBestValEl: HTMLDivElement;
  private readonly goWaveValEl: HTMLDivElement;
  private readonly restartBtnEl: HTMLButtonElement;
  private readonly reviveBtnEl: HTMLButtonElement;

  private readonly hpTextEl: HTMLSpanElement;
  private readonly hpFillEl: HTMLDivElement;
  private readonly weaponPillEl: HTMLDivElement;

  private readonly scoreValEl: HTMLDivElement;
  private readonly bestSubEl: HTMLDivElement;
  private readonly waveSubEl: HTMLDivElement;
  private readonly comboBoxEl: HTMLDivElement;
  private readonly comboTextEl: HTMLDivElement;
  private readonly comboFillEl: HTMLDivElement;

  private readonly muteBtnEl: HTMLButtonElement;
  private readonly pauseBtnEl: HTMLButtonElement;
  private readonly isTouchDevice: boolean;

  private readonly floatingPool: FloatingTextSlot[] = [];
  private floatingCursor = 0;
  private readonly projScratch = new THREE.Vector3();

  private waveBannerTimer = 0;
  private toastTimer = 0;

  private lastGameState: GameLifecycleState = 'BOOT';
  private lastMutedState = false;
  private lastPausedState = false;
  private lastRestartReady = true;
  private lastReviveAvailable = false;
  private lastCountdownDigit = 0;
  private lastCrosshairStyle = 'circle';
  private lastCooldownState = false;
  private lastCrosshairHidden = false;
  private lastWeaponId: WeaponId = 'shotgun';
  private lastAmmo = -1;
  private lastHpInt = -1;
  private lastScore = -1;
  private lastBestScore = -1;
  private lastWave = -1;
  private lastHostiles = -1;
  private lastChain = -1;
  private lastMultiplier = 1;
  private hintHidden = false;

  public constructor(
    root: HTMLElement,
    callbacks: HudCallbacks,
    cosmetics: CosmeticsManager
  ) {
    this.isTouchDevice = detectTouchDevice();
    this.onWaveSelected = callbacks.onWaveSelected;
    this.topbarEl = document.createElement('div');
    this.topbarEl.className = 'hud-topbar dimmed';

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
    this.topbarEl.appendChild(leftStack);

    const centerStack = document.createElement('div');
    centerStack.className = 'hud-center-stack';

    this.scoreValEl = document.createElement('div');
    this.scoreValEl.className = 'hud-score-val';
    this.scoreValEl.textContent = '0';
    centerStack.appendChild(this.scoreValEl);

    this.bestSubEl = document.createElement('div');
    this.bestSubEl.className = 'hud-best-sub';
    this.bestSubEl.textContent = 'BEST: 0';
    centerStack.appendChild(this.bestSubEl);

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

    this.topbarEl.appendChild(centerStack);

    const controls = document.createElement('div');
    controls.className = 'hud-controls';

    this.muteBtnEl = document.createElement('button');
    this.muteBtnEl.className = 'hud-pill';
    this.muteBtnEl.textContent = '[M] AUDIO: ON';
    makeUnfocusableButton(this.muteBtnEl, () => callbacks.onMuteClicked());
    controls.appendChild(this.muteBtnEl);

    this.pauseBtnEl = document.createElement('button');
    this.pauseBtnEl.className = 'hud-pill';
    this.pauseBtnEl.textContent = this.isTouchDevice ? '❚❚' : '[P] PAUSE';
    makeUnfocusableButton(this.pauseBtnEl, () => callbacks.onPauseClicked());
    controls.appendChild(this.pauseBtnEl);

    if (!this.isTouchDevice) {
      const resetBadgeEl = document.createElement('div');
      resetBadgeEl.className = 'hud-pill';
      resetBadgeEl.textContent = '[R] RESTART';
      controls.appendChild(resetBadgeEl);
    }

    this.topbarEl.appendChild(controls);
    root.appendChild(this.topbarEl);

    this.waveBannerEl = document.createElement('div');
    this.waveBannerEl.className = 'hud-wave-banner';
    this.waveBannerTitleEl = document.createElement('div');
    this.waveBannerSubEl = document.createElement('div');
    this.waveBannerSubEl.className = 'hud-wave-banner-sub';
    this.waveBannerEl.appendChild(this.waveBannerTitleEl);
    this.waveBannerEl.appendChild(this.waveBannerSubEl);
    root.appendChild(this.waveBannerEl);

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'hud-toast';
    root.appendChild(this.toastEl);

    this.countdownEl = document.createElement('div');
    this.countdownEl.className = 'hud-countdown';
    this.countdownNumEl = document.createElement('div');
    this.countdownNumEl.className = 'hud-countdown-num';
    this.countdownNumEl.textContent = '3';
    const countdownSub = document.createElement('div');
    countdownSub.className = 'hud-countdown-sub';
    countdownSub.textContent = 'GET READY';
    this.countdownEl.appendChild(this.countdownNumEl);
    this.countdownEl.appendChild(countdownSub);
    root.appendChild(this.countdownEl);

    this.unlockStackEl = document.createElement('div');
    this.unlockStackEl.className = 'hud-unlock-stack';
    root.appendChild(this.unlockStackEl);

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'hud-hint hidden';
    this.hintEl.textContent = this.isTouchDevice
      ? 'TOUCH & HOLD TO SHOOT — DRAG TO AIM'
      : 'SHOOT TO MOVE';
    root.appendChild(this.hintEl);

    // MENU MODAL
    this.menuModalEl = document.createElement('div');
    this.menuModalEl.className = 'hud-modal';
    const menuTitle = document.createElement('div');
    menuTitle.className = 'hud-modal-title';
    menuTitle.textContent = 'KICKBACK ARENA';
    const menuTagline = document.createElement('div');
    menuTagline.className = 'hud-modal-tagline';
    menuTagline.textContent = 'NO ENGINE // ONLY WEAPON RECOIL';
    const menuControls = document.createElement('div');
    menuControls.className = 'hud-modal-controls-hint';
    menuControls.innerHTML = this.isTouchDevice
      ? 'TOUCH &amp; HOLD TO SHOOT — RECOIL THROWS YOU BACK<br/>DRAG TO AIM &bull; TAP ❚❚ TO PAUSE'
      : 'AIM WITH MOUSE — LMB / SPACE TO SHOOT — RECOIL MOVES YOU<br/>P / ESC TO PAUSE &bull; [M] MUTE &bull; [R] RESTART';
    this.menuBestEl = document.createElement('div');
    this.menuBestEl.className = 'hud-sub-prompt';
    this.menuBestEl.textContent = 'BEST SCORE: 0';
    this.menuRunEl = document.createElement('div');
    this.menuRunEl.className = 'hud-sub-prompt';
    this.menuRunEl.style.display = 'none';
    const menuActionRow = document.createElement('div');
    menuActionRow.className = 'hud-menu-actions';

    const startBtn = document.createElement('button');
    startBtn.className = 'hud-action-btn';
    startBtn.textContent = 'PLAY';
    makeUnfocusableButton(startBtn, () => callbacks.onStartClicked());
    menuActionRow.appendChild(startBtn);

    this.wavesBtnEl = document.createElement('button');
    this.wavesBtnEl.className = 'hud-secondary-btn hud-waves-btn';
    const wavesLabel = document.createElement('span');
    wavesLabel.textContent = 'WAVES';
    this.wavesBadgeEl = document.createElement('span');
    this.wavesBadgeEl.textContent = 'WAVE 1';
    this.wavesBadgeEl.style.fontSize = '11px';
    this.wavesBadgeEl.style.fontWeight = '900';
    this.wavesBadgeEl.style.padding = '2px 7px';
    this.wavesBadgeEl.style.borderRadius = '999px';
    this.wavesBadgeEl.style.background = 'rgba(53, 240, 208, 0.2)';
    this.wavesBadgeEl.style.color = '#35f0d0';
    this.wavesBadgeEl.style.border = '1px solid rgba(53, 240, 208, 0.55)';
    this.wavesBtnEl.appendChild(wavesLabel);
    this.wavesBtnEl.appendChild(this.wavesBadgeEl);
    makeUnfocusableButton(this.wavesBtnEl, () => {
      this.setWavesDrawerOpen(!this.wavesDrawerOpen);
    });
    menuActionRow.appendChild(this.wavesBtnEl);

    this.wavesDrawerEl = document.createElement('div');
    this.wavesDrawerEl.style.display = 'none';
    this.wavesDrawerEl.style.flexWrap = 'wrap';
    this.wavesDrawerEl.style.justifyContent = 'center';
    this.wavesDrawerEl.style.gap = '6px';
    this.wavesDrawerEl.style.width = '100%';
    this.wavesDrawerEl.style.maxWidth = 'min(360px, 92vw)';
    this.wavesDrawerEl.style.maxHeight = 'min(112px, 24vh)';
    this.wavesDrawerEl.style.overflowY = 'auto';
    this.wavesDrawerEl.style.padding = '8px';
    this.wavesDrawerEl.style.margin = '4px auto 0';
    this.wavesDrawerEl.style.borderRadius = '10px';
    this.wavesDrawerEl.style.background = 'rgba(6, 16, 28, 0.92)';
    this.wavesDrawerEl.style.border = '1px solid rgba(53, 240, 208, 0.35)';
    this.wavesDrawerEl.style.boxSizing = 'border-box';

    const startSub = document.createElement('div');
    startSub.className = 'hud-sub-prompt';
    startSub.textContent = this.isTouchDevice
      ? 'TAP PLAY TO START'
      : 'CLICK ANYWHERE OR PRESS SPACE';

    this.menuModalEl.appendChild(menuTitle);
    this.menuModalEl.appendChild(menuTagline);
    this.menuModalEl.appendChild(menuControls);
    this.menuModalEl.appendChild(this.menuBestEl);
    this.menuModalEl.appendChild(this.menuRunEl);
    this.menuModalEl.appendChild(menuActionRow);
    this.menuModalEl.appendChild(this.wavesDrawerEl);
    this.menuModalEl.appendChild(startSub);

    const cosmeticsStrip = document.createElement('div');
    cosmeticsStrip.className = 'hud-cosmetics-strip';

    const addSwatchRow = (
      rowTitle: string,
      category: CosmeticCategory,
      items: readonly { id: string; label: string; css: string; requirement: string }[],
      showTextLabel: boolean
    ): void => {
      const row = document.createElement('div');
      row.className = 'hud-cosmetic-row';
      const lbl = document.createElement('div');
      lbl.className = 'hud-cosmetic-label';
      lbl.textContent = rowTitle;
      const list = document.createElement('div');
      list.className = 'hud-cosmetic-swatches';

      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const btn = document.createElement('button');
        btn.className = 'hud-swatch-btn';
        if (showTextLabel) {
          btn.textContent = item.label;
        } else {
          const dot = document.createElement('span');
          dot.className = 'hud-swatch-dot';
          dot.style.backgroundColor = item.css;
          btn.appendChild(dot);
        }
        makeUnfocusableButton(btn, () => {
          callbacks.onCosmeticSelected(category, item.id);
        });
        list.appendChild(btn);
        this.swatches.push({
          category,
          id: item.id,
          label: item.label,
          requirement: item.requirement,
          css: item.css,
          btn,
        });
      }

      row.appendChild(lbl);
      row.appendChild(list);
      cosmeticsStrip.appendChild(row);
    };

    addSwatchRow('CHASSIS', 'chassis', CFG.cosmetics.chassis, false);
    addSwatchRow('TRAIL', 'trail', CFG.cosmetics.trails, true);
    addSwatchRow('SIGHT', 'crosshair', CFG.cosmetics.crosshairs, true);

    this.menuModalEl.appendChild(cosmeticsStrip);
    root.appendChild(this.menuModalEl);
    this.refreshCosmetics(cosmetics);

    // PAUSE MODAL
    this.pauseModalEl = document.createElement('div');
    this.pauseModalEl.className = 'hud-modal';
    const pauseTitle = document.createElement('div');
    pauseTitle.className = 'hud-modal-title';
    pauseTitle.textContent = 'PAUSED';
    const pauseActions = document.createElement('div');
    pauseActions.className = 'hud-pause-actions';

    const pauseResumeBtn = document.createElement('button');
    pauseResumeBtn.className = 'hud-action-btn';
    pauseResumeBtn.textContent = 'RESUME';
    makeUnfocusableButton(pauseResumeBtn, () => callbacks.onPauseClicked());
    pauseActions.appendChild(pauseResumeBtn);

    const pauseRestartBtn = document.createElement('button');
    pauseRestartBtn.className = 'hud-secondary-btn';
    pauseRestartBtn.textContent = 'RESTART';
    makeUnfocusableButton(pauseRestartBtn, () => callbacks.onRestartClicked());
    pauseActions.appendChild(pauseRestartBtn);

    const pauseMenuBtn = document.createElement('button');
    pauseMenuBtn.className = 'hud-secondary-btn';
    pauseMenuBtn.textContent = 'MENU';
    makeUnfocusableButton(pauseMenuBtn, () => callbacks.onMenuClicked());
    pauseActions.appendChild(pauseMenuBtn);

    const pauseSub = document.createElement('div');
    pauseSub.className = 'hud-sub-prompt';
    pauseSub.textContent = this.isTouchDevice
      ? 'TAP ❚❚ OR RESUME TO CONTINUE'
      : 'P / ESC TO PAUSE & RESUME';
    this.pauseModalEl.appendChild(pauseTitle);
    this.pauseModalEl.appendChild(pauseActions);
    this.pauseModalEl.appendChild(pauseSub);
    root.appendChild(this.pauseModalEl);

    // GAME OVER MODAL
    this.gameOverModalEl = document.createElement('div');
    this.gameOverModalEl.className = 'hud-modal gameover';
    const goTitle = document.createElement('div');
    goTitle.className = 'hud-modal-title';
    goTitle.textContent = 'GAME OVER';

    const statsGrid = document.createElement('div');
    statsGrid.className = 'hud-stats-grid';

    const scoreBox = document.createElement('div');
    scoreBox.className = 'hud-stat-box';
    const scoreLbl = document.createElement('div');
    scoreLbl.className = 'hud-stat-label';
    scoreLbl.textContent = 'SCORE';
    this.goScoreValEl = document.createElement('div');
    this.goScoreValEl.className = 'hud-stat-value';
    this.goScoreValEl.textContent = '0';
    scoreBox.appendChild(scoreLbl);
    scoreBox.appendChild(this.goScoreValEl);

    const bestBox = document.createElement('div');
    bestBox.className = 'hud-stat-box';
    const bestLbl = document.createElement('div');
    bestLbl.className = 'hud-stat-label';
    bestLbl.textContent = 'BEST';
    this.goBestValEl = document.createElement('div');
    this.goBestValEl.className = 'hud-stat-value best';
    this.goBestValEl.textContent = '0';
    bestBox.appendChild(bestLbl);
    bestBox.appendChild(this.goBestValEl);

    const waveBox = document.createElement('div');
    waveBox.className = 'hud-stat-box';
    const waveLbl = document.createElement('div');
    waveLbl.className = 'hud-stat-label';
    waveLbl.textContent = 'WAVE REACHED';
    this.goWaveValEl = document.createElement('div');
    this.goWaveValEl.className = 'hud-stat-value';
    this.goWaveValEl.textContent = '1';
    waveBox.appendChild(waveLbl);
    waveBox.appendChild(this.goWaveValEl);

    statsGrid.appendChild(scoreBox);
    statsGrid.appendChild(bestBox);
    statsGrid.appendChild(waveBox);

    const goActions = document.createElement('div');
    goActions.className = 'hud-go-actions';

    const existingReviveBtn = document.getElementById('btn-revive-continue');
    if (existingReviveBtn instanceof HTMLButtonElement) {
      this.reviveBtnEl = existingReviveBtn;
      this.reviveBtnEl.className = 'hud-revive-btn hidden';
    } else {
      this.reviveBtnEl = document.createElement('button');
      this.reviveBtnEl.id = 'btn-revive-continue';
      this.reviveBtnEl.className = 'hud-revive-btn hidden';
      const reviveMain = document.createElement('span');
      reviveMain.className = 'hud-revive-main';
      reviveMain.innerHTML =
        '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
        '<rect x="2" y="4" width="20" height="16" rx="3.5" stroke="#ffffff" stroke-width="2"/>' +
        '<polygon points="10,8.5 16.5,12 10,15.5" fill="#ffffff"/>' +
        '</svg><span>CONTINUE</span>';
      const reviveSub = document.createElement('span');
      reviveSub.className = 'hud-revive-sub';
      reviveSub.textContent = 'watch a short ad';
      this.reviveBtnEl.appendChild(reviveMain);
      this.reviveBtnEl.appendChild(reviveSub);
    }
    makeUnfocusableButton(this.reviveBtnEl, () => callbacks.onReviveClicked());
    goActions.appendChild(this.reviveBtnEl);

    this.restartBtnEl = document.createElement('button');
    this.restartBtnEl.className = 'hud-secondary-btn';
    this.restartBtnEl.textContent = 'RESTART';
    makeUnfocusableButton(this.restartBtnEl, () => callbacks.onRestartClicked());
    goActions.appendChild(this.restartBtnEl);

    const goMenuBtn = document.createElement('button');
    goMenuBtn.className = 'hud-secondary-btn';
    goMenuBtn.textContent = 'MENU';
    makeUnfocusableButton(goMenuBtn, () => callbacks.onMenuClicked());
    goActions.appendChild(goMenuBtn);

    const goSub = document.createElement('div');
    goSub.className = 'hud-sub-prompt';
    goSub.textContent = 'PRESS R TO RESTART';
    if (this.isTouchDevice) {
      goSub.style.display = 'none';
    }

    this.gameOverModalEl.appendChild(goTitle);
    this.gameOverModalEl.appendChild(statsGrid);
    this.gameOverModalEl.appendChild(goActions);
    this.gameOverModalEl.appendChild(goSub);
    root.appendChild(this.gameOverModalEl);

    // CROSSHAIR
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

  public setMenuRunScore(score: number): void {
    const clean = Math.max(0, Math.floor(score));
    this.menuRunEl.textContent = `CURRENT RUN: ${clean}`;
    this.menuRunEl.style.display = clean > 0 ? '' : 'none';
  }

  public refreshWaveSelector(
    checkpoints: readonly RunCheckpoint[],
    selectedWave: number
  ): void {
    this.wavesBadgeEl.textContent = `WAVE ${selectedWave}`;
    this.wavesDrawerEl.textContent = '';

    for (let i = 0; i < checkpoints.length; i++) {
      const cp = checkpoints[i]!;
      const btn = document.createElement('button');
      const isSelected = cp.wave === selectedWave;
      btn.textContent = `W${cp.wave}`;
      btn.title = `Wave ${cp.wave} — Score ${cp.score}`;
      btn.style.minWidth = '44px';
      btn.style.minHeight = '34px';
      btn.style.padding = '4px 10px';
      btn.style.borderRadius = '8px';
      btn.style.fontSize = '12px';
      btn.style.fontWeight = '800';
      btn.style.letterSpacing = '0.04em';
      btn.style.cursor = 'pointer';
      btn.style.color = isSelected ? '#071420' : '#d8f3ff';
      btn.style.background = isSelected
        ? '#35f0d0'
        : 'rgba(18, 40, 60, 0.9)';
      btn.style.border = isSelected
        ? '1px solid #8affec'
        : '1px solid rgba(53, 240, 208, 0.35)';
      makeUnfocusableButton(btn, () => {
        this.onWaveSelected(cp.wave);
        this.setWavesDrawerOpen(false);
      });
      this.wavesDrawerEl.appendChild(btn);
    }
  }

  private setWavesDrawerOpen(open: boolean): void {
    this.wavesDrawerOpen = open;
    this.wavesDrawerEl.style.display = open ? 'flex' : 'none';
  }

  public refreshCosmetics(cosmetics: CosmeticsManager): void {
    const sel = cosmetics.getSelection();
    for (let i = 0; i < this.swatches.length; i++) {
      const s = this.swatches[i]!;
      const unlocked = cosmetics.isUnlocked(s.id);
      const selected =
        (s.category === 'chassis' && sel.chassis === s.id) ||
        (s.category === 'trail' && sel.trail === s.id) ||
        (s.category === 'crosshair' && sel.crosshair === s.id);

      s.btn.classList.toggle('locked', !unlocked);
      s.btn.classList.toggle('selected', unlocked && selected);
      s.btn.title = unlocked ? s.label : `${s.label} — ${s.requirement}`;

      if (s.category === 'chassis') {
        s.btn.textContent = '';
        const dot = document.createElement('span');
        dot.className = 'hud-swatch-dot';
        dot.style.backgroundColor = s.css;
        s.btn.appendChild(dot);
        if (!unlocked) {
          const lock = document.createElement('span');
          lock.textContent = '🔒';
          s.btn.appendChild(lock);
        }
      } else {
        s.btn.textContent = unlocked ? s.label : `🔒 ${s.label}`;
      }
    }
  }

  public enqueueUnlockToast(label: string): void {
    this.queuedUnlockLabels.push(`UNLOCKED: ${label} ✦`);
    this.flushUnlockQueue();
  }

  public showWaveBanner(
    text: string,
    isElite = false,
    subtitle: string | null = null
  ): void {
    this.waveBannerTitleEl.textContent = text;
    this.waveBannerSubEl.textContent = subtitle ?? '';
    this.waveBannerSubEl.style.display = subtitle ? 'block' : 'none';
    this.waveBannerEl.classList.toggle('elite', isElite);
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
    this.spawnFloatingText(
      text,
      sx,
      sy,
      colorCss,
      CFG.juice.floatingTextDefaultLife
    );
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

  public hideReviveButton(): void {
    this.lastReviveAvailable = false;
    this.reviveBtnEl.classList.add('hidden');
  }

  public transitionToPlayingFromRevive(): void {
    this.lastGameState = 'PLAYING';
    this.lastReviveAvailable = false;
    this.reviveBtnEl.classList.add('hidden');
    this.gameOverModalEl.classList.remove('visible');
    this.menuModalEl.classList.remove('visible');
    this.pauseModalEl.classList.remove('visible');
    this.topbarEl.classList.remove('dimmed');
    const hideCrosshair = this.isTouchDevice;
    this.lastCrosshairHidden = hideCrosshair;
    this.crosshairEl.classList.toggle('hidden', hideCrosshair);
    document.body.classList.toggle('ui-cursor', hideCrosshair);
  }

  public update(s: HudRenderState): void {
    const hideCrosshair =
      s.isTouch ||
      s.gameState === 'BOOT' ||
      s.gameState === 'MENU' ||
      s.gameState === 'GAME_OVER' ||
      s.paused;

    if (hideCrosshair !== this.lastCrosshairHidden) {
      this.lastCrosshairHidden = hideCrosshair;
      this.crosshairEl.classList.toggle('hidden', hideCrosshair);
      document.body.classList.toggle('ui-cursor', hideCrosshair);
    }

    if (!hideCrosshair) {
      this.crosshairEl.style.transform = `translate3d(${s.screenX}px, ${s.screenY}px, 0)`;
    }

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

    if (s.bestScore !== this.lastBestScore) {
      this.lastBestScore = s.bestScore;
      this.bestSubEl.textContent = `BEST: ${s.bestScore}`;
      this.menuBestEl.textContent = `BEST SCORE: ${s.bestScore}`;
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
        this.comboBoxEl.classList.toggle('tier-white', s.multiplier === 2);
        this.comboBoxEl.classList.toggle(
          'tier-cyan',
          s.multiplier >= 3 && s.multiplier <= 4
        );
        this.comboBoxEl.classList.toggle(
          'tier-orange',
          s.multiplier >= 5 && s.multiplier <= 7
        );
        this.comboBoxEl.classList.toggle('tier-magenta', s.multiplier >= 8);
        if (s.multiplier > this.lastMultiplier || s.chain >= 2) {
          this.comboBoxEl.classList.remove('pop');
          void this.comboBoxEl.offsetWidth;
          this.comboBoxEl.classList.add('pop');
        }
      }
      this.lastMultiplier = s.multiplier;
    }
    if (s.chain >= 2) {
      this.comboFillEl.style.width = `${(s.comboRatio * PERCENT).toFixed(1)}%`;
    }

    const shouldShowHint =
      s.gameState === 'PLAYING' && s.shotsFired < CFG.player.hintFadeShots;
    const hideHint = !shouldShowHint;
    if (hideHint !== this.hintHidden) {
      this.hintHidden = hideHint;
      this.hintEl.classList.toggle('hidden', hideHint);
    }

    if (s.muted !== this.lastMutedState) {
      this.lastMutedState = s.muted;
      this.muteBtnEl.textContent = s.muted ? '[M] AUDIO: MUTED' : '[M] AUDIO: ON';
      this.muteBtnEl.classList.toggle('active', s.muted);
    }

    if (s.paused !== this.lastPausedState) {
      this.lastPausedState = s.paused;
      this.pauseBtnEl.textContent = this.isTouchDevice
        ? s.paused
          ? '▶'
          : '❚❚'
        : s.paused
          ? '[P] RESUME'
          : '[P] PAUSE';
      this.pauseBtnEl.classList.toggle('active', s.paused);
      this.pauseModalEl.classList.toggle(
        'visible',
        s.paused && s.gameState === 'PLAYING'
      );
    }

    if (s.restartReady !== this.lastRestartReady) {
      this.lastRestartReady = s.restartReady;
      this.restartBtnEl.classList.toggle('disabled', !s.restartReady);
    }

    if (s.reviveAvailable !== this.lastReviveAvailable) {
      this.lastReviveAvailable = s.reviveAvailable;
      this.reviveBtnEl.classList.toggle('hidden', !s.reviveAvailable);
    }

    if (s.countdownDigit !== this.lastCountdownDigit) {
      this.lastCountdownDigit = s.countdownDigit;
      const showCountdown = s.countdownDigit > 0;
      this.countdownEl.classList.toggle('visible', showCountdown);
      if (showCountdown) {
        this.countdownNumEl.textContent = `${s.countdownDigit}`;
      }
    }

    if (s.crosshairStyle !== this.lastCrosshairStyle) {
      this.lastCrosshairStyle = s.crosshairStyle;
      this.crosshairEl.classList.toggle(
        'style-cross',
        s.crosshairStyle === 'cross'
      );
    }

    if (s.gameState !== this.lastGameState) {
      this.lastGameState = s.gameState;
      this.menuModalEl.classList.toggle('visible', s.gameState === 'MENU');
      if (s.gameState !== 'MENU') {
        this.setWavesDrawerOpen(false);
      }
      this.topbarEl.classList.toggle(
        'dimmed',
        s.gameState === 'BOOT' || s.gameState === 'MENU'
      );

      const isGameOver = s.gameState === 'GAME_OVER';
      this.gameOverModalEl.classList.toggle('visible', isGameOver);
      if (s.gameState !== 'PLAYING') {
        this.pauseModalEl.classList.remove('visible');
      }
      if (isGameOver) {
        this.goScoreValEl.textContent = `${s.score}`;
        this.goBestValEl.textContent = `${s.bestScore}`;
        this.goWaveValEl.textContent = `${s.wave}`;
      }
    } else if (
      s.gameState !== 'GAME_OVER' &&
      this.gameOverModalEl.classList.contains('visible')
    ) {
      this.gameOverModalEl.classList.remove('visible');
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

    for (let i = this.activeUnlockToasts.length - 1; i >= 0; i--) {
      const item = this.activeUnlockToasts[i]!;
      item.remaining -= s.frameDt;
      if (item.remaining <= 0) {
        item.el.remove();
        this.activeUnlockToasts.splice(i, 1);
      }
    }
    if (this.queuedUnlockLabels.length > 0) {
      this.flushUnlockQueue();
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

  private flushUnlockQueue(): void {
    while (
      this.activeUnlockToasts.length < CFG.cosmetics.maxVisibleUnlockToasts &&
      this.queuedUnlockLabels.length > 0
    ) {
      const text = this.queuedUnlockLabels.shift()!;
      const el = document.createElement('div');
      el.className = 'hud-unlock-toast';
      el.textContent = text;
      this.unlockStackEl.appendChild(el);
      this.activeUnlockToasts.push({
        el,
        remaining: CFG.cosmetics.unlockToastDuration,
      });
    }
  }
}
