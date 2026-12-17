import * as THREE from 'three';
import { CFG } from '../config';
import { SynthAudio } from '../audio/synth';
import { TypedSignal } from '../core/events';
import { ArenaCamera } from '../render/camera';
import { SharedMaterials } from '../render/materials';
import { EffectsManager } from './particles';
import { BodiesCollideEvent, PhysicsBody, PhysicsWorld, WallSegment } from './physics';
import { Player } from './player';
import { BulletPool, raycastArenaWalls, WallRayHit } from './weapons';

export type EnemyArchetype = 'chaser' | 'sniper' | 'bruiser';

export interface EnemyKillEvent {
  archetype: EnemyArchetype;
  baseScore: number;
  x: number;
  z: number;
  isBruiser: boolean;
}

export interface PlayerHitByEnemyEvent {
  dmg: number;
  x: number;
  z: number;
}

export interface EnemyAIContext {
  dt: number;
  player: Player;
  walls: readonly WallSegment[];
  bullets: BulletPool;
}

const HALF = 0.5;
const MS_TO_SEC = 0.001;
const SNIPER_STALL_OVERTIME = 0.9;

function accelerateTowardSpeedCap(
  body: PhysicsBody,
  dirX: number,
  dirZ: number,
  accel: number,
  vmax: number,
  dt: number
): void {
  const projSpeed = body.vx * dirX + body.vz * dirZ;
  if (projSpeed < vmax) {
    const dv = Math.min(accel * dt, vmax - projSpeed);
    body.vx += dirX * dv;
    body.vz += dirZ * dv;
  }
}

export abstract class Enemy {
  public readonly archetype: EnemyArchetype;
  public readonly body: PhysicsBody;
  public readonly rootGroup: THREE.Group;
  public readonly baseScore: number;
  public readonly contactDamage: number;
  public readonly contactImpulse: number;
  public readonly burstColorHex: number;
  public readonly bodyY: number;

  public active = false;
  public isElite = false;
  public hp = 1;
  public maxHp = 1;
  public scaledVmax = 1;
  public contactCooldown = 0;

  protected hitFlashTimer = 0;
  protected readonly primaryMesh: THREE.Mesh;
  protected readonly baseMaterial: THREE.Material;
  protected readonly eliteMaterial: THREE.Material;
  protected readonly flashMaterial: THREE.Material;

  protected constructor(
    archetype: EnemyArchetype,
    physics: PhysicsWorld,
    scene: THREE.Scene,
    materials: SharedMaterials,
    radius: number,
    mass: number,
    baseScore: number,
    contactDamage: number,
    contactImpulse: number,
    burstColorHex: number,
    bodyY: number,
    primaryMesh: THREE.Mesh,
    baseMaterial: THREE.Material
  ) {
    this.archetype = archetype;
    this.baseScore = baseScore;
    this.contactDamage = contactDamage;
    this.contactImpulse = contactImpulse;
    this.burstColorHex = burstColorHex;
    this.bodyY = bodyY;
    this.primaryMesh = primaryMesh;
    this.baseMaterial = baseMaterial;
    this.eliteMaterial = materials.enemyElite;
    this.flashMaterial = materials.hitFlash;

    this.body = physics.createBody({
      kind: 'enemy',
      radius,
      mass,
      restitution: CFG.arena.restitutionEnemy,
      linearDamp: CFG.enemies.shared.linearDamp,
      quadraticDrag: CFG.enemies.shared.quadraticDrag,
      maxSpeed: CFG.enemies.shared.maxSpeedClamp,
      collideBodies: true,
      collideWalls: true,
      active: false,
    });

    this.rootGroup = new THREE.Group();
    this.rootGroup.visible = false;
    const shadow = materials.createBlobShadowMesh(radius);
    this.rootGroup.add(shadow);
    this.rootGroup.add(primaryMesh);
    scene.add(this.rootGroup);
  }

