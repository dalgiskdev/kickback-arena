import * as THREE from 'three';
import { CFG } from '../config';
import { SynthAudio } from '../audio/synth';
import { ArenaCamera } from '../render/camera';
import { SharedMaterials } from '../render/materials';
import { EffectsManager } from './particles';
import { WallSegment } from './physics';

export type BulletOwner = 'player' | 'enemy';
export type WeaponId = 'shotgun' | 'minigun' | 'railgun';

export interface BulletSlot {
  active: boolean;
  owner: BulletOwner;
  x: number;
  z: number;
  prevX: number;
  prevZ: number;
  vx: number;
  vz: number;
  y: number;
  radius: number;
  length: number;
  dmg: number;
  life: number;
  colorHex: number;
}

export interface WallRayHit {
  distance: number;
  hitX: number;
  hitZ: number;
  normalX: number;
  normalZ: number;
  hitWall: boolean;
}

export function raycastArenaWalls(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  maxRange: number,
  walls: readonly WallSegment[],
  out: WallRayHit
): void {
  let bestT = maxRange;
  let bestNx = -dirX;
  let bestNz = -dirZ;
  let hitWall = false;

  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]!;
    const denom = dirX * w.nx + dirZ * w.nz;
    if (denom < -CFG.physics.epsilon) {
      const signedDist = (originX - w.ax) * w.nx + (originZ - w.az) * w.nz;
      const t = -signedDist / denom;
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestNx = w.nx;
        bestNz = w.nz;
        hitWall = true;
      }
    }
  }

  out.distance = bestT;
  out.hitX = originX + dirX * bestT;
  out.hitZ = originZ + dirZ * bestT;
  out.normalX = bestNx;
  out.normalZ = bestNz;
  out.hitWall = hitWall;
}

const DEG_TO_RAD = Math.PI / 180;
const JITTER_FRACTION = 0.25;
const HALF = 0.5;

export class BulletPool {
  public readonly slots: BulletSlot[] = [];
  private readonly slotR: Float32Array;
  private readonly slotG: Float32Array;
  private readonly slotB: Float32Array;
  private readonly instancedMesh: THREE.InstancedMesh;
  private cursor = 0;
  private activeCount = 0;

  private readonly dummyColor = new THREE.Color();

