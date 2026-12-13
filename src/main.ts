import { CFG } from './config';
import { SynthAudio } from './audio/synth';
import { DesktopInputProvider, InputProvider } from './core/input';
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
import { HudController, HudRenderState } from './ui/hud';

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
  const effects = new EffectsManager(arena.scene, arena.materials);
  const bulletPool = new BulletPool(arena.scene, arena.materials);
  const weapons = new WeaponSystem(bulletPool);
  const scoring = new ScoringSystem();
  const hud = new HudController(hudRoot);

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
  const input: InputProvider = new DesktopInputProvider(arena.renderer.domElement);

  let deathGraceTimer = 0;
  let wasFireHeldOnDeath = false;

  input.onUserGesture(() => {
    audio.unlock();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      audio.setSkid(0);
    }
  });

  const damagePlayer = (dmg: number): void => {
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
      effects.spawnExplosion(player.body.x, player.body.z, 3.8);
      audio.setSkid(0);
      audio.gameOver();
      loop.triggerSlowMo(
        CFG.juice.deathSlowMoDuration,
        CFG.juice.deathSlowMoTimescale
      );
      deathGraceTimer = CFG.player.restartGraceDelay;
      wasFireHeldOnDeath = input.getState().fireHeld;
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
    hud.showWaveBanner(`WAVE ${waveNum}`);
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
    screenX: 0,
    screenY: 0,
    hp: CFG.player.hp,
    maxHp: CFG.player.hp,
    weapon: weapons.getActiveWeapon(),
    weaponReady: true,
    shotsFired: 0,
    wave: 1,
    hostiles: 0,
    score: 0,
    chain: 0,
    multiplier: 1,
    comboRatio: 0,
    muted: false,
    paused: false,
    gameOver: false,
  };

  const restartGame = (): void => {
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
    deathGraceTimer = 0;
    wasFireHeldOnDeath = false;
    loop.resetAccumulator();
    waves.startFromWaveOne();
  };

  const loop = new FixedLoop(arena.renderer, {
    fixedUpdate: (dt: number) => {
      input.updateAim(arenaCamera.camera);
      const inputState = input.getState();

      if (player.alive) {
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
        audio.toggleMuted();
        if (!audio.isMuted()) {
          audio.uiClick();
        }
      }

      if (actions.togglePause && player.alive) {
        const nextPaused = !loop.isPaused();
        loop.setPaused(nextPaused);
        if (nextPaused) {
          audio.setSkid(0);
        }
        audio.uiClick();
      }

      let clickRestart = false;
      if (!player.alive) {
        if (!inputState.fireHeld) {
          wasFireHeldOnDeath = false;
        }
        if (deathGraceTimer > 0) {
          deathGraceTimer = Math.max(0, deathGraceTimer - frameDt);
        } else if (inputState.fireHeld && !wasFireHeldOnDeath) {
          clickRestart = true;
        }
      }

      if (actions.restart || clickRestart) {
        if (loop.isPaused()) {
          loop.setPaused(false);
        }
        restartGame();
        audio.uiClick();
      }

      input.updateAim(arenaCamera.camera);
      if (player.alive) {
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

      if (loop.isPaused() || !player.alive) {
        audio.setSkid(0);
      } else {
        const slipSpeed = player.getSpeed();
        const skidIntensity =
          Math.min(1, Math.max(0, slipSpeed / CFG.audio.skid.slipSpeedRef)) *
          CFG.audio.skid.maxGain;
        audio.setSkid(skidIntensity);
      }

      hudStateScratch.frameDt = frameDt;
      hudStateScratch.screenX = inputState.screenX;
      hudStateScratch.screenY = inputState.screenY;
      hudStateScratch.hp = player.hp;
      hudStateScratch.maxHp = player.maxHp;
      hudStateScratch.weapon = weapons.getActiveWeapon();
      hudStateScratch.weaponReady = weapons.isReady();
      hudStateScratch.shotsFired = player.shotsFired;
      hudStateScratch.wave = waves.getCurrentWave();
      hudStateScratch.hostiles = waves.getRemainingHostiles(enemies);
      hudStateScratch.score = scoring.getScore();
      hudStateScratch.chain = scoring.getChain();
      hudStateScratch.multiplier = scoring.getMultiplier();
      hudStateScratch.comboRatio = scoring.getComboTimeRatio();
      hudStateScratch.muted = audio.isMuted();
      hudStateScratch.paused = loop.isPaused();
      hudStateScratch.gameOver = !player.alive;
      hud.update(hudStateScratch);

      arena.renderer.render(arena.scene, arenaCamera.camera);
    },
  });

  waves.startFromWaveOne();
  loop.start();
}

bootstrap();