  public spawn(
    physics: PhysicsWorld,
    x: number,
    z: number,
    hpScale: number,
    vmaxScale: number,
    isElite = false
  ): void {
    physics.teleportBody(this.body, x, z);
    this.body.active = true;
    this.active = true;
    this.isElite = isElite;
    this.contactCooldown = 0;
    this.hitFlashTimer = 0;
    this.primaryMesh.material = isElite ? this.eliteMaterial : this.baseMaterial;
    const scale = isElite ? CFG.waves.eliteScale : 1;
    this.rootGroup.scale.set(scale, scale, scale);
    this.rootGroup.position.set(x, 0, z);
    this.rootGroup.visible = true;
    const effHpScale = isElite ? hpScale * CFG.waves.eliteHpMult : hpScale;
    const effVmaxScale = isElite
      ? vmaxScale * CFG.waves.eliteVmaxMult
      : vmaxScale;
    this.onSpawn(effHpScale, effVmaxScale);
  }

  public getEffectiveScore(): number {
    return this.isElite
      ? this.baseScore * CFG.waves.eliteScoreMult
      : this.baseScore;
  }

  public deactivate(): void {
    this.active = false;
    this.body.active = false;
    this.rootGroup.visible = false;
    this.onDeactivate();
  }

  public triggerHitFlash(): void {
    this.hitFlashTimer = CFG.enemies.shared.hitFlashDuration;
    this.primaryMesh.material = this.flashMaterial;
  }

  public stepBase(ctx: EnemyAIContext): void {
    if (!this.active) {
      return;
    }

    if (this.contactCooldown > 0) {
      this.contactCooldown = Math.max(0, this.contactCooldown - ctx.dt);
    }

    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - ctx.dt);
      if (this.hitFlashTimer <= 0) {
        this.primaryMesh.material = this.isElite
          ? this.eliteMaterial
          : this.baseMaterial;
      }
    }

    if (ctx.player.alive) {
      this.stepAI(ctx);
    }
  }

  public syncRender(alpha: number, frameDt: number): void {
    if (!this.active) {
      return;
    }
    const ix = this.body.prevX + (this.body.x - this.body.prevX) * alpha;
    const iz = this.body.prevZ + (this.body.z - this.body.prevZ) * alpha;
    this.rootGroup.position.set(ix, 0, iz);
    this.onRender(ix, iz, frameDt);
  }

  protected abstract onSpawn(hpScale: number, vmaxScale: number): void;
  protected abstract onDeactivate(): void;
  protected abstract stepAI(ctx: EnemyAIContext): void;
  protected abstract onRender(interpX: number, interpZ: number, frameDt: number): void;
}

export class ChaserEnemy extends Enemy {
  private aimYaw = 0;

  public constructor(
    physics: PhysicsWorld,
    scene: THREE.Scene,
    materials: SharedMaterials,
    sharedGeo: THREE.BufferGeometry
  ) {
    const cfg = CFG.enemies.chaser;
    const mesh = new THREE.Mesh(sharedGeo, materials.enemyChaser);
    mesh.position.y = cfg.bodyY;

    super(
      'chaser',
      physics,
      scene,
      materials,
      cfg.radius,
      cfg.mass,
      cfg.score,
      cfg.contactDmg,
      cfg.pushPlayer,
      CFG.art.enemyChaserColor,
      cfg.bodyY,
      mesh,
      materials.enemyChaser
    );
  }

  protected onSpawn(hpScale: number, vmaxScale: number): void {
    this.maxHp = CFG.enemies.chaser.hp * hpScale;
    this.hp = this.maxHp;
    this.scaledVmax = CFG.enemies.chaser.vmax * vmaxScale;
  }

  protected onDeactivate(): void {
    // No extra child objects
  }

  protected stepAI(ctx: EnemyAIContext): void {
    const dx = ctx.player.body.x - this.body.x;
    const dz = ctx.player.body.z - this.body.z;
    const dist = Math.hypot(dx, dz);
    if (dist > CFG.physics.epsilon) {
      const dirX = dx / dist;
      const dirZ = dz / dist;
      this.aimYaw = Math.atan2(dirX, dirZ);
      accelerateTowardSpeedCap(
        this.body,
        dirX,
        dirZ,
        CFG.enemies.chaser.accel,
        this.scaledVmax,
        ctx.dt
      );
    }
  }

  protected onRender(_interpX: number, _interpZ: number, _frameDt: number): void {
    this.primaryMesh.rotation.y = this.aimYaw;
  }
}

type SniperState = 'reposition' | 'telegraph';

