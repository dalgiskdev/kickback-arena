import { CFG } from './config';
import { SynthAudio } from './audio/synth';
import { HybridInputProvider, InputProvider } from './core/input';
import { FixedLoop } from './core/loop';
import { EnemyManager } from './game/enemies';
import { MineManager } from './game/mines';
import { EffectsManager } from './game/particles';
import { PhysicsWorld } from './game/physics';
import { PickupManager } from './game/pickups';
import { Player } from './game/player';
import { ScoringSystem } from './game/scoring';
import { WaveDirector } from './game/waves';
import { BulletPool, WeaponSystem } from './game/weapons';
import { ArenaCamera } from './render/camera';
import { createArenaScene } from './render/scene';
import { poki } from './sdk/poki';
import { GameLifecycleState, HudController, HudRenderState } from './ui/hud';

function loadBestScore(): number {
  try {
    const raw = window.localStorage.getItem(CFG.storage.bestScoreKey);
    if (!raw) {
      return 0;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveBestScore(score: number): void {
  try {
    window.localStorage.setItem(CFG.storage.bestScoreKey, String(score));
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function loadMutedPreference(): boolean {
  try {
    const raw = window.localStorage.getItem(CFG.storage.mutedKey);
    return raw === '1' || raw === 'true';
  } catch {
    return false;
  }
}

function saveMutedPreference(muted: boolean): void {
  try {
    window.localStorage.setItem(CFG.storage.mutedKey, muted ? '1' : '0');
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function bootstrap(): void {
  const canvasContainer = document.getElementById('canvas-container');
  const hudRoot = document.getElementById('hud-root');
  if (!canvasContainer || !hudRoot) {
    throw new Error('Missing #canvas-container or #hud-root in index.html');
  }

  const physics = new PhysicsWorld();
  const arenaCamera = new ArenaCamera(
    window.innerWidth / Math.max(window.innerHeight, 1)
  );
  const arena = createArenaScene(canvasContainer, physics.walls, (width, height) => {
    arenaCamera.resize(width, height);
  });

  const audio = new SynthAudio();
  let savedMuted = loadMutedPreference();
  audio.setMuted(savedMuted);

  let bestScore = loadBestScore();
  let gameState: GameLifecycleState = 'BOOT';
  let pokiInitReady = false;
  let firstFrameRendered = false;
  let dyingTimer = 0;
  let gameOverGraceTimer = 0;
  let fireReleasedInGameOver = false;
  let menuClock = 0;
  let commercialBreakInFlight = false;

  const effects = new EffectsManager(arena.scene, arena.materials);
  const bulletPool = new BulletPool(arena.scene, arena.materials);
  const weapons = new WeaponSystem(bulletPool);
  const scoring = new ScoringSystem();

  let enemiesRef: EnemyManager | null = null;

  const player = new Player(
    physics,
    arena.scene,
    arena.materials,
    bulletPool,
    effects,
    arenaCamera,
    audio,
    physics.walls,
    (startX, startZ, endX, endZ, halfWidth, dmg) => {
      if (enemiesRef) {
        enemiesRef.applyRailgunHitscan(
          startX,
          startZ,
          endX,
          endZ,
          halfWidth,
          dmg,
          player
        );
      }
    }
  );

  const enemies = new EnemyManager(
    physics,
    arena.scene,
    arena.materials,
    effects,
    audio,
    arenaCamera,
    player,
    bulletPool
  );
  enemiesRef = enemies;

  const mines = new MineManager(
    physics,
    arena.scene,
    arena.materials,
    effects,
    audio,
    arenaCamera
  );

  const pickups = new PickupManager(
    arena.scene,
    arena.materials,
    effects,
    audio
  );

  const waves = new WaveDirector(arena.scene, physics.walls, audio);
  const input: InputProvider = new HybridInputProvider(arena.renderer.domElement);

  const toggleUserMute = (): void => {
    if (commercialBreakInFlight) {
      return;
    }
    savedMuted = !savedMuted;
    audio.setMuted(savedMuted);
    saveMutedPreference(savedMuted);
    if (!savedMuted) {
      audio.uiClick();
    }
  };

  const togglePause = (): void => {
    if (gameState !== 'PLAYING' || commercialBreakInFlight) {
      return;
    }
    const nextPaused = !loop.isPaused();
    loop.setPaused(nextPaused);
    if (nextPaused) {
      audio.setSkid(0);
      poki.gameplayStop();
    } else {
      poki.gameplayStart();
    }
    audio.uiClick();
  };

  const resetArenaEntities = (): void => {
    player.reset(physics);
    weapons.reset();
    enemies.clearAll();
    mines.clearAll();
    pickups.reset();
    effects.clearAll();
    scoring.reset();
    hud.clearTransientBanners();
    arenaCamera.reset(0, 0);
    audio.setSkid(0);
    dyingTimer = 0;
    gameOverGraceTimer = 0;
    fireReleasedInGameOver = false;
    loop.resetAccumulator();
  };

  const startFreshRun = (): void => {
    audio.unlock();
    if (loop.isPaused()) {
      loop.setPaused(false);
    }
    resetArenaEntities();
    gameState = 'PLAYING';
    waves.startFromWaveOne();
    poki.gameplayStart();
  };

  const restartFromDeathWithAdBreak = async (): Promise<void> => {
    if (commercialBreakInFlight) {
      return;
    }
    commercialBreakInFlight = true;
    audio.unlock();
    loop.setPaused(true);
    audio.setSkid(0);
    audio.setMuted(true);

    await poki.commercialBreak();

    audio.setMuted(savedMuted);
    loop.setPaused(false);
    resetArenaEntities();
    gameState = 'PLAYING';
    waves.startFromWaveOne();
    poki.gameplayStart();
    commercialBreakInFlight = false;
  };

  const handleRestartTrigger = (): void => {
    if (commercialBreakInFlight) {
      return;
    }
    if (gameState === 'GAME_OVER' || gameState === 'DYING') {
      if (gameState === 'DYING') {
        poki.gameplayStop();
      }
      void restartFromDeathWithAdBreak();
    } else if (gameState === 'PLAYING') {
      audio.uiClick();
      startFreshRun();
    } else if (gameState === 'MENU') {
      audio.uiClick();
      startFreshRun();
    }
  };

  const hud = new HudController(hudRoot, {
    onStartClicked: () => {
      if (gameState === 'MENU' && !commercialBreakInFlight) {
        audio.uiClick();
        startFreshRun();
      }
    },
    onRestartClicked: () => {
      if (
        gameState === 'GAME_OVER' &&
        (gameOverGraceTimer > 0 || !fireReleasedInGameOver)
      ) {
        return;
      }
      handleRestartTrigger();
    },
    onMuteClicked: () => {
      toggleUserMute();
    },
    onPauseClicked: () => {
      togglePause();
    },
  });

  input.onUserGesture(() => {
    audio.unlock();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      audio.setSkid(0);
    }
  });

  scoring.onChanged.on((snap) => {
    if (snap.score > bestScore) {
      bestScore = snap.score;
      saveBestScore(bestScore);
    }
  });

  const damagePlayer = (dmg: number): void => {
    if (gameState !== 'PLAYING') {
      return;
    }
    const applied = player.applyDamage(dmg);
    if (!applied) {
      return;
    }

    scoring.registerPlayerDamaged();
    arenaCamera.addTrauma(CFG.camera.trauma.hurt);
    audio.hit(dmg);
    hud.spawnWorldPopup(
      `-${dmg}`,
      player.body.x,
      player.body.z,
      arenaCamera.camera,
      '#ff4d6d'
    );

    if (!player.alive) {
      if (scoring.getScore() > bestScore) {
        bestScore = scoring.getScore();
        saveBestScore(bestScore);
      }
      poki.gameplayStop();
      effects.spawnExplosion(player.body.x, player.body.z, 3.8);
      audio.setSkid(0);
      audio.gameOver();
      loop.triggerSlowMo(
        CFG.juice.deathSlowMoDuration,
        CFG.juice.deathSlowMoTimescale
      );
      dyingTimer = CFG.juice.deathSlowMoDuration;
      gameState = 'DYING';
    }
  };

  enemies.onPlayerContactHit.on((ev) => {
    damagePlayer(ev.dmg);
  });

  mines.onPlayerDamaged.on((dmg) => {
    damagePlayer(dmg);
  });

  enemies.onHitStopRequested.on((durationSec) => {
    loop.triggerHitStop(durationSec);
  });

  enemies.onEnemyKilled.on((ev) => {
    scoring.registerKill(ev.baseScore, ev.x, ev.z);
  });

  scoring.onScorePopup.on((ev) => {
    const text =
      ev.multiplier > 1 ? `+${ev.points} x${ev.multiplier}` : `+${ev.points}`;
    const color = ev.multiplier > 1 ? '#ffd166' : '#e6f9ff';
    hud.spawnWorldPopup(text, ev.worldX, ev.worldZ, arenaCamera.camera, color);
  });

  waves.onWaveBanner.on((waveNum) => {
    if (gameState === 'PLAYING') {
      hud.showWaveBanner(`WAVE ${waveNum}`);
    }
  });

  waves.onWaveCleared.on((waveNum) => {
    scoring.registerWaveClear(waveNum);
    hud.showToast(
      `WAVE ${waveNum} CLEAR +${CFG.combo.waveClearBonus}!`,
      '#35f0d0'
    );
  });

  pickups.onCollected.on((ev) => {
    const colorCss =
      ev.type === 'minigun'
        ? '#62f4ff'
        : ev.type === 'railgun'
          ? '#e49eff'
          : '#3dff8b';
    hud.showToast(ev.toast, colorCss);
    hud.spawnWorldPopup(
      ev.toast,
      ev.x,
      ev.z,
      arenaCamera.camera,
      colorCss
    );
  });

  physics.onWallHit.on((ev) => {
    if (ev.body.id === player.body.id) {
      effects.spawnIceChips(
        ev.contactX,
        ev.contactZ,
        ev.normalX,
        ev.normalZ,
        ev.speed
      );

      if (ev.speed >= CFG.arena.wallBounceMinSpeed) {
        const normalizedImpact = Math.min(
          1,
          ev.speed / CFG.audio.bounce.maxImpactSpeed
        );
        audio.bounce(normalizedImpact);
        arenaCamera.addTrauma(normalizedImpact * CFG.camera.trauma.shotgun);
      }
    } else if (
      ev.body.kind === 'enemy' &&
      ev.speed >= CFG.arena.wallBounceMinSpeed
    ) {
      effects.spawnIceChips(
        ev.contactX,
        ev.contactZ,
        ev.normalX,
        ev.normalZ,
        ev.speed
      );
    }
  });

  const hudStateScratch: HudRenderState = {
    frameDt: 0,
    gameState: 'BOOT',
    screenX: 0,
    screenY: 0,
    isTouch: false,
    hp: CFG.player.hp,
    maxHp: CFG.player.hp,
    weapon: weapons.getActiveWeapon(),
    weaponReady: true,
    shotsFired: 0,
    wave: 1,
    hostiles: 0,
    score: 0,
    bestScore,
    chain: 0,
    multiplier: 1,
    comboRatio: 0,
    muted: savedMuted,
    paused: false,
    restartReady: true,
  };

  const tryFinishBoot = (): void => {
    if (gameState === 'BOOT' && pokiInitReady && firstFrameRendered) {
      poki.loadingFinished();
      gameState = 'MENU';
    }
  };

  const loop = new FixedLoop(arena.renderer, {
    fixedUpdate: (dt: number) => {
      if (gameState !== 'PLAYING' && gameState !== 'DYING') {
        return;
      }

      input.updateAim(arenaCamera.camera);
      const inputState = input.getState();

      if (gameState === 'PLAYING' && player.alive) {
        player.updateAimDirection(
          inputState.aimX,
          inputState.aimZ,
          player.body.x,
          player.body.z
        );
        player.fixedUpdate(dt, inputState.fireHeld, weapons, effects);
      }

      enemies.fixedUpdate(dt, player, bulletPool);
      physics.step(dt);
      bulletPool.fixedUpdate(dt, physics.walls, effects);
      mines.fixedUpdate(dt, player, enemies);
      pickups.fixedUpdate(dt, player, weapons);
      waves.fixedUpdate(dt, player, enemies, mines, pickups);
      scoring.fixedUpdate(dt);
      effects.fixedUpdate(dt);
    },

    render: (alpha: number, frameDt: number) => {
      const actions = input.consumeActions();
      const inputState = input.getState();

      if (actions.toggleMute) {
        toggleUserMute();
      }

      if (!commercialBreakInFlight) {
        if (gameState === 'MENU') {
          if (actions.confirmPressed || actions.restart) {
            audio.uiClick();
            startFreshRun();
          }
        } else if (gameState === 'PLAYING') {
          if (actions.togglePause) {
            togglePause();
          } else if (actions.restart) {
            handleRestartTrigger();
          }
        } else if (gameState === 'DYING') {
          dyingTimer -= frameDt;
          if (actions.restart) {
            handleRestartTrigger();
          } else if (dyingTimer <= 0) {
            gameState = 'GAME_OVER';
            gameOverGraceTimer = CFG.player.restartGraceDelay;
            fireReleasedInGameOver = !inputState.fireHeld;
          }
        } else if (gameState === 'GAME_OVER') {
          if (gameOverGraceTimer > 0) {
            gameOverGraceTimer = Math.max(0, gameOverGraceTimer - frameDt);
            fireReleasedInGameOver = !inputState.fireHeld;
          } else if (!fireReleasedInGameOver && !inputState.fireHeld) {
            fireReleasedInGameOver = true;
          }

          if (actions.restart) {
            void restartFromDeathWithAdBreak();
          } else if (
            actions.confirmPressed &&
            gameOverGraceTimer <= 0 &&
            fireReleasedInGameOver
          ) {
            void restartFromDeathWithAdBreak();
          }
        }
      }

      input.updateAim(arenaCamera.camera);

      if (gameState === 'BOOT' || gameState === 'MENU') {
        menuClock += frameDt;
        const orbitAngle = menuClock * CFG.menu.orbitSpeed;
        const lookX = Math.cos(orbitAngle) * CFG.menu.orbitRadius;
        const lookZ = Math.sin(orbitAngle) * CFG.menu.orbitRadius;
        player.updateAimDirection(lookX, lookZ, 0, 0);
        player.renderUpdate(0, weapons);
        arenaCamera.update(frameDt, 0, 0, 0, 0, lookX, lookZ);
        audio.setSkid(0);
      } else {
        if (gameState === 'PLAYING' && player.alive) {
          const interpPreX =
            player.body.prevX + (player.body.x - player.body.prevX) * alpha;
          const interpPreZ =
            player.body.prevZ + (player.body.z - player.body.prevZ) * alpha;
          player.updateAimDirection(
            inputState.aimX,
            inputState.aimZ,
            interpPreX,
            interpPreZ
          );
        }

        player.renderUpdate(alpha, weapons);
        enemies.renderUpdate(alpha, frameDt);
        bulletPool.renderUpdate(alpha);
        mines.renderUpdate();
        pickups.renderUpdate(frameDt);
        waves.renderUpdate();
        effects.renderUpdate(alpha, frameDt);

        const px = player.getInterpolatedX();
        const pz = player.getInterpolatedZ();
        const aimOffsetX = player.alive ? inputState.aimX - px : 0;
        const aimOffsetZ = player.alive ? inputState.aimZ - pz : 0;

        arenaCamera.update(
          frameDt,
          px,
          pz,
          player.alive ? player.body.vx : 0,
          player.alive ? player.body.vz : 0,
          aimOffsetX,
          aimOffsetZ
        );

        if (loop.isPaused() || gameState !== 'PLAYING' || commercialBreakInFlight) {
          audio.setSkid(0);
        } else {
          const slipSpeed = player.getSpeed();
          const skidIntensity =
            Math.min(1, Math.max(0, slipSpeed / CFG.audio.skid.slipSpeedRef)) *
            CFG.audio.skid.maxGain;
          audio.setSkid(skidIntensity);
        }
      }

      hudStateScratch.frameDt = frameDt;
      hudStateScratch.gameState = gameState;
      hudStateScratch.screenX = inputState.screenX;
      hudStateScratch.screenY = inputState.screenY;
      hudStateScratch.isTouch = inputState.isTouch;
      hudStateScratch.hp = player.hp;
      hudStateScratch.maxHp = player.maxHp;
      hudStateScratch.weapon = weapons.getActiveWeapon();
      hudStateScratch.weaponReady = weapons.isReady();
      hudStateScratch.shotsFired = player.shotsFired;
      hudStateScratch.wave = waves.getCurrentWave();
      hudStateScratch.hostiles = waves.getRemainingHostiles(enemies);
      hudStateScratch.score = scoring.getScore();
      hudStateScratch.bestScore = bestScore;
      hudStateScratch.chain = scoring.getChain();
      hudStateScratch.multiplier = scoring.getMultiplier();
      hudStateScratch.comboRatio = scoring.getComboTimeRatio();
      hudStateScratch.muted = audio.isMuted();
      hudStateScratch.paused = loop.isPaused();
      hudStateScratch.restartReady =
        gameState !== 'GAME_OVER' ||
        (gameOverGraceTimer <= 0 && fireReleasedInGameOver);
      hud.update(hudStateScratch);

      arena.renderer.render(arena.scene, arenaCamera.camera);

      if (!firstFrameRendered) {
        firstFrameRendered = true;
        tryFinishBoot();
      }
    },
  });

  void poki.init().then(() => {
    pokiInitReady = true;
    tryFinishBoot();
  });

  loop.start();
}

bootstrap();
