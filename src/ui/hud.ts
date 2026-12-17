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
const HP_BLOCKS = 5;
const NDC_HALF = 0.5;
const POPUP_WORLD_Y = 1.6;

interface LayoutRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

function toLayoutRect(r: DOMRect): LayoutRect {
  return {
    left: r.left,
    top: r.top,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

function shiftRect(r: LayoutRect, dx: number, dy: number): LayoutRect {
  return {
    left: r.left + dx,
    top: r.top + dy,
    right: r.right + dx,
    bottom: r.bottom + dy,
    width: r.width,
    height: r.height,
  };
}

function overlapArea(a: LayoutRect, b: LayoutRect, gap: number): number {
  const ox = Math.min(a.right + gap, b.right) - Math.max(a.left - gap, b.left);
  if (ox <= 0) return 0;
  const oy = Math.min(a.bottom + gap, b.bottom) - Math.max(a.top - gap, b.top);
  if (oy <= 0) return 0;
  return ox * oy;
}

function totalOverlapArea(
  r: LayoutRect,
  obstacles: readonly LayoutRect[],
  gap: number
): number {
  let sum = 0;
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (obs) {
      sum += overlapArea(r, obs, gap);
    }
  }
  return sum;
}

function clampDisplacementToBounds(
  base: LayoutRect,
  dx: number,
  dy: number,
  bounds: LayoutRect
): { dx: number; dy: number } {
  let nextDx = dx;
  let nextDy = dy;
  const right = base.right + nextDx;
  if (right > bounds.right) {
    nextDx -= right - bounds.right;
  }
  if (base.left + nextDx < bounds.left) {
    nextDx += bounds.left - (base.left + nextDx);
  }
  if (base.width > bounds.width) {
    nextDx = (bounds.left + bounds.right) * 0.5 - (base.left + base.right) * 0.5;
  }

  const bottom = base.bottom + nextDy;
  if (bottom > bounds.bottom) {
    nextDy -= bottom - bounds.bottom;
  }
  if (base.top + nextDy < bounds.top) {
    nextDy += bounds.top - (base.top + nextDy);
  }
  if (base.height > bounds.height) {
    nextDy = (bounds.top + bounds.bottom) * 0.5 - (base.top + base.bottom) * 0.5;
  }
  return { dx: nextDx, dy: nextDy };
}

function setStyleVarIfChanged(
  el: HTMLElement,
  prop: string,
  value: string
): boolean {
  if (el.style.getPropertyValue(prop) === value) {
    return false;
  }
  el.style.setProperty(prop, value);
  return true;
}

function resetAvoidVars(el: HTMLElement): boolean {
  let changed = false;
  if (setStyleVarIfChanged(el, '--avoid-x', '0px')) changed = true;
  if (setStyleVarIfChanged(el, '--avoid-y', '0px')) changed = true;
  if (setStyleVarIfChanged(el, '--avoid-scale', '1')) changed = true;
  return changed;
}

export class HudController {
  private readonly rootEl: HTMLElement;
  private readonly topbarEl: HTMLDivElement;
  private readonly leftStackEl: HTMLDivElement;
  private readonly hpCardEl: HTMLDivElement;
  private readonly controlsEl: HTMLDivElement;
  private readonly rightStackEl: HTMLDivElement;
  private readonly scoreCardEl: HTMLDivElement;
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
  private readonly wavesDrawerEl: HTMLDivElement;
  private wavesDrawerOpen = false;
  private readonly onWaveSelected: (wave: number) => void;

  private readonly pauseModalEl: HTMLDivElement;

  private readonly gameOverModalEl: HTMLDivElement;
  private readonly goScoreValEl: HTMLDivElement;
  private readonly goBestValEl: HTMLDivElement;
  private readonly goWaveValEl: HTMLDivElement;
  private readonly restartBtnEl: HTMLButtonElement;

  private readonly hpTextEl: HTMLSpanElement;
  private readonly hpBlocksEl: HTMLDivElement;
  private readonly hpBlockEls: HTMLElement[] = [];
  private readonly weaponPillEl: HTMLDivElement;

  private readonly scoreValEl: HTMLDivElement;
  private readonly bestSubEl: HTMLDivElement;
  private readonly waveSubEl: HTMLDivElement;
  private readonly comboBoxEl: HTMLDivElement;
  private readonly comboTextEl: HTMLDivElement;
  private readonly comboFillEl: HTMLDivElement;

  private readonly muteBtnEl: HTMLButtonElement;
  private readonly muteIconEl: HTMLImageElement;
  private readonly pauseBtnEl: HTMLButtonElement;
  private readonly isTouchDevice: boolean;

  private readonly floatingPool: FloatingTextSlot[] = [];
  private floatingCursor = 0;
  private activeFloatingCount = 0;
  private readonly projScratch = new THREE.Vector3();

  private waveBannerTimer = 0;
  private toastTimer = 0;

  private lastGameState: GameLifecycleState = 'BOOT';
  private lastMutedState = false;
  private lastPausedState = false;
  private lastRestartReady = true;
  private lastCountdownDigit = 0;
  private lastCrosshairStyle = 'circle';
  private lastCooldownState = false;
  private lastCrosshairHidden = false;
  private lastCrosshairX = Number.NaN;
  private lastCrosshairY = Number.NaN;
  private lastWeaponId: WeaponId = 'shotgun';
  private lastAmmo = -1;
  private lastWeaponStrLen = -1;
  private lastHpInt = -1;
  private lastScore = -1;
  private lastScoreLen = -1;
  private lastBestScore = -1;
  private lastBestScoreLen = -1;
  private lastWave = -1;
  private lastHostiles = -1;
  private lastWaveStrLen = -1;
  private lastChain = -1;
  private lastMultiplier = 1;
  private lastComboVisible = false;
  private lastComboStrLen = -1;
  private lastComboRatioQuant = -1;
  private comboPopAlt = false;
  private hintHidden = false;
  private layoutDirty = true;
  private resizeRafId = 0;
  private viewportW = Math.max(window.innerWidth, 1);
  private viewportH = Math.max(window.innerHeight, 1);

  private readonly handleViewportResize = (): void => {
    this.viewportW = Math.max(window.innerWidth, 1);
    this.viewportH = Math.max(window.innerHeight, 1);
    this.syncDeviceProfile();
    this.layoutDirty = true;
    if (this.resizeRafId === 0) {
      this.resizeRafId = window.requestAnimationFrame(() => {
        this.resizeRafId = 0;
        this.resolveLayoutOverlaps();
      });
    }
  };

  public constructor(
    root: HTMLElement,
    callbacks: HudCallbacks,
    cosmetics: CosmeticsManager
  ) {
    this.rootEl = root;
    this.isTouchDevice = detectTouchDevice();
    this.onWaveSelected = callbacks.onWaveSelected;
    this.topbarEl = document.createElement('div');
    this.topbarEl.className = 'hud-topbar menu-hidden';

    // TOP-LEFT STACK: HP blocks, weapon, tool tiles
    this.leftStackEl = document.createElement('div');
    this.leftStackEl.className = 'hud-left-stack';

    this.hpCardEl = document.createElement('div');
    this.hpCardEl.className = 'hud-hp-card';
    const hpHeader = document.createElement('div');
    hpHeader.className = 'hud-hp-header hud-k';
    const hpLabel = document.createElement('span');
    hpLabel.textContent = 'HULL';
    this.hpTextEl = document.createElement('span');
    this.hpTextEl.textContent = '100/100';
    hpHeader.appendChild(hpLabel);
    hpHeader.appendChild(this.hpTextEl);

    this.hpBlocksEl = document.createElement('div');
    this.hpBlocksEl.className = 'hud-hp-blocks';
    for (let i = 0; i < HP_BLOCKS; i++) {
      const seg = document.createElement('i');
      this.hpBlocksEl.appendChild(seg);
      this.hpBlockEls.push(seg);
    }
    this.hpCardEl.appendChild(hpHeader);
    this.hpCardEl.appendChild(this.hpBlocksEl);
    this.leftStackEl.appendChild(this.hpCardEl);

    this.weaponPillEl = document.createElement('div');
    this.weaponPillEl.className = 'hud-weapon-card';
    this.weaponPillEl.textContent = 'SHOTGUN ∞';
    this.leftStackEl.appendChild(this.weaponPillEl);

    this.controlsEl = document.createElement('div');
    this.controlsEl.className = 'hud-controls';

    this.muteBtnEl = document.createElement('button');
    this.muteBtnEl.className = 'hud-tool-btn';
    this.muteIconEl = document.createElement('img');
    this.muteIconEl.className = 'hud-tool-icon';
    this.muteIconEl.src = './icons/volume-up.png';
    this.muteIconEl.alt = '';
    this.muteIconEl.draggable = false;
    this.muteBtnEl.appendChild(this.muteIconEl);
    this.muteBtnEl.title = 'Mute / Unmute [M]';
    this.muteBtnEl.setAttribute('aria-label', 'Mute');
    makeUnfocusableButton(this.muteBtnEl, () => callbacks.onMuteClicked());
    this.controlsEl.appendChild(this.muteBtnEl);

    this.pauseBtnEl = document.createElement('button');
    this.pauseBtnEl.className = 'hud-tool-btn';
    this.pauseBtnEl.textContent = 'II';
    this.pauseBtnEl.title = 'Pause [P]';
    this.pauseBtnEl.setAttribute('aria-label', 'Pause');
    makeUnfocusableButton(this.pauseBtnEl, () => callbacks.onPauseClicked());
    this.controlsEl.appendChild(this.pauseBtnEl);

    if (!this.isTouchDevice) {
      const restartTileBtn = document.createElement('button');
      restartTileBtn.className = 'hud-tool-btn';
      const restartIcon = document.createElement('img');
      restartIcon.className = 'hud-tool-icon';
      restartIcon.src = './icons/restart.png';
      restartIcon.alt = '';
      restartIcon.draggable = false;
      restartTileBtn.appendChild(restartIcon);
      restartTileBtn.title = 'Restart [R]';
      restartTileBtn.setAttribute('aria-label', 'Restart');
      makeUnfocusableButton(restartTileBtn, () => callbacks.onRestartClicked());
      this.controlsEl.appendChild(restartTileBtn);
    }

    this.leftStackEl.appendChild(this.controlsEl);
    this.topbarEl.appendChild(this.leftStackEl);

    // TOP-RIGHT STACK: Scoreboard, Wave/Foes, Combo
    this.rightStackEl = document.createElement('div');
    this.rightStackEl.className = 'hud-right-stack';

    this.scoreCardEl = document.createElement('div');
    this.scoreCardEl.className = 'hud-score-card';

    this.bestSubEl = document.createElement('div');
    this.bestSubEl.className = 'hud-k';
    this.bestSubEl.textContent = 'BEST 0';
    this.scoreCardEl.appendChild(this.bestSubEl);

    this.scoreValEl = document.createElement('div');
    this.scoreValEl.className = 'hud-score-val';
    this.scoreValEl.textContent = '0';
    this.scoreCardEl.appendChild(this.scoreValEl);
    this.rightStackEl.appendChild(this.scoreCardEl);

    this.waveSubEl = document.createElement('div');
    this.waveSubEl.className = 'hud-wave-card';
    this.waveSubEl.textContent = 'WAVE 1 · FOES 0';
    this.rightStackEl.appendChild(this.waveSubEl);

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
    this.rightStackEl.appendChild(this.comboBoxEl);

    this.topbarEl.appendChild(this.rightStackEl);
    root.appendChild(this.topbarEl);

    // WAVE BANNER
    this.waveBannerEl = document.createElement('div');
    this.waveBannerEl.className = 'hud-wave-banner';
    this.waveBannerTitleEl = document.createElement('div');
    this.waveBannerTitleEl.className = 'hud-wave-banner-title';
    this.waveBannerSubEl = document.createElement('div');
    this.waveBannerSubEl.className = 'hud-wave-banner-sub';
    this.waveBannerEl.appendChild(this.waveBannerTitleEl);
    this.waveBannerEl.appendChild(this.waveBannerSubEl);
    root.appendChild(this.waveBannerEl);

    // TOAST
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'hud-toast';
    root.appendChild(this.toastEl);

    // COUNTDOWN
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

    // UNLOCK TOAST STACK
    this.unlockStackEl = document.createElement('div');
    this.unlockStackEl.className = 'hud-unlock-stack';
    root.appendChild(this.unlockStackEl);

    // BOTTOM HINT
    this.hintEl = document.createElement('div');
    this.hintEl.className = 'hud-hint hidden';
    this.hintEl.textContent = this.isTouchDevice
      ? 'TOUCH & HOLD TO SHOOT'
      : 'CLICK OR SPACE TO SHOOT';
    root.appendChild(this.hintEl);

    // MENU MODAL
    this.menuModalEl = document.createElement('div');
    this.menuModalEl.className = 'hud-modal';

    const menuTitle = document.createElement('h1');
    menuTitle.className = 'hud-modal-title';
    menuTitle.appendChild(document.createTextNode('KICKBACK'));
    menuTitle.appendChild(document.createElement('br'));
    const menuTitleAccent = document.createElement('span');
    menuTitleAccent.textContent = 'ARENA';
    menuTitle.appendChild(menuTitleAccent);

    const menuTagline = document.createElement('div');
    menuTagline.className = 'hud-modal-tagline';
    menuTagline.textContent = 'MOVE BY WEAPON RECOIL';

    const menuActionRow = document.createElement('div');
    menuActionRow.className = 'hud-menu-actions';

    const startBtn = document.createElement('button');
    startBtn.className = 'hud-action-btn';
    startBtn.textContent = 'PLAY';
    makeUnfocusableButton(startBtn, () => callbacks.onStartClicked());
    menuActionRow.appendChild(startBtn);

    this.wavesBtnEl = document.createElement('button');
    this.wavesBtnEl.className = 'hud-secondary-btn';
    this.wavesBtnEl.textContent = 'WAVES 1';
    makeUnfocusableButton(this.wavesBtnEl, () => {
      this.setWavesDrawerOpen(!this.wavesDrawerOpen);
    });
    menuActionRow.appendChild(this.wavesBtnEl);

    this.wavesDrawerEl = document.createElement('div');
    this.wavesDrawerEl.className = 'hud-waves-drawer';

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
        const item = items[i];
        if (!item) continue;
        const btn = document.createElement('button');
        btn.className = showTextLabel ? 'hud-swatch-btn' : 'hud-swatch-btn sq';
        if (showTextLabel) {
          btn.textContent = item.label;
        } else {
          btn.style.backgroundColor = item.css;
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

    this.menuBestEl = document.createElement('div');
    this.menuBestEl.className = 'hud-sub-prompt';
    this.menuBestEl.textContent = 'BEST 0';

    this.menuRunEl = document.createElement('div');
    this.menuRunEl.className = 'hud-sub-prompt';
    this.menuRunEl.style.display = 'none';

    const menuControls = document.createElement('div');
    menuControls.className = 'hud-modal-controls-hint';
    menuControls.textContent = this.isTouchDevice
      ? 'TOUCH & HOLD TO SHOOT · DRAG TO AIM · TAP II TO PAUSE'
      : 'LMB / SPACE SHOOT · P / ESC PAUSE · M MUTE · R RESTART';

    this.menuModalEl.appendChild(menuTitle);
    this.menuModalEl.appendChild(menuTagline);
    this.menuModalEl.appendChild(menuActionRow);
    this.menuModalEl.appendChild(this.wavesDrawerEl);
    this.menuModalEl.appendChild(cosmeticsStrip);
    this.menuModalEl.appendChild(this.menuBestEl);
    this.menuModalEl.appendChild(this.menuRunEl);
    this.menuModalEl.appendChild(menuControls);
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
      ? 'TAP II OR RESUME TO CONTINUE'
      : 'P / ESC TO RESUME';
    this.pauseModalEl.appendChild(pauseTitle);
    this.pauseModalEl.appendChild(pauseActions);
    this.pauseModalEl.appendChild(pauseSub);
    root.appendChild(this.pauseModalEl);

    // GAME OVER MODAL
    this.gameOverModalEl = document.createElement('div');
    this.gameOverModalEl.className = 'hud-modal gameover';
    const goTitle = document.createElement('div');
    goTitle.className = 'hud-modal-title';
    goTitle.appendChild(document.createTextNode('GAME '));
    const goTitleAccent = document.createElement('span');
    goTitleAccent.textContent = 'OVER';
    goTitle.appendChild(goTitleAccent);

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
    waveLbl.textContent = 'WAVE';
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

    this.restartBtnEl = document.createElement('button');
    this.restartBtnEl.className = 'hud-action-btn';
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
      el.className = 'hud-floating-text';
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

    const avoidTargets: readonly HTMLElement[] = [
      this.leftStackEl,
      this.rightStackEl,
      this.weaponPillEl,
      this.controlsEl,
      this.waveSubEl,
      this.comboBoxEl,
      this.countdownEl,
      this.waveBannerEl,
      this.toastEl,
      this.hintEl,
      this.unlockStackEl,
      this.menuModalEl,
      this.pauseModalEl,
      this.gameOverModalEl,
    ];
    for (let i = 0; i < avoidTargets.length; i++) {
      avoidTargets[i]!.classList.add('hud-avoid-target');
    }

    this.syncDeviceProfile();
    window.addEventListener('resize', this.handleViewportResize);
    window.addEventListener('orientationchange', this.handleViewportResize);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this.handleViewportResize);
    }
    this.handleViewportResize();
  }

  public setMenuRunScore(score: number): void {
    const clean = Math.max(0, Math.floor(score));
    this.menuRunEl.textContent = `CURRENT RUN: ${clean}`;
    this.menuRunEl.style.display = clean > 0 ? '' : 'none';
    this.layoutDirty = true;
  }

  public refreshWaveSelector(
    checkpoints: readonly RunCheckpoint[],
    selectedWave: number
  ): void {
    this.wavesBtnEl.textContent = `WAVES ${selectedWave}`;
    this.wavesDrawerEl.textContent = '';

    for (let i = 0; i < checkpoints.length; i++) {
      const cp = checkpoints[i];
      if (!cp) continue;
      const btn = document.createElement('button');
      const isSelected = cp.wave === selectedWave;
      btn.className = isSelected ? 'hud-wave-chip selected' : 'hud-wave-chip';
      btn.textContent = `W${cp.wave}`;
      btn.title = `Wave ${cp.wave} — Score ${cp.score}`;
      makeUnfocusableButton(btn, () => {
        this.onWaveSelected(cp.wave);
        this.setWavesDrawerOpen(false);
      });
      this.wavesDrawerEl.appendChild(btn);
    }
    this.layoutDirty = true;
  }

  private setWavesDrawerOpen(open: boolean, resolveNow = true): void {
    if (this.wavesDrawerOpen === open) {
      return;
    }
    this.wavesDrawerOpen = open;
    this.wavesDrawerEl.style.display = open ? 'flex' : 'none';
    this.layoutDirty = true;
    if (resolveNow) {
      this.resolveLayoutOverlaps();
    }
  }

  public refreshCosmetics(cosmetics: CosmeticsManager): void {
    const sel = cosmetics.getSelection();
    for (let i = 0; i < this.swatches.length; i++) {
      const s = this.swatches[i];
      if (!s) continue;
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
        s.btn.style.backgroundColor = unlocked ? s.css : '';
      } else {
        s.btn.textContent = s.label;
      }
    }
    this.layoutDirty = true;
  }

  public enqueueUnlockToast(label: string): void {
    this.queuedUnlockLabels.push(`UNLOCKED · ${label}`);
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
    this.layoutDirty = true;
  }

  public showToast(text: string, colorCss: string = '#b02a22'): void {
    this.toastEl.textContent = text;
    this.toastEl.style.borderLeftColor = colorCss;
    this.toastEl.classList.add('visible');
    this.toastTimer = CFG.pickups.toastDuration;
    this.layoutDirty = true;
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
    const sx = (this.projScratch.x * NDC_HALF + NDC_HALF) * this.viewportW;
    const sy = (-this.projScratch.y * NDC_HALF + NDC_HALF) * this.viewportH;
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
    const slot = this.floatingPool[this.floatingCursor];
    if (!slot) return;
    this.floatingCursor = (this.floatingCursor + 1) % this.floatingPool.length;
    if (!slot.active) {
      this.activeFloatingCount++;
    }
    slot.active = true;
    slot.age = 0;
    slot.maxLife = durationSec;
    slot.x = screenX;
    slot.y = screenY;
    slot.el.textContent = text;
    slot.el.style.color = colorCss;
    slot.el.style.opacity = '1';
    slot.el.style.visibility = 'visible';
    slot.el.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0)`;
  }

  public clearTransientBanners(): void {
    this.waveBannerTimer = 0;
    this.toastTimer = 0;
    this.waveBannerEl.classList.remove('visible');
    this.toastEl.classList.remove('visible');
    this.layoutDirty = true;
    if (this.activeFloatingCount > 0) {
      for (let i = 0; i < this.floatingPool.length; i++) {
        const f = this.floatingPool[i];
        if (!f || !f.active) continue;
        f.active = false;
        f.el.style.visibility = 'hidden';
      }
      this.activeFloatingCount = 0;
    }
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

    if (
      !hideCrosshair &&
      (s.screenX !== this.lastCrosshairX || s.screenY !== this.lastCrosshairY)
    ) {
      this.lastCrosshairX = s.screenX;
      this.lastCrosshairY = s.screenY;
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
      this.hpTextEl.textContent = `${hpInt}/${maxInt}`;
      const ratio = s.maxHp > 0 ? Math.max(0, Math.min(1, s.hp / s.maxHp)) : 0;
      const filled =
        s.hp <= 0 ? 0 : Math.min(HP_BLOCKS, Math.max(1, Math.ceil(ratio * HP_BLOCKS)));
      this.hpBlocksEl.classList.toggle('low', ratio <= LOW_HP_THRESHOLD_RATIO);
      for (let i = 0; i < this.hpBlockEls.length; i++) {
        const seg = this.hpBlockEls[i];
        if (seg) {
          seg.classList.toggle('off', i >= filled);
        }
      }
    }

    const wId = s.weapon.id;
    const ammoVal = Number.isFinite(s.weapon.ammo) ? s.weapon.ammo : -999;
    if (wId !== this.lastWeaponId || ammoVal !== this.lastAmmo) {
      const weaponChanged = wId !== this.lastWeaponId;
      this.lastWeaponId = wId;
      this.lastAmmo = ammoVal;
      const ammoStr = Number.isFinite(s.weapon.ammo)
        ? `${s.weapon.ammo}`
        : '∞';
      const pillText = `${s.weapon.name} ${ammoStr}`;
      this.weaponPillEl.textContent = pillText;
      if (weaponChanged) {
        this.weaponPillEl.classList.toggle('weapon-minigun', wId === 'minigun');
        this.weaponPillEl.classList.toggle('weapon-railgun', wId === 'railgun');
        this.layoutDirty = true;
      }
      if (pillText.length !== this.lastWeaponStrLen) {
        this.lastWeaponStrLen = pillText.length;
        this.layoutDirty = true;
      }
    }

    if (s.score !== this.lastScore) {
      this.lastScore = s.score;
      const scoreStr = `${s.score}`;
      this.scoreValEl.textContent = scoreStr;
      if (scoreStr.length !== this.lastScoreLen) {
        this.lastScoreLen = scoreStr.length;
        this.layoutDirty = true;
      }
    }

    if (s.bestScore !== this.lastBestScore) {
      this.lastBestScore = s.bestScore;
      const bestStr = `BEST ${s.bestScore}`;
      this.bestSubEl.textContent = bestStr;
      this.menuBestEl.textContent = bestStr;
      if (bestStr.length !== this.lastBestScoreLen) {
        this.lastBestScoreLen = bestStr.length;
        this.layoutDirty = true;
      }
    }

    if (s.wave !== this.lastWave || s.hostiles !== this.lastHostiles) {
      const waveChanged = s.wave !== this.lastWave;
      this.lastWave = s.wave;
      this.lastHostiles = s.hostiles;
      const waveText = `WAVE ${s.wave} · FOES ${s.hostiles}`;
      this.waveSubEl.textContent = waveText;
      if (waveChanged || waveText.length !== this.lastWaveStrLen) {
        this.lastWaveStrLen = waveText.length;
        this.layoutDirty = true;
      }
    }

    if (s.chain !== this.lastChain) {
      this.lastChain = s.chain;
      const showCombo = s.chain >= 2;
      if (showCombo !== this.lastComboVisible) {
        this.lastComboVisible = showCombo;
        this.comboBoxEl.classList.toggle('visible', showCombo);
        this.layoutDirty = true;
      }
      if (showCombo) {
        const comboText = `x${s.multiplier} COMBO · ${s.chain}`;
        this.comboTextEl.textContent = comboText;
        if (comboText.length !== this.lastComboStrLen) {
          this.lastComboStrLen = comboText.length;
          this.layoutDirty = true;
        }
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
          // Alternate keyframes to restart pop animation without forcing a layout reflow
          this.comboPopAlt = !this.comboPopAlt;
          this.comboBoxEl.classList.toggle('pop', !this.comboPopAlt);
          this.comboBoxEl.classList.toggle('pop-alt', this.comboPopAlt);
        }
      } else {
        this.lastComboRatioQuant = -1;
      }
      this.lastMultiplier = s.multiplier;
    }
    if (s.chain >= 2) {
      const clampedRatio = Math.max(0, Math.min(1, s.comboRatio));
      const quant = Math.round(clampedRatio * 200);
      if (quant !== this.lastComboRatioQuant) {
        this.lastComboRatioQuant = quant;
        this.comboFillEl.style.transform = `scaleX(${(quant * 0.005).toFixed(3)})`;
      }
    }

    const shouldShowHint =
      s.gameState === 'PLAYING' && s.shotsFired < CFG.player.hintFadeShots;
    const hideHint = !shouldShowHint;
    if (hideHint !== this.hintHidden) {
      this.hintHidden = hideHint;
      this.hintEl.classList.toggle('hidden', hideHint);
      this.layoutDirty = true;
    }

    if (s.muted !== this.lastMutedState) {
      this.lastMutedState = s.muted;
      this.muteIconEl.src = s.muted
        ? './icons/volume-off.png'
        : './icons/volume-up.png';
      this.muteBtnEl.title = s.muted ? 'Unmute [M]' : 'Mute [M]';
      this.muteBtnEl.setAttribute('aria-label', s.muted ? 'Unmute' : 'Mute');
      this.muteBtnEl.classList.toggle('active', s.muted);
    }

    if (s.paused !== this.lastPausedState) {
      this.lastPausedState = s.paused;
      this.pauseBtnEl.textContent = s.paused ? '▶' : 'II';
      this.pauseBtnEl.title = s.paused ? 'Resume [P]' : 'Pause [P]';
      this.pauseBtnEl.classList.toggle('active', s.paused);
      this.pauseModalEl.classList.toggle(
        'visible',
        s.paused && s.gameState === 'PLAYING'
      );
      this.layoutDirty = true;
    }

    if (s.restartReady !== this.lastRestartReady) {
      this.lastRestartReady = s.restartReady;
      this.restartBtnEl.classList.toggle('disabled', !s.restartReady);
    }

    if (s.countdownDigit !== this.lastCountdownDigit) {
      this.lastCountdownDigit = s.countdownDigit;
      const showCountdown = s.countdownDigit > 0;
      this.countdownEl.classList.toggle('visible', showCountdown);
      if (showCountdown) {
        this.countdownNumEl.textContent = `${s.countdownDigit}`;
      }
      this.layoutDirty = true;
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
        this.setWavesDrawerOpen(false, false);
      }
      const hideTopbar = s.gameState === 'BOOT' || s.gameState === 'MENU';
      this.topbarEl.classList.toggle('menu-hidden', hideTopbar);
      this.topbarEl.classList.remove('dimmed');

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
      this.layoutDirty = true;
    } else if (
      s.gameState !== 'GAME_OVER' &&
      this.gameOverModalEl.classList.contains('visible')
    ) {
      this.gameOverModalEl.classList.remove('visible');
      this.layoutDirty = true;
    }

    if (this.waveBannerTimer > 0) {
      this.waveBannerTimer -= s.frameDt;
      if (this.waveBannerTimer <= 0) {
        this.waveBannerEl.classList.remove('visible');
        this.layoutDirty = true;
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= s.frameDt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
        this.layoutDirty = true;
      }
    }

    for (let i = this.activeUnlockToasts.length - 1; i >= 0; i--) {
      const item = this.activeUnlockToasts[i];
      if (!item) continue;
      item.remaining -= s.frameDt;
      if (item.remaining <= 0) {
        item.el.remove();
        this.activeUnlockToasts.splice(i, 1);
        this.layoutDirty = true;
      }
    }
    if (this.queuedUnlockLabels.length > 0) {
      this.flushUnlockQueue();
    }

    if (this.activeFloatingCount > 0) {
      for (let i = 0; i < this.floatingPool.length; i++) {
        const slot = this.floatingPool[i];
        if (!slot || !slot.active) {
          continue;
        }
        slot.age += s.frameDt;
        if (slot.age >= slot.maxLife) {
          slot.active = false;
          this.activeFloatingCount = Math.max(0, this.activeFloatingCount - 1);
          slot.el.style.visibility = 'hidden';
        } else {
          slot.y -= CFG.juice.floatingTextRiseSpeedPx * s.frameDt;
          const opacity = Math.max(0, 1 - slot.age / slot.maxLife);
          slot.el.style.opacity = opacity.toFixed(2);
          slot.el.style.transform = `translate3d(${slot.x.toFixed(1)}px, ${slot.y.toFixed(1)}px, 0)`;
        }
      }
    }

    if (this.layoutDirty) {
      this.resolveLayoutOverlaps();
    }
  }

  public resolveLayout(): void {
    this.syncDeviceProfile();
    this.layoutDirty = true;
    this.resolveLayoutOverlaps();
  }

  private syncDeviceProfile(): void {
    const vv = window.visualViewport;
    const rootRect = this.rootEl.getBoundingClientRect();
    const width = Math.max(
      1,
      Math.round(rootRect.width || (vv ? vv.width : window.innerWidth))
    );
    const height = Math.max(
      1,
      Math.round(rootRect.height || (vv ? vv.height : window.innerHeight))
    );
    const isPortrait = height > width;
    const isCompact = !isPortrait && height <= CFG.hud.compactHeightPx;
    const isMobile =
      this.isTouchDevice ||
      width <= CFG.hud.mobileMaxWidthPx ||
      (isPortrait && width <= 900);

    let scale: number;
    if (isPortrait) {
      scale = Math.min(
        width / CFG.hud.mobileRefWidthPx,
        height / CFG.hud.mobileRefHeightPx
      );
      scale = Math.max(CFG.hud.minMobileUiScale, Math.min(1.02, scale));
    } else if (isCompact) {
      scale = Math.min(
        width / CFG.hud.compactRefWidthPx,
        height / CFG.hud.compactRefHeightPx
      );
      scale = Math.max(CFG.hud.minUiScale, Math.min(0.88, scale));
    } else {
      scale = Math.min(
        width / CFG.hud.desktopRefWidthPx,
        height / CFG.hud.desktopRefHeightPx
      );
      scale = Math.max(CFG.hud.minUiScale, Math.min(CFG.hud.maxUiScale, scale));
    }

    this.rootEl.dataset.device = isMobile ? 'mobile' : 'desktop';
    this.rootEl.dataset.touch = this.isTouchDevice ? 'true' : 'false';
    this.rootEl.dataset.orientation = isPortrait ? 'portrait' : 'landscape';
    this.rootEl.dataset.compact = isCompact ? 'true' : 'false';
    this.rootEl.style.setProperty('--ui-scale', scale.toFixed(3));
  }

  private resolveLayoutOverlaps(): void {
    this.layoutDirty = false;
    const rootRect = this.rootEl.getBoundingClientRect();
    if (rootRect.width <= 0 || rootRect.height <= 0) {
      return;
    }

    this.rootEl.classList.add('hud-measuring');
    try {
      this.runLayoutAvoidancePass(rootRect);
    } finally {
      this.rootEl.classList.remove('hud-measuring');
    }
  }

  private runLayoutAvoidancePass(rootRect: DOMRect): void {
    const gap = CFG.hud.collisionGapPx;
    const margin = CFG.hud.edgeMarginPx;
    const safeBounds: LayoutRect = {
      left: rootRect.left + margin,
      top: rootRect.top + margin,
      right: rootRect.right - margin,
      bottom: rootRect.bottom - margin,
      width: Math.max(1, rootRect.width - margin * 2),
      height: Math.max(1, rootRect.height - margin * 2),
    };

    // Reset all dynamic avoidance transforms before measuring natural layout
    setStyleVarIfChanged(this.rootEl, '--topbar-scale', '1');
    resetAvoidVars(this.leftStackEl);
    resetAvoidVars(this.rightStackEl);
    resetAvoidVars(this.weaponPillEl);
    resetAvoidVars(this.controlsEl);
    resetAvoidVars(this.waveSubEl);
    resetAvoidVars(this.comboBoxEl);
    resetAvoidVars(this.countdownEl);
    resetAvoidVars(this.waveBannerEl);
    resetAvoidVars(this.toastEl);
    resetAvoidVars(this.hintEl);
    resetAvoidVars(this.unlockStackEl);
    resetAvoidVars(this.menuModalEl);
    resetAvoidVars(this.pauseModalEl);
    resetAvoidVars(this.gameOverModalEl);

    const obstacles: LayoutRect[] = [];
    const topbarVisible = !this.topbarEl.classList.contains('menu-hidden');

    if (topbarVisible) {
      const topbarRect = toLayoutRect(this.topbarEl.getBoundingClientRect());
      let leftRect = toLayoutRect(this.leftStackEl.getBoundingClientRect());
      let rightRect = toLayoutRect(this.rightStackEl.getBoundingClientRect());

      // Stage 1: Prevent horizontal collision between left and right topbar stacks
      if (leftRect.right + gap > rightRect.left) {
        const combinedWidth = leftRect.width + rightRect.width;
        if (combinedWidth > 0) {
          const availWidth = Math.max(1, topbarRect.width - gap);
          const fitScale = Math.max(
            CFG.hud.minTopbarScale,
            Math.min(1, availWidth / combinedWidth)
          );
          this.rootEl.style.setProperty('--topbar-scale', fitScale.toFixed(3));
          leftRect = toLayoutRect(this.leftStackEl.getBoundingClientRect());
          rightRect = toLayoutRect(this.rightStackEl.getBoundingClientRect());
        }
      }

      // Extreme narrow fallback: if left & right still overlap, move right stack below left stack
      if (overlapArea(leftRect, rightRect, gap) > 0) {
        const shiftDown = Math.max(0, leftRect.bottom + gap - rightRect.top);
        this.rightStackEl.style.setProperty('--avoid-y', `${Math.round(shiftDown)}px`);
        rightRect = toLayoutRect(this.rightStackEl.getBoundingClientRect());
      }

      // Collect individual topbar panel rects so the center channel stays open
      const topbarPanels: HTMLElement[] = [
        this.hpCardEl,
        this.weaponPillEl,
        this.controlsEl,
        this.scoreCardEl,
        this.waveSubEl,
      ];
      if (this.comboBoxEl.classList.contains('visible')) {
        topbarPanels.push(this.comboBoxEl);
      }
      for (let i = 0; i < topbarPanels.length; i++) {
        const panel = topbarPanels[i];
        if (!panel) continue;
        const r = toLayoutRect(panel.getBoundingClientRect());
        if (r.width > 0 && r.height > 0) {
          obstacles.push(r);
        }
      }
    }

    // Stage 2: Fit & auto-move any visible modal clear of viewport edges & topbar
    const modals: HTMLElement[] = [
      this.menuModalEl,
      this.pauseModalEl,
      this.gameOverModalEl,
    ];
    for (let i = 0; i < modals.length; i++) {
      const modal = modals[i];
      if (!modal || !modal.classList.contains('visible')) continue;
      const placed = this.placeElementAvoiding(
        modal,
        obstacles,
        safeBounds,
        gap,
        true
      );
      if (placed) {
        // If modal STILL overlaps a topbar stack on an ultra-cramped screen, slide the colliding stack aside
        if (topbarVisible) {
          const leftRect = toLayoutRect(this.leftStackEl.getBoundingClientRect());
          if (overlapArea(placed, leftRect, gap) > 0) {
            const pushLeft = placed.left - gap - leftRect.right;
            const pushUp = placed.top - gap - leftRect.bottom;
            if (Math.abs(pushUp) < Math.abs(pushLeft)) {
              this.leftStackEl.style.setProperty('--avoid-y', `${Math.round(pushUp)}px`);
            } else {
              this.leftStackEl.style.setProperty('--avoid-x', `${Math.round(pushLeft)}px`);
            }
          }
          const rightRect = toLayoutRect(this.rightStackEl.getBoundingClientRect());
          if (overlapArea(placed, rightRect, gap) > 0) {
            const pushRight = placed.right + gap - rightRect.left;
            const pushUp = placed.top - gap - rightRect.bottom;
            if (Math.abs(pushUp) < Math.abs(pushRight)) {
              this.rightStackEl.style.setProperty('--avoid-y', `${Math.round(pushUp)}px`);
            } else {
              this.rightStackEl.style.setProperty('--avoid-x', `${Math.round(pushRight)}px`);
            }
          }
        }
        obstacles.push(placed);
      }
    }

    // Stage 3: Auto-move floating HUD overlays aside in priority order
    const overlays: { el: HTMLElement; visible: boolean }[] = [
      { el: this.countdownEl, visible: this.countdownEl.classList.contains('visible') },
      { el: this.waveBannerEl, visible: this.waveBannerEl.classList.contains('visible') },
      { el: this.toastEl, visible: this.toastEl.classList.contains('visible') },
      { el: this.hintEl, visible: !this.hintEl.classList.contains('hidden') },
      { el: this.unlockStackEl, visible: this.unlockStackEl.childElementCount > 0 },
    ];

    for (let i = 0; i < overlays.length; i++) {
      const entry = overlays[i];
      if (!entry || !entry.visible) continue;
      const placed = this.placeElementAvoiding(
        entry.el,
        obstacles,
        safeBounds,
        gap,
        true
      );
      if (placed) {
        obstacles.push(placed);
      }
    }
  }

  private placeElementAvoiding(
    el: HTMLElement,
    obstacles: readonly LayoutRect[],
    safeBounds: LayoutRect,
    gap: number,
    allowScaleFallback: boolean
  ): LayoutRect | null {
    const base = toLayoutRect(el.getBoundingClientRect());
    if (base.width <= 0 || base.height <= 0) {
      return null;
    }

    let scale = 1;
    if (
      allowScaleFallback &&
      (base.width > safeBounds.width || base.height > safeBounds.height)
    ) {
      scale = Math.max(
        CFG.hud.minElementScale,
        Math.min(
          1,
          safeBounds.width / base.width,
          safeBounds.height / base.height
        )
      );
      el.style.setProperty('--avoid-scale', scale.toFixed(3));
    }

    const scaledBase =
      scale < 1 ? toLayoutRect(el.getBoundingClientRect()) : base;

    let cur = clampDisplacementToBounds(scaledBase, 0, 0, safeBounds);
    let rect = shiftRect(scaledBase, cur.dx, cur.dy);
    let curOverlap = totalOverlapArea(rect, obstacles, gap);

    for (let pass = 0; pass < CFG.hud.maxAvoidPasses && curOverlap > 0; pass++) {
      let bestDx = cur.dx;
      let bestDy = cur.dy;
      let bestOverlap = curOverlap;
      let bestDist = Math.hypot(cur.dx, cur.dy);

      const candidates: Array<{ dx: number; dy: number }> = [];
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (!obs || overlapArea(rect, obs, gap) <= 0) continue;
        // Move aside: down, up, right, left
        candidates.push({ dx: cur.dx, dy: cur.dy + (obs.bottom + gap - rect.top) });
        candidates.push({ dx: cur.dx, dy: cur.dy + (obs.top - gap - rect.bottom) });
        candidates.push({ dx: cur.dx + (obs.right + gap - rect.left), dy: cur.dy });
        candidates.push({ dx: cur.dx + (obs.left - gap - rect.right), dy: cur.dy });
      }

      // Also probe vertical/horizontal open bands
      candidates.push({ dx: 0, dy: safeBounds.bottom - scaledBase.bottom });
      candidates.push({ dx: 0, dy: safeBounds.top - scaledBase.top });

      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        if (!cand) continue;
        const clamped = clampDisplacementToBounds(
          scaledBase,
          cand.dx,
          cand.dy,
          safeBounds
        );
        const testRect = shiftRect(scaledBase, clamped.dx, clamped.dy);
        const area = totalOverlapArea(testRect, obstacles, gap);
        const dist = Math.hypot(clamped.dx, clamped.dy);

        const isBetter =
          area < bestOverlap - 0.5 ||
          (Math.abs(area - bestOverlap) <= 0.5 && dist < bestDist - 0.5);

        if (isBetter) {
          bestOverlap = area;
          bestDx = clamped.dx;
          bestDy = clamped.dy;
          bestDist = dist;
        }
      }

      if (bestDx === cur.dx && bestDy === cur.dy) {
        break;
      }
      cur = { dx: bestDx, dy: bestDy };
      rect = shiftRect(scaledBase, cur.dx, cur.dy);
      curOverlap = bestOverlap;
    }

    // If still overlapping after moving aside, gently scale down and retry once
    if (curOverlap > 0 && allowScaleFallback && scale > CFG.hud.minElementScale) {
      const reducedScale = Math.max(CFG.hud.minElementScale, scale * 0.82);
      el.style.setProperty('--avoid-scale', reducedScale.toFixed(3));
      const reducedBase = toLayoutRect(el.getBoundingClientRect());
      let rCur = clampDisplacementToBounds(reducedBase, cur.dx, cur.dy, safeBounds);
      let rRect = shiftRect(reducedBase, rCur.dx, rCur.dy);
      let rOverlap = totalOverlapArea(rRect, obstacles, gap);

      if (rOverlap > 0) {
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          if (!obs || overlapArea(rRect, obs, gap) <= 0) continue;
          const tries = [
            { dx: rCur.dx, dy: rCur.dy + (obs.bottom + gap - rRect.top) },
            { dx: rCur.dx, dy: rCur.dy + (obs.top - gap - rRect.bottom) },
            { dx: rCur.dx + (obs.right + gap - rRect.left), dy: rCur.dy },
            { dx: rCur.dx + (obs.left - gap - rRect.right), dy: rCur.dy },
          ];
          for (let j = 0; j < tries.length; j++) {
            const t = tries[j];
            if (!t) continue;
            const c = clampDisplacementToBounds(reducedBase, t.dx, t.dy, safeBounds);
            const tr = shiftRect(reducedBase, c.dx, c.dy);
            const a = totalOverlapArea(tr, obstacles, gap);
            if (a < rOverlap) {
              rOverlap = a;
              rCur = c;
              rRect = tr;
            }
          }
        }
      }

      if (rOverlap < curOverlap) {
        cur = rCur;
        rect = rRect;
      } else {
        el.style.setProperty('--avoid-scale', scale.toFixed(3));
      }
    }

    el.style.setProperty('--avoid-x', `${Math.round(cur.dx)}px`);
    el.style.setProperty('--avoid-y', `${Math.round(cur.dy)}px`);
    return rect;
  }

  private flushUnlockQueue(): void {
    let added = false;
    while (
      this.activeUnlockToasts.length < CFG.cosmetics.maxVisibleUnlockToasts &&
      this.queuedUnlockLabels.length > 0
    ) {
      const text = this.queuedUnlockLabels.shift();
      if (!text) break;
      const el = document.createElement('div');
      el.className = 'hud-unlock-toast';
      el.textContent = text;
      this.unlockStackEl.appendChild(el);
      this.activeUnlockToasts.push({
        el,
        remaining: CFG.cosmetics.unlockToastDuration,
      });
      added = true;
    }
    if (added) {
      this.layoutDirty = true;
    }
  }
}