  public constructor(scene: THREE.Scene, materials: SharedMaterials) {
    const count = CFG.pools.bullets;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    this.instancedMesh = new THREE.InstancedMesh(geo, materials.bulletInstanced, count);
    this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedMesh.frustumCulled = false;

    this.slotR = new Float32Array(count);
    this.slotG = new Float32Array(count);
    this.slotB = new Float32Array(count);

    const defaultColor = new THREE.Color(CFG.art.shotgunPelletColor);
    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < count; i++) {
      this.slots.push({
        active: false,
        owner: 'player',
        x: 0,
        z: 0,
        prevX: 0,
        prevZ: 0,
        vx: 0,
        vz: 0,
        y: CFG.weapons.shotgun.bulletY,
        radius: CFG.weapons.shotgun.pelletRadius,
        length: CFG.weapons.shotgun.pelletLength,
        dmg: CFG.weapons.shotgun.dmg,
        life: 0,
        colorHex: CFG.art.shotgunPelletColor,
      });
      this.slotR[i] = defaultColor.r;
      this.slotG[i] = defaultColor.g;
      this.slotB[i] = defaultColor.b;
      this.instancedMesh.setMatrixAt(i, zeroMatrix);
      this.instancedMesh.setColorAt(i, defaultColor);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
    this.instancedMesh.count = 0;
    this.instancedMesh.visible = false;
    scene.add(this.instancedMesh);
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public clearAll(): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i]!.active = false;
    }
    this.activeCount = 0;
    this.instancedMesh.count = 0;
    this.instancedMesh.visible = false;
  }

  public deactivateSlot(index: number): void {
    const slot = this.slots[index];
    if (slot && slot.active) {
      slot.active = false;
      this.activeCount = Math.max(0, this.activeCount - 1);
    }
  }

  public spawn(
    owner: BulletOwner,
    x: number,
    y: number,
    z: number,
    vx: number,
    vz: number,
    radius: number,
    length: number,
    dmg: number,
    life: number,
    colorHex: number
  ): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.slots.length;

    const b = this.slots[idx]!;
    if (!b.active) {
      this.activeCount++;
    }
    b.active = true;
    b.owner = owner;
    b.x = x;
    b.z = z;
    b.prevX = x;
    b.prevZ = z;
    b.vx = vx;
    b.vz = vz;
    b.y = y;
    b.radius = radius;
    b.length = length;
    b.dmg = dmg;
    b.life = life;
    b.colorHex = colorHex;

    this.dummyColor.setHex(colorHex);
    this.slotR[idx] = this.dummyColor.r;
    this.slotG[idx] = this.dummyColor.g;
    this.slotB[idx] = this.dummyColor.b;
  }

  public fixedUpdate(
    dt: number,
    walls: readonly WallSegment[],
    effects: EffectsManager
  ): void {
    if (this.activeCount === 0) {
      return;
    }
    const wallCount = walls.length;
    for (let i = 0; i < this.slots.length; i++) {
      const b = this.slots[i]!;
      if (!b.active) {
        continue;
      }

      b.prevX = b.x;
      b.prevZ = b.z;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      b.life -= dt;

      if (b.life <= 0) {
        b.active = false;
        this.activeCount = Math.max(0, this.activeCount - 1);
        continue;
      }

      for (let w = 0; w < wallCount; w++) {
        const wall = walls[w]!;
        const apx = b.x - wall.ax;
        const apz = b.z - wall.az;
        const signedInward = apx * wall.nx + apz * wall.nz;
        if (signedInward <= b.radius) {
          effects.spawnWallSparks(b.x, b.y, b.z, wall.nx, wall.nz, b.colorHex);
          b.active = false;
          this.activeCount = Math.max(0, this.activeCount - 1);
          break;
        }
      }
    }
  }

  public renderUpdate(alpha: number): void {
    if (this.activeCount === 0) {
      if (this.instancedMesh.visible) {
        this.instancedMesh.count = 0;
        this.instancedMesh.visible = false;
      }
      return;
    }

    const matArr = this.instancedMesh.instanceMatrix.array as Float32Array;
    const colorAttr = this.instancedMesh.instanceColor;
    const colArr = colorAttr ? (colorAttr.array as Float32Array) : null;

    let writeIdx = 0;
    for (let i = 0; i < this.slots.length; i++) {
      const b = this.slots[i]!;
      if (!b.active) {
        continue;
      }

      const ix = b.prevX + (b.x - b.prevX) * alpha;
      const iz = b.prevZ + (b.z - b.prevZ) * alpha;
      const speed = Math.hypot(b.vx, b.vz);
      const sinYaw = speed > CFG.physics.epsilon ? b.vx / speed : 0;
      const cosYaw = speed > CFG.physics.epsilon ? b.vz / speed : 1;
      const diameter = b.radius * 2;
      const len = b.length;

      // Column-major 4x4 matrix: T(ix, b.y, iz) * Ry(yaw) * S(diameter, diameter, len)
      const m = writeIdx * 16;
      matArr[m] = cosYaw * diameter;
      matArr[m + 1] = 0;
      matArr[m + 2] = -sinYaw * diameter;
      matArr[m + 3] = 0;
      matArr[m + 4] = 0;
      matArr[m + 5] = diameter;
      matArr[m + 6] = 0;
      matArr[m + 7] = 0;
      matArr[m + 8] = sinYaw * len;
      matArr[m + 9] = 0;
      matArr[m + 10] = cosYaw * len;
      matArr[m + 11] = 0;
      matArr[m + 12] = ix;
      matArr[m + 13] = b.y;
      matArr[m + 14] = iz;
      matArr[m + 15] = 1;

      if (colArr) {
        const c = writeIdx * 3;
        colArr[c] = this.slotR[i]!;
        colArr[c + 1] = this.slotG[i]!;
        colArr[c + 2] = this.slotB[i]!;
      }

      writeIdx++;
    }

    this.instancedMesh.count = writeIdx;
    this.instancedMesh.visible = writeIdx > 0;
    if (writeIdx > 0) {
      this.instancedMesh.instanceMatrix.clearUpdateRanges();
      this.instancedMesh.instanceMatrix.addUpdateRange(0, writeIdx * 16);
      this.instancedMesh.instanceMatrix.needsUpdate = true;
      if (colorAttr) {
        colorAttr.clearUpdateRanges();
        colorAttr.addUpdateRange(0, writeIdx * 3);
        colorAttr.needsUpdate = true;
      }
    }
  }
}