export class SniperEnemy extends Enemy {
  private state: SniperState = 'reposition';
  private stateTimer = 0;
  private fireCooldownTimer = 0;
  private aimDirX = 0;
  private aimDirZ = 1;
  private strafeSign = 1;
  private telegraphDuration: number = CFG.enemies.sniper.laserTelegraph;

  private readonly laserMesh: THREE.Mesh;
  private readonly laserRayScratch: WallRayHit = {
    distance: 0,
    hitX: 0,
    hitZ: 0,
    normalX: 0,
    normalZ: 1,
    hitWall: false,
  };

  public constructor(
    physics: PhysicsWorld,
    scene: THREE.Scene,
    materials: SharedMaterials,
    sharedGeo: THREE.BufferGeometry,
    sharedLaserGeo: THREE.BufferGeometry
  ) {
    const cfg = CFG.enemies.sniper;
    const mesh = new THREE.Mesh(sharedGeo, materials.enemySniper);
    mesh.position.y = cfg.bodyY;

    super(
      'sniper',
      physics,
      scene,
      materials,
      cfg.radius,
      cfg.mass,
      cfg.score,
      0,
      0,
      CFG.art.enemySniperColor,
      cfg.bodyY,
      mesh,
      materials.enemySniper
    );

    this.laserMesh = new THREE.Mesh(sharedLaserGeo, materials.sniperLaser);
    this.laserMesh.visible = false;
    this.laserMesh.renderOrder = 3;
    scene.add(this.laserMesh);
  }

  protected onSpawn(hpScale: number, vmaxScale: number): void {
    const cfg = CFG.enemies.sniper;
    this.maxHp = cfg.hp * hpScale;
    this.hp = this.maxHp;
    this.scaledVmax = cfg.vmax * vmaxScale;
    this.state = 'reposition';
    this.stateTimer = 0;
    this.fireCooldownTimer = cfg.fireCooldown * HALF;
    this.strafeSign = Math.random() > HALF ? 1 : -1;
    this.laserMesh.visible = false;
  }

  protected onDeactivate(): void {
    this.laserMesh.visible = false;
  }

  protected stepAI(ctx: EnemyAIContext): void {
    const cfg = CFG.enemies.sniper;
    const dx = ctx.player.body.x - this.body.x;
    const dz = ctx.player.body.z - this.body.z;
    const dist = Math.hypot(dx, dz);
    const dirX = dist > CFG.physics.epsilon ? dx / dist : 0;
    const dirZ = dist > CFG.physics.epsilon ? dz / dist : 1;

    if (this.state === 'reposition') {
      this.fireCooldownTimer -= ctx.dt;
      const minBand = cfg.preferredDist - cfg.preferredDistBand;
      const maxBand = cfg.preferredDist + cfg.preferredDistBand;

      if (dist > maxBand) {
        accelerateTowardSpeedCap(
          this.body,
          dirX,
          dirZ,
          cfg.accel,
          this.scaledVmax,
          ctx.dt
        );
      } else if (dist < minBand) {
        const perpX = -dirZ * this.strafeSign;
        const perpZ = dirX * this.strafeSign;
        const moveX = -dirX * 0.8 + perpX * 0.6;
        const moveZ = -dirZ * 0.8 + perpZ * 0.6;
        const len = Math.hypot(moveX, moveZ);
        accelerateTowardSpeedCap(
          this.body,
          moveX / len,
          moveZ / len,
          cfg.accel,
          this.scaledVmax,
          ctx.dt
        );
      } else {
        const brake = Math.exp(-cfg.brakeDamp * ctx.dt);
        this.body.vx *= brake;
        this.body.vz *= brake;
      }

      const inPreferredRing = dist >= minBand && dist <= maxBand;
      if (
        (inPreferredRing && this.fireCooldownTimer <= 0) ||
        this.fireCooldownTimer <= -SNIPER_STALL_OVERTIME
      ) {
        this.state = 'telegraph';
        this.stateTimer = this.telegraphDuration;
        this.aimDirX = dirX;
        this.aimDirZ = dirZ;
      }
      this.laserMesh.visible = false;
    } else {
      const brake = Math.exp(-cfg.brakeDamp * ctx.dt);
      this.body.vx *= brake;
      this.body.vz *= brake;

      const trackBlend = 1 - Math.exp(-4.5 * ctx.dt);
      const nextX = this.aimDirX + (dirX - this.aimDirX) * trackBlend;
      const nextZ = this.aimDirZ + (dirZ - this.aimDirZ) * trackBlend;
      const aimLen = Math.hypot(nextX, nextZ);
      if (aimLen > CFG.physics.epsilon) {
        this.aimDirX = nextX / aimLen;
        this.aimDirZ = nextZ / aimLen;
      }

      this.stateTimer -= ctx.dt;
      if (this.stateTimer <= 0) {
        const muzzleX = this.body.x + this.aimDirX * (cfg.radius + 0.3);
        const muzzleZ = this.body.z + this.aimDirZ * (cfg.radius + 0.3);
        ctx.bullets.spawn(
          'enemy',
          muzzleX,
          cfg.boltY,
          muzzleZ,
          this.aimDirX * cfg.boltSpeed,
          this.aimDirZ * cfg.boltSpeed,
          cfg.boltRadius,
          cfg.boltLength,
          cfg.dmg,
          cfg.boltLife,
          CFG.art.sniperBoltColor
        );

        this.state = 'reposition';
        this.fireCooldownTimer = cfg.fireCooldown;
        this.laserMesh.visible = false;
      }
    }
  }

  protected onRender(
    interpX: number,
    interpZ: number,
    frameDt: number
  ): void {
    const cfg = CFG.enemies.sniper;
    this.primaryMesh.rotation.y += cfg.spinSpeed * frameDt;
    this.primaryMesh.rotation.x += cfg.spinSpeed * HALF * frameDt;

    if (this.state === 'telegraph') {
      raycastArenaWalls(
        interpX,
        interpZ,
        this.aimDirX,
        this.aimDirZ,
        cfg.laserRange,
        this.wallsRef,
        this.laserRayScratch
      );

      const endX = this.laserRayScratch.hitX;
      const endZ = this.laserRayScratch.hitZ;
      const len = this.laserRayScratch.distance;
      const midX = (interpX + endX) * HALF;
      const midZ = (interpZ + endZ) * HALF;

      const urgency =
        1 - Math.max(0, this.stateTimer / Math.max(CFG.physics.epsilon, this.telegraphDuration));
      const width =
        cfg.laserWidth + (cfg.laserLockWidth - cfg.laserWidth) * urgency * urgency;

      this.laserMesh.position.set(midX, cfg.laserY, midZ);
      this.laserMesh.rotation.y = Math.atan2(this.aimDirX, this.aimDirZ);
      this.laserMesh.scale.set(width, 1, Math.max(0.1, len));
      this.laserMesh.visible = true;
    } else {
      this.laserMesh.visible = false;
    }
  }

  private wallsRef: readonly WallSegment[] = [];

  public setWallsRef(walls: readonly WallSegment[]): void {
    this.wallsRef = walls;
  }

  public setTelegraphDuration(sec: number): void {
    this.telegraphDuration = sec;
  }
}

export class BruiserEnemy extends Enemy {
  private readonly coreMesh: THREE.Mesh;
  private aimYaw = 0;

  public constructor(
    physics: PhysicsWorld,
    scene: THREE.Scene,
    materials: SharedMaterials,
    sharedCubeGeo: THREE.BufferGeometry,
    sharedCoreGeo: THREE.BufferGeometry
  ) {
    const cfg = CFG.enemies.bruiser;
    const mesh = new THREE.Mesh(sharedCubeGeo, materials.enemyBruiser);
    mesh.position.y = cfg.bodyY;

    super(
      'bruiser',
      physics,
      scene,
      materials,
      cfg.radius,
      cfg.mass,
      cfg.score,
      cfg.contactDmg,
      cfg.shoveImpulse,
      CFG.art.enemyBruiserCoreColor,
      cfg.bodyY,
      mesh,
      materials.enemyBruiser
    );

    this.coreMesh = new THREE.Mesh(sharedCoreGeo, materials.enemyBruiserCore);
    this.coreMesh.position.y = cfg.bodyY;
    this.rootGroup.add(this.coreMesh);
  }

  protected onSpawn(hpScale: number, vmaxScale: number): void {
    const cfg = CFG.enemies.bruiser;
    this.maxHp = cfg.hp * hpScale;
    this.hp = this.maxHp;
    this.scaledVmax = cfg.vmax * vmaxScale;
  }