export type RailgunHitscanHandler = (
  startX: number,
  startZ: number,
  endX: number,
  endZ: number,
  halfWidth: number,
  dmg: number
) => void;

export interface WeaponFireContext {
  originX: number;
  originZ: number;
  aimDirX: number;
  aimDirZ: number;
  fireHeld: boolean;
  walls: readonly WallSegment[];
  bullets: BulletPool;
  effects: EffectsManager;
  camera: ArenaCamera;
  audio: SynthAudio;
  onRailgunHitscan: RailgunHitscanHandler;
}

export interface Weapon {
  readonly id: WeaponId;
  readonly name: string;
  ammo: number;
  readonly maxAmmo: number;
  readonly recoilImpulse: number;
  reset(): void;
  isReady(): boolean;
  getChargeRatio(): number;
  update(dt: number, ctx: WeaponFireContext): number;
  tryFire(ctx: WeaponFireContext): number;
}

export class ShotgunWeapon implements Weapon {
  public readonly id: WeaponId = 'shotgun';
  public readonly name = 'SHOTGUN';
  public ammo = Number.POSITIVE_INFINITY;
  public readonly maxAmmo = Number.POSITIVE_INFINITY;
  public readonly recoilImpulse = CFG.weapons.shotgun.recoilImpulse;

  private cooldown = 0;

  public reset(): void {
    this.cooldown = 0;
    this.ammo = Number.POSITIVE_INFINITY;
  }

  public grantCooldown(sec: number): void {
    this.cooldown = Math.max(this.cooldown, sec);
  }

  public isReady(): boolean {
    return this.cooldown <= 0;
  }

  public getChargeRatio(): number {
    return 0;
  }

  public update(dt: number): number {
    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dt);
    }
    return 0;
  }

  public tryFire(ctx: WeaponFireContext): number {
    if (this.cooldown > 0) {
      return 0;
    }

    const cfg = CFG.weapons.shotgun;
    this.cooldown = cfg.cooldown;

    const muzzleX = ctx.originX + ctx.aimDirX * cfg.muzzleOffset;
    const muzzleZ = ctx.originZ + ctx.aimDirZ * cfg.muzzleOffset;
    const baseAngle = Math.atan2(ctx.aimDirZ, ctx.aimDirX);
    const maxSpreadRad = cfg.spreadDeg * DEG_TO_RAD;
    const count = cfg.pellets;
    const step = count > 1 ? (maxSpreadRad * 2) / (count - 1) : 0;

    for (let i = 0; i < count; i++) {
      const baseOffset = count > 1 ? -maxSpreadRad + step * i : 0;
      const jitter = (Math.random() * 2 - 1) * step * JITTER_FRACTION;
      const spreadOffset = Math.max(
        -maxSpreadRad,
        Math.min(maxSpreadRad, baseOffset + jitter)
      );
      const angle = baseAngle + spreadOffset;
      const vx = Math.cos(angle) * cfg.pelletSpeed;
      const vz = Math.sin(angle) * cfg.pelletSpeed;

      ctx.bullets.spawn(
        'player',
        muzzleX,
        cfg.bulletY,
        muzzleZ,
        vx,
        vz,
        cfg.pelletRadius,
        cfg.pelletLength,
        cfg.dmg,
        cfg.pelletLife,
        CFG.art.shotgunPelletColor
      );
    }

    ctx.effects.spawnMuzzleFlash(muzzleX, cfg.bulletY, muzzleZ);
    ctx.camera.addTrauma(CFG.camera.trauma.shotgun);
    ctx.audio.shotgun();

    return this.recoilImpulse;
  }
}