  protected onDeactivate(): void {
    // No external objects
  }

  protected stepAI(ctx: EnemyAIContext): void {
    const cfg = CFG.enemies.bruiser;
    const dx = ctx.player.body.x - this.body.x;
    const dz = ctx.player.body.z - this.body.z;
    const dist = Math.hypot(dx, dz);
    if (dist > CFG.physics.epsilon) {
      const dirX = dx / dist;
      const dirZ = dz / dist;
      this.aimYaw = Math.atan2(dirX, dirZ);
      accelerateTowardSpeedCap(
        this.body,
        dirX,
        dirZ,
        cfg.accel,
        this.scaledVmax,
        ctx.dt
      );
    }
  }

  protected onRender(_interpX: number, _interpZ: number, _frameDt: number): void {
    this.primaryMesh.rotation.y = this.aimYaw;
    this.coreMesh.rotation.y = this.aimYaw;
  }
}

interface PendingExplosion {
  x: number;
  z: number;
  radius: number;
  impulse: number;
  dmgToEnemies: number;
}

export class EnemyManager {
  public readonly onEnemyKilled = new TypedSignal<EnemyKillEvent>();
  public readonly onPlayerContactHit = new TypedSignal<PlayerHitByEnemyEvent>();
  public readonly onHitStopRequested = new TypedSignal<number>();

  private readonly allEnemies: Enemy[] = [];
  private readonly activeEnemies: Enemy[] = [];
  private readonly chaserPool: ChaserEnemy[] = [];
  private readonly sniperPool: SniperEnemy[] = [];
  private readonly bruiserPool: BruiserEnemy[] = [];
  private readonly bodyIdMap = new Map<number, Enemy>();

  private readonly explosionQueue: PendingExplosion[] = [];
  private readonly killEventScratch: EnemyKillEvent = {
    archetype: 'chaser',
    baseScore: 0,
    x: 0,
    z: 0,
    isBruiser: false,
  };
  private readonly contactEventScratch: PlayerHitByEnemyEvent = {
    dmg: 0,
    x: 0,
    z: 0,
  };
  private readonly aiCtxScratch: EnemyAIContext;

  private readonly physics: PhysicsWorld;
  private readonly materials: SharedMaterials;
  private readonly effects: EffectsManager;
  private readonly audio: SynthAudio;
  private readonly camera: ArenaCamera;
  private eliteClock = 0;

  public constructor(
    physics: PhysicsWorld,
    scene: THREE.Scene,
    materials: SharedMaterials,
    effects: EffectsManager,
    audio: SynthAudio,
    camera: ArenaCamera,
    player: Player,
    bullets: BulletPool
  ) {
    this.physics = physics;
    this.materials = materials;
    this.effects = effects;
    this.audio = audio;
    this.camera = camera;

    const chaserCfg = CFG.enemies.chaser;
    const chaserGeo = new THREE.ConeGeometry(
      chaserCfg.coneRadius,
      chaserCfg.coneHeight,
      chaserCfg.coneSegments
    );
    chaserGeo.rotateX(Math.PI * HALF);

    const sniperGeo = new THREE.OctahedronGeometry(CFG.enemies.sniper.octaRadius, 0);
    const sniperLaserGeo = new THREE.BoxGeometry(1, 0.05, 1);

    const bruiserCfg = CFG.enemies.bruiser;
    const bruiserCubeGeo = new THREE.BoxGeometry(
      bruiserCfg.cubeSize,
      bruiserCfg.cubeSize,
      bruiserCfg.cubeSize
    );
    const bruiserCoreGeo = new THREE.BoxGeometry(
      bruiserCfg.coreSize,
      bruiserCfg.cubeSize * 1.04,
      bruiserCfg.coreSize
    );

    const poolSize = CFG.pools.enemies;
    for (let i = 0; i < poolSize; i++) {
      const chaser = new ChaserEnemy(physics, scene, materials, chaserGeo);
      this.chaserPool.push(chaser);
      this.allEnemies.push(chaser);
      this.bodyIdMap.set(chaser.body.id, chaser);

      const sniper = new SniperEnemy(
        physics,
        scene,
        materials,
        sniperGeo,
        sniperLaserGeo
      );
      sniper.setWallsRef(physics.walls);
      this.sniperPool.push(sniper);
      this.allEnemies.push(sniper);
      this.bodyIdMap.set(sniper.body.id, sniper);

      const bruiser = new BruiserEnemy(
        physics,
        scene,
        materials,
        bruiserCubeGeo,
        bruiserCoreGeo
      );
      this.bruiserPool.push(bruiser);
      this.allEnemies.push(bruiser);
      this.bodyIdMap.set(bruiser.body.id, bruiser);
    }

    this.aiCtxScratch = {
      dt: CFG.sim.dt,
      player,
      walls: physics.walls,
      bullets,
    };

    physics.onBodiesCollide.on((ev) => {
      this.handlePhysicsCollision(ev, player);
    });
  }