export class MinigunWeapon implements Weapon {
  public readonly id: WeaponId = 'minigun';
  public readonly name = 'MINIGUN';
  public ammo: number = CFG.weapons.minigun.ammo;
  public readonly maxAmmo = CFG.weapons.minigun.ammo;
  public readonly recoilImpulse = CFG.weapons.minigun.recoilImpulse;

  private shotCooldown = 0;

  public reset(): void {
    this.ammo = CFG.weapons.minigun.ammo;
    this.shotCooldown = 0;
  }

  public isReady(): boolean {
    return this.ammo > 0;
  }

  public getChargeRatio(): number {
    return 0;
  }

  public update(dt: number, ctx: WeaponFireContext): number {
    if (this.shotCooldown > 0) {
      this.shotCooldown -= dt;
      if (!ctx.fireHeld && this.shotCooldown < 0) {
        this.shotCooldown = 0;
      }
    }
    return 0;
  }

  public tryFire(ctx: WeaponFireContext): number {
    const cfg = CFG.weapons.minigun;
    if (this.ammo <= 0) {
      return 0;
    }

    const interval = 1 / cfg.fireRate;
    let totalRecoil = 0;
    const muzzleX = ctx.originX + ctx.aimDirX * cfg.muzzleOffset;
    const muzzleZ = ctx.originZ + ctx.aimDirZ * cfg.muzzleOffset;
    const baseAngle = Math.atan2(ctx.aimDirZ, ctx.aimDirX);
    const maxSpreadRad = cfg.spreadDeg * DEG_TO_RAD;

    while (this.shotCooldown <= 0 && this.ammo > 0) {
      this.shotCooldown += interval;
      this.ammo--;

      const spread = (Math.random() * 2 - 1) * maxSpreadRad;
      const angle = baseAngle + spread;
      const vx = Math.cos(angle) * cfg.bulletSpeed;
      const vz = Math.sin(angle) * cfg.bulletSpeed;

      ctx.bullets.spawn(
        'player',
        muzzleX,
        cfg.bulletY,
        muzzleZ,
        vx,
        vz,
        cfg.bulletRadius,
        cfg.bulletLength,
        cfg.dmg,
        cfg.life,
        CFG.art.minigunBulletColor
      );

      ctx.effects.spawnMuzzleFlash(
        muzzleX,
        cfg.bulletY,
        muzzleZ,
        CFG.art.minigunBulletColor,
        0.72
      );
      ctx.camera.addTrauma(CFG.camera.trauma.minigun);
      ctx.audio.minigun();
      totalRecoil += this.recoilImpulse;
    }

    return totalRecoil;
  }
}

export class RailgunWeapon implements Weapon {
  public readonly id: WeaponId = 'railgun';
  public readonly name = 'RAILGUN';
  public ammo: number = CFG.weapons.railgun.ammo;
  public readonly maxAmmo = CFG.weapons.railgun.ammo;
  public readonly recoilImpulse = CFG.weapons.railgun.recoilImpulse;

  private cooldown = 0;
  private charging = false;
  private chargeElapsed = 0;
  private readonly rayHitScratch: WallRayHit = {
    distance: 0,
    hitX: 0,
    hitZ: 0,
    normalX: 0,
    normalZ: 1,
    hitWall: false,
  };

  public reset(): void {
    this.ammo = CFG.weapons.railgun.ammo;
    this.cooldown = 0;
    this.charging = false;
    this.chargeElapsed = 0;
  }

  public isReady(): boolean {
    return this.ammo > 0 && (this.cooldown <= 0 || this.charging);
  }

  public getChargeRatio(): number {
    if (!this.charging) {
      return 0;
    }
    return Math.min(1, this.chargeElapsed / CFG.weapons.railgun.chargeGlow);
  }

  public update(dt: number, ctx: WeaponFireContext): number {
    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dt);
    }

    if (!this.charging) {
      return 0;
    }

    const cfg = CFG.weapons.railgun;
    this.chargeElapsed += dt;
    if (this.chargeElapsed < cfg.chargeGlow) {
      return 0;
    }

    this.charging = false;
    this.chargeElapsed = 0;
    this.cooldown = cfg.cooldown;
    this.ammo = Math.max(0, this.ammo - 1);

    const muzzleX = ctx.originX + ctx.aimDirX * cfg.muzzleOffset;
    const muzzleZ = ctx.originZ + ctx.aimDirZ * cfg.muzzleOffset;

    raycastArenaWalls(
      muzzleX,
      muzzleZ,
      ctx.aimDirX,
      ctx.aimDirZ,
      cfg.range,
      ctx.walls,
      this.rayHitScratch
    );

    ctx.onRailgunHitscan(
      muzzleX,
      muzzleZ,
      this.rayHitScratch.hitX,
      this.rayHitScratch.hitZ,
      cfg.beamWidth * HALF,
      cfg.dmg
    );

    ctx.effects.spawnRailBeam(
      muzzleX,
      muzzleZ,
      this.rayHitScratch.hitX,
      this.rayHitScratch.hitZ,
      cfg.bulletY
    );
    ctx.effects.spawnMuzzleFlash(
      muzzleX,
      cfg.bulletY,
      muzzleZ,
      CFG.art.pickupRailgunColor,
      2.1
    );

    if (this.rayHitScratch.hitWall) {
      ctx.effects.spawnWallSparks(
        this.rayHitScratch.hitX,
        cfg.bulletY,
        this.rayHitScratch.hitZ,
        this.rayHitScratch.normalX,
        this.rayHitScratch.normalZ,
        CFG.art.railBeamOuterColor
      );
    }

    ctx.camera.addTrauma(CFG.camera.trauma.railgun);
    ctx.camera.triggerFovKick(
      CFG.camera.railgunFovKickDeg,
      CFG.camera.railgunFovKickDuration
    );
    ctx.audio.railgun();

    return this.recoilImpulse;
  }

  public tryFire(ctx: WeaponFireContext): number {
    if (this.charging || this.cooldown > 0 || this.ammo <= 0) {
      return 0;
    }
    this.charging = true;
    this.chargeElapsed = 0;
    ctx.audio.railgunCharge();
    return 0;
  }
}

export class WeaponSystem {
  private readonly bullets: BulletPool;
  private readonly shotgun = new ShotgunWeapon();
  private readonly minigun = new MinigunWeapon();
  private readonly railgun = new RailgunWeapon();
  private activeWeapon: Weapon;

  public constructor(bullets: BulletPool) {
    this.bullets = bullets;
    this.activeWeapon = this.shotgun;
  }

  public reset(): void {
    this.shotgun.reset();
    this.minigun.reset();
    this.railgun.reset();
    this.activeWeapon = this.shotgun;
    this.bullets.clearAll();
  }

  public equip(id: WeaponId): void {
    if (id === 'minigun') {
      this.minigun.reset();
      this.activeWeapon = this.minigun;
    } else if (id === 'railgun') {
      this.railgun.reset();
      this.activeWeapon = this.railgun;
    } else {
      this.shotgun.reset();
      this.activeWeapon = this.shotgun;
    }
  }

  public getActiveWeapon(): Weapon {
    return this.activeWeapon;
  }

  public getCurrentRecoilImpulse(): number {
    return this.activeWeapon.recoilImpulse;
  }

  public isReady(): boolean {
    return this.activeWeapon.isReady();
  }

  public getChargeRatio(): number {
    return this.activeWeapon.getChargeRatio();
  }

  public stepAndFire(dt: number, ctx: WeaponFireContext): number {
    let impulse = this.activeWeapon.update(dt, ctx);

    if (ctx.fireHeld) {
      impulse += this.activeWeapon.tryFire(ctx);
    }

    if (this.activeWeapon.id !== 'shotgun' && this.activeWeapon.ammo <= 0) {
      const switchDelay =
        this.activeWeapon.id === 'railgun'
          ? CFG.weapons.railgun.emptySwitchDelay
          : CFG.weapons.minigun.emptySwitchDelay;
      this.shotgun.reset();
      this.shotgun.grantCooldown(switchDelay);
      this.activeWeapon = this.shotgun;
    }

    return impulse;
  }
}