  public clearAll(): void {
    for (let i = 0; i < this.activeEnemies.length; i++) {
      this.activeEnemies[i]!.deactivate();
    }
    this.activeEnemies.length = 0;
    this.explosionQueue.length = 0;
  }

  public getActiveCount(): number {
    return this.activeEnemies.length;
  }

  public getAllEnemies(): readonly Enemy[] {
    return this.activeEnemies;
  }

  public setSniperTelegraphDuration(sec: number): void {
    for (let i = 0; i < this.sniperPool.length; i++) {
      this.sniperPool[i]!.setTelegraphDuration(sec);
    }
  }

  public applyReviveShockwave(
    centerX: number,
    centerZ: number,
    radius: number,
    impulse: number
  ): void {
    for (let i = 0; i < this.activeEnemies.length; i++) {
      const e = this.activeEnemies[i]!;
      const dx = e.body.x - centerX;
      const dz = e.body.z - centerZ;
      const reach = radius + e.body.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq > reach * reach) {
        continue;
      }
      const dist = Math.sqrt(distSq);
      const nx = dist > CFG.physics.epsilon ? dx / dist : 1;
      const nz = dist > CFG.physics.epsilon ? dz / dist : 0;
      e.body.vx += nx * impulse * e.body.invMass;
      e.body.vz += nz * impulse * e.body.invMass;
      e.triggerHitFlash();
    }
  }

  public spawn(
    archetype: EnemyArchetype,
    x: number,
    z: number,
    hpScale: number,
    vmaxScale: number,
    isElite = false
  ): Enemy | null {
    const pool =
      archetype === 'chaser'
        ? this.chaserPool
        : archetype === 'sniper'
          ? this.sniperPool
          : this.bruiserPool;

    for (let i = 0; i < pool.length; i++) {
      const candidate = pool[i]!;
      if (!candidate.active) {
        candidate.spawn(this.physics, x, z, hpScale, vmaxScale, isElite);
        this.activeEnemies.push(candidate);
        return candidate;
      }
    }
    return null;
  }

  public damageEnemy(
    enemy: Enemy,
    dmg: number,
    knockImpulseX: number,
    knockImpulseZ: number,
    player: Player
  ): boolean {
    if (!enemy.active || dmg <= 0) {
      return false;
    }

    enemy.hp -= dmg;
    enemy.triggerHitFlash();
    enemy.body.vx += knockImpulseX * enemy.body.invMass;
    enemy.body.vz += knockImpulseZ * enemy.body.invMass;
    this.audio.hit(dmg);

    if (enemy.hp <= 0) {
      this.killEnemy(enemy, player);
      this.flushPendingExplosions(player);
      return true;
    }
    return false;
  }

  public applyRadialAoE(
    centerX: number,
    centerZ: number,
    radius: number,
    dmgToEnemies: number,
    radialImpulse: number,
    player: Player
  ): void {
    const radiusSq = radius * radius;
    for (let i = this.activeEnemies.length - 1; i >= 0; i--) {
      const e = this.activeEnemies[i];
      if (!e || !e.active) {
        continue;
      }
      const dx = e.body.x - centerX;
      const dz = e.body.z - centerZ;
      const distSq = dx * dx + dz * dz;
      const reach = radius + e.body.radius;
      if (distSq > reach * reach) {
        continue;
      }

      const dist = Math.sqrt(distSq);
      const nx = dist > CFG.physics.epsilon ? dx / dist : 1;
      const nz = dist > CFG.physics.epsilon ? dz / dist : 0;
      const falloff = Math.max(0.35, 1 - dist / (reach + CFG.physics.epsilon));
      const imp = radialImpulse * falloff;

      e.hp -= dmgToEnemies;
      e.triggerHitFlash();
      e.body.vx += nx * imp * e.body.invMass;
      e.body.vz += nz * imp * e.body.invMass;

      if (e.hp <= 0) {
        this.killEnemy(e, player);
      }
    }

    if (player.alive) {
      const pdx = player.body.x - centerX;
      const pdz = player.body.z - centerZ;
      const pDistSq = pdx * pdx + pdz * pdz;
      if (pDistSq <= radiusSq * 1.4) {
        const pDist = Math.sqrt(pDistSq);
        const pnx = pDist > CFG.physics.epsilon ? pdx / pDist : 0;
        const pnz = pDist > CFG.physics.epsilon ? pdz / pDist : 1;
        const falloff = Math.max(0.25, 1 - pDist / (radius * 1.2));
        player.applyImpulse(pnx * radialImpulse * falloff, pnz * radialImpulse * falloff);
      }
    }

    this.flushPendingExplosions(player);
  }

  public applyRailgunHitscan(
    startX: number,
    startZ: number,
    endX: number,
    endZ: number,
    halfWidth: number,
    dmg: number,
    player: Player
  ): number {
    const segX = endX - startX;
    const segZ = endZ - startZ;
    const segLenSq = segX * segX + segZ * segZ;
    if (segLenSq <= CFG.physics.epsilon) {
      return 0;
    }
    const segLen = Math.sqrt(segLenSq);
    const dirX = segX / segLen;
    const dirZ = segZ / segLen;

    let kills = 0;
    for (let i = this.activeEnemies.length - 1; i >= 0; i--) {
      const e = this.activeEnemies[i];
      if (!e || !e.active) {
        continue;
      }

      const relX = e.body.x - startX;
      const relZ = e.body.z - startZ;
      const t = Math.max(0, Math.min(1, (relX * segX + relZ * segZ) / segLenSq));
      const closestX = startX + t * segX;
      const closestZ = startZ + t * segZ;
      const dx = e.body.x - closestX;
      const dz = e.body.z - closestZ;
      const hitRadius = e.body.radius + halfWidth;

      if (dx * dx + dz * dz <= hitRadius * hitRadius) {
        const killed = this.damageEnemy(e, dmg, dirX * 10, dirZ * 10, player);
        if (killed) {
          kills++;
        }
      }
    }

    if (kills >= 2) {
      this.onHitStopRequested.emit(CFG.weapons.railgun.multiKillHitStopSec);
    }
    return kills;
  }

  public fixedUpdate(dt: number, player: Player, bullets: BulletPool): void {
    this.aiCtxScratch.dt = dt;
    this.aiCtxScratch.player = player;
    this.aiCtxScratch.bullets = bullets;

    for (let i = 0; i < this.activeEnemies.length; i++) {
      this.activeEnemies[i]!.stepBase(this.aiCtxScratch);
    }

    this.resolveBulletCollisions(bullets, player);
  }

  public renderUpdate(alpha: number, frameDt: number): void {
    this.eliteClock += frameDt;
    this.materials.updateElitePulse(this.eliteClock);
    for (let i = 0; i < this.activeEnemies.length; i++) {
      this.activeEnemies[i]!.syncRender(alpha, frameDt);
    }
  }

  private resolveBulletCollisions(bullets: BulletPool, player: Player): void {
    if (bullets.getActiveCount() === 0) {
      return;
    }
    const slots = bullets.slots;
    for (let i = 0; i < slots.length; i++) {
      const b = slots[i]!;
      if (!b.active) {
        continue;
      }

      if (b.owner === 'player') {
        for (let j = this.activeEnemies.length - 1; j >= 0; j--) {
          const e = this.activeEnemies[j];
          if (!e || !e.active) {
            continue;
          }
          const dx = e.body.x - b.x;
          const dz = e.body.z - b.z;
          const hitR = e.body.radius + b.radius;
          if (dx * dx + dz * dz <= hitR * hitR) {
            const bSpeed = Math.hypot(b.vx, b.vz);
            const kx = bSpeed > CFG.physics.epsilon ? (b.vx / bSpeed) * 1.8 : 0;
            const kz = bSpeed > CFG.physics.epsilon ? (b.vz / bSpeed) * 1.8 : 0;
            this.effects.spawnWallSparks(b.x, b.y, b.z, -kx, -kz, b.colorHex);
            bullets.deactivateSlot(i);
            this.damageEnemy(e, b.dmg, kx, kz, player);
            break;
          }
        }
      } else if (player.alive) {
        const dx = player.body.x - b.x;
        const dz = player.body.z - b.z;
        const hitR = player.body.radius + b.radius;
        if (dx * dx + dz * dz <= hitR * hitR) {
          bullets.deactivateSlot(i);
          this.effects.spawnWallSparks(b.x, b.y, b.z, dx, dz, b.colorHex);
          this.contactEventScratch.dmg = b.dmg;
          this.contactEventScratch.x = player.body.x;
          this.contactEventScratch.z = player.body.z;
          this.onPlayerContactHit.emit(this.contactEventScratch);
        }
      }
    }
  }

  private handlePhysicsCollision(ev: BodiesCollideEvent, player: Player): void {
    if (!player.alive) {
      return;
    }

    let enemyBody: PhysicsBody | null = null;
    let pushX = 0;
    let pushZ = 0;

    if (ev.a.id === player.body.id && ev.b.kind === 'enemy') {
      enemyBody = ev.b;
      pushX = -ev.normalX;
      pushZ = -ev.normalZ;
    } else if (ev.b.id === player.body.id && ev.a.kind === 'enemy') {
      enemyBody = ev.a;
      pushX = ev.normalX;
      pushZ = ev.normalZ;
    }

    if (!enemyBody) {
      return;
    }

    const enemy = this.bodyIdMap.get(enemyBody.id);
    if (!enemy || !enemy.active || enemy.contactCooldown > 0) {
      return;
    }

    enemy.contactCooldown = CFG.enemies.shared.contactCooldown;

    if (enemy.contactImpulse > 0) {
      player.applyImpulse(
        pushX * enemy.contactImpulse,
        pushZ * enemy.contactImpulse
      );
    }

    if (enemy.contactDamage > 0) {
      this.contactEventScratch.dmg = enemy.contactDamage;
      this.contactEventScratch.x = player.body.x;
      this.contactEventScratch.z = player.body.z;
      this.onPlayerContactHit.emit(this.contactEventScratch);
    }
  }

  private killEnemy(enemy: Enemy, _player: Player): void {
    const ex = enemy.body.x;
    const ez = enemy.body.z;
    const isBruiser = enemy.archetype === 'bruiser';
    const score = enemy.getEffectiveScore();
    const color = enemy.burstColorHex;
    const y = enemy.bodyY;

    enemy.deactivate();
    const activeIdx = this.activeEnemies.indexOf(enemy);
    if (activeIdx !== -1) {
      const last = this.activeEnemies.pop()!;
      if (activeIdx < this.activeEnemies.length) {
        this.activeEnemies[activeIdx] = last;
      }
    }
    this.effects.spawnEnemyBurst(ex, y, ez, color);

    this.killEventScratch.archetype = enemy.archetype;
    this.killEventScratch.baseScore = score;
    this.killEventScratch.x = ex;
    this.killEventScratch.z = ez;
    this.killEventScratch.isBruiser = isBruiser;
    this.onEnemyKilled.emit(this.killEventScratch);

    if (isBruiser) {
      this.onHitStopRequested.emit(CFG.enemies.bruiser.killHitStopMs * MS_TO_SEC);
      this.explosionQueue.push({
        x: ex,
        z: ez,
        radius: CFG.enemies.bruiser.explosionRadius,
        impulse: CFG.enemies.bruiser.explosionImpulse,
        dmgToEnemies: CFG.enemies.bruiser.explosionDmg,
      });
    }
  }

  private flushPendingExplosions(player: Player): void {
    while (this.explosionQueue.length > 0) {
      const exp = this.explosionQueue.shift()!;
      this.effects.spawnExplosion(exp.x, exp.z, exp.radius);
      this.audio.explosion();
      this.camera.addTrauma(CFG.camera.trauma.explosion);
      this.applyRadialAoE(
        exp.x,
        exp.z,
        exp.radius,
        exp.dmgToEnemies,
        exp.impulse,
        player
      );
    }
  }
}
