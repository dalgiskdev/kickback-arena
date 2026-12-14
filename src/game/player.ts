import * as THREE from 'three';
import { CFG } from '../config';
import { SynthAudio } from '../audio/synth';
import { ArenaCamera } from '../render/camera';
import { SharedMaterials } from '../render/materials';
import { EffectsManager } from './particles';
import { PhysicsBody, PhysicsWorld, WallSegment } from './physics';
import {
  BulletPool,
  RailgunHitscanHandler,
  WeaponFireContext,
  WeaponSystem,
} from './weapons';

const HALF = 0.5;
const TWO_PI = Math.PI * 2;

export class Player {
  public readonly body: PhysicsBody;
  public readonly rootGroup: THREE.Group;

  public aimDirX = 0;
  public aimDirZ = -1;
  public shotsFired = 0;
  public hp: number = CFG.player.hp;
  public readonly maxHp: number = CFG.player.hp;
  public alive = true;

  private invulnTimer = 0;
  private timeSinceDamaged = 0;
  private skidTimer = 0;
  private driftSprayTimer = 0;
  private interpX = 0;
  private interpZ = 0;

  private readonly materials: SharedMaterials;
  private readonly facingGroup: THREE.Group;
  private readonly capsuleMesh: THREE.Mesh;
  private readonly chargeOrbMesh: THREE.Mesh;
  private readonly recoilArrowGroup: THREE.Group;
  private readonly arrowShaftMesh: THREE.Mesh;
  private readonly arrowHeadMesh: THREE.Mesh;

  private readonly fireCtxScratch: WeaponFireContext;

  public constructor(
    physics: PhysicsWorld,
    scene: THREE.Scene,
    materials: SharedMaterials,
    bullets: BulletPool,
    effects: EffectsManager,
    camera: ArenaCamera,
    audio: SynthAudio,
    walls: readonly WallSegment[],
    onRailgunHitscan: RailgunHitscanHandler
  ) {
    this.materials = materials;
    this.body = physics.createBody({
      kind: 'player',
      x: 0,
      z: 0,
      radius: CFG.player.radius,
      mass: CFG.player.mass,
      restitution: CFG.arena.restitutionPlayer,
      linearDamp: CFG.player.linearDamp,
      quadraticDrag: CFG.player.quadraticDrag,
      maxSpeed: CFG.player.maxSpeed,
      collideBodies: true,
      collideWalls: true,
    });

    this.rootGroup = new THREE.Group();
    scene.add(this.rootGroup);

    const shadow = materials.createBlobShadowMesh(CFG.player.radius);
    this.rootGroup.add(shadow);

    this.facingGroup = new THREE.Group();
    this.rootGroup.add(this.facingGroup);

    const capsuleGeo = new THREE.CapsuleGeometry(
      CFG.player.capsuleRadius,
      CFG.player.capsuleLength,
      CFG.player.capsuleCapSegments,
      CFG.player.capsuleRadialSegments
    );
    this.capsuleMesh = new THREE.Mesh(capsuleGeo, materials.playerBody);
    this.capsuleMesh.position.y = CFG.player.bodyCenterY;
    this.facingGroup.add(this.capsuleMesh);

    const visorGeo = new THREE.BoxGeometry(
      CFG.player.visorWidth,
      CFG.player.visorHeight,
      CFG.player.visorDepth
    );
    const visorMesh = new THREE.Mesh(visorGeo, materials.playerVisor);
    visorMesh.position.set(0, CFG.player.visorY, CFG.player.visorZ);
    this.facingGroup.add(visorMesh);

    const barrelGeo = new THREE.CylinderGeometry(
      CFG.player.gunBarrelRadiusTop,
      CFG.player.gunBarrelRadiusBottom,
      CFG.player.gunBarrelLength,
      CFG.player.gunBarrelSegments
    );
    barrelGeo.rotateX(Math.PI * HALF);
    const barrelMesh = new THREE.Mesh(barrelGeo, materials.playerGun);
    barrelMesh.position.set(0, CFG.player.gunY, CFG.player.gunForwardOffset);
    this.facingGroup.add(barrelMesh);

    const orbGeo = new THREE.SphereGeometry(CFG.player.chargeOrbRadius, 12, 10);
    this.chargeOrbMesh = new THREE.Mesh(orbGeo, materials.playerChargeOrb);
    this.chargeOrbMesh.position.set(0, CFG.player.gunY, CFG.player.chargeOrbOffset);
    this.chargeOrbMesh.visible = false;
    this.facingGroup.add(this.chargeOrbMesh);

    this.recoilArrowGroup = new THREE.Group();
    this.recoilArrowGroup.position.y = CFG.player.recoilArrowY;
    this.rootGroup.add(this.recoilArrowGroup);

    const shaftGeo = new THREE.BoxGeometry(
      CFG.player.recoilArrowShaftWidth,
      CFG.player.recoilArrowShaftThickness,
      1
    );
    this.arrowShaftMesh = new THREE.Mesh(shaftGeo, materials.recoilArrow);
    this.arrowShaftMesh.renderOrder = 2;
    this.recoilArrowGroup.add(this.arrowShaftMesh);

    const headGeo = new THREE.ConeGeometry(
      CFG.player.recoilArrowHeadRadius,
      CFG.player.recoilArrowHeadLength,
      CFG.player.recoilArrowHeadSegments
    );
    headGeo.rotateX(Math.PI * HALF);
    this.arrowHeadMesh = new THREE.Mesh(headGeo, materials.recoilArrow);
    this.arrowHeadMesh.renderOrder = 2;
    this.recoilArrowGroup.add(this.arrowHeadMesh);

    this.fireCtxScratch = {
      originX: 0,
      originZ: 0,
      aimDirX: 0,
      aimDirZ: -1,
      fireHeld: false,
      walls,
      bullets,
      effects,
      camera,
      audio,
      onRailgunHitscan,
    };
  }

  public reset(physics: PhysicsWorld): void {
    physics.teleportBody(this.body, 0, 0);
    this.body.active = true;
    this.hp = CFG.player.hp;
    this.alive = true;
    this.invulnTimer = 0;
    this.timeSinceDamaged = 0;
    this.aimDirX = 0;
    this.aimDirZ = -1;
    this.skidTimer = 0;
    this.driftSprayTimer = 0;
    this.interpX = 0;
    this.interpZ = 0;
    this.rootGroup.visible = true;
    this.rootGroup.position.set(0, 0, 0);
    this.capsuleMesh.material = this.materials.playerBody;
    this.chargeOrbMesh.visible = false;
  }

  public applyChassisColors(colorHex: number, emissiveHex: number): void {
    this.materials.playerBody.color.setHex(colorHex);
    this.materials.playerBody.emissive.setHex(emissiveHex);
  }

  public revive(hpFraction: number, invulnDuration: number): void {
    this.hp = Math.max(1, Math.round(this.maxHp * hpFraction));
    this.alive = true;
    this.body.active = true;
    this.body.vx = 0;
    this.body.vz = 0;
    this.body.prevX = this.body.x;
    this.body.prevZ = this.body.z;
    this.invulnTimer = invulnDuration;
    this.timeSinceDamaged = 0;
    this.rootGroup.visible = true;
    this.capsuleMesh.material = this.materials.playerBody;
  }

  public heal(amount: number): number {
    if (!this.alive) {
      return 0;
    }
    const prev = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    return this.hp - prev;
  }

  public isInvulnerable(): boolean {
    return this.invulnTimer > 0;
  }

  public applyDamage(amount: number): boolean {
    if (!this.alive || this.invulnTimer > 0 || amount <= 0) {
      return false;
    }
    this.hp = Math.max(0, this.hp - amount);
    this.invulnTimer = CFG.player.invulnDuration;
    this.timeSinceDamaged = 0;
    if (this.hp <= 0) {
      this.alive = false;
      this.body.active = false;
      this.rootGroup.visible = false;
    }
    return true;
  }

  public applyImpulse(ix: number, iz: number): void {
    this.body.vx += ix * this.body.invMass;
    this.body.vz += iz * this.body.invMass;
    const speedSq = this.body.vx * this.body.vx + this.body.vz * this.body.vz;
    const maxSq = this.body.maxSpeed * this.body.maxSpeed;
    if (speedSq > maxSq) {
      const scale = this.body.maxSpeed / Math.sqrt(speedSq);
      this.body.vx *= scale;
      this.body.vz *= scale;
    }
  }

  public updateAimDirection(
    aimWorldX: number,
    aimWorldZ: number,
    originX: number,
    originZ: number
  ): void {
    const dx = aimWorldX - originX;
    const dz = aimWorldZ - originZ;
    const distSq = dx * dx + dz * dz;
    if (distSq > CFG.player.minAimDistSq) {
      const invDist = 1 / Math.sqrt(distSq);
      this.aimDirX = dx * invDist;
      this.aimDirZ = dz * invDist;
    }
  }

  public fixedUpdate(
    dt: number,
    fireHeld: boolean,
    weapons: WeaponSystem,
    effects: EffectsManager
  ): void {
    if (!this.alive) {
      return;
    }

    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    }

    this.timeSinceDamaged += dt;
    if (this.timeSinceDamaged >= CFG.player.regenDelay && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + CFG.player.regenRate * dt);
    }

    this.fireCtxScratch.originX = this.body.x;
    this.fireCtxScratch.originZ = this.body.z;
    this.fireCtxScratch.aimDirX = this.aimDirX;
    this.fireCtxScratch.aimDirZ = this.aimDirZ;
    this.fireCtxScratch.fireHeld = fireHeld;

    const recoilImpulse = weapons.stepAndFire(dt, this.fireCtxScratch);
    if (recoilImpulse > 0) {
      this.shotsFired++;
      this.applyImpulse(-this.aimDirX * recoilImpulse, -this.aimDirZ * recoilImpulse);
    }

    const lateralSlip = this.getLateralSlipSpeed();
    if (lateralSlip > CFG.juice.skidMinLateralSlip) {
      this.skidTimer += dt;
      while (this.skidTimer >= CFG.juice.skidInterval) {
        this.skidTimer -= CFG.juice.skidInterval;
        effects.stampSkidMark(this.body.x, this.body.z, this.body.vx, this.body.vz);
      }

      this.driftSprayTimer += dt;
      while (this.driftSprayTimer >= CFG.juice.driftSprayInterval) {
        this.driftSprayTimer -= CFG.juice.driftSprayInterval;
        effects.spawnDriftSpray(this.body.x, this.body.z, this.body.vx, this.body.vz);
      }
    } else {
      this.skidTimer = 0;
      this.driftSprayTimer = 0;
    }
  }

  public getSpeed(): number {
    if (!this.alive) {
      return 0;
    }
    return Math.hypot(this.body.vx, this.body.vz);
  }

  public getLateralSlipSpeed(): number {
    const rightX = -this.aimDirZ;
    const rightZ = this.aimDirX;
    const perpendicularSlip = Math.abs(this.body.vx * rightX + this.body.vz * rightZ);
    const forwardDot = this.body.vx * this.aimDirX + this.body.vz * this.aimDirZ;
    const reverseSlide = Math.max(0, -forwardDot);
    return Math.max(perpendicularSlip, reverseSlide);
  }

  public getInterpolatedX(): number {
    return this.interpX;
  }

  public getInterpolatedZ(): number {
    return this.interpZ;
  }

  public renderUpdate(alpha: number, weapons: WeaponSystem): void {
    if (!this.alive) {
      this.recoilArrowGroup.visible = false;
      return;
    }

    this.interpX = this.body.prevX + (this.body.x - this.body.prevX) * alpha;
    this.interpZ = this.body.prevZ + (this.body.z - this.body.prevZ) * alpha;
    this.rootGroup.position.set(this.interpX, 0, this.interpZ);

    if (this.invulnTimer > 0) {
      const phase = Math.sin(this.invulnTimer * CFG.player.invulnBlinkHz * TWO_PI);
      this.capsuleMesh.material =
        phase > 0 ? this.materials.playerHurt : this.materials.playerBody;
    } else if (this.capsuleMesh.material !== this.materials.playerBody) {
      this.capsuleMesh.material = this.materials.playerBody;
    }

    const aimYaw = Math.atan2(this.aimDirX, this.aimDirZ);
    this.facingGroup.rotation.y = aimYaw;

    const chargeRatio = weapons.getChargeRatio();
    if (chargeRatio > 0) {
      this.chargeOrbMesh.visible = true;
      const orbScale = 0.35 + chargeRatio * 1.15;
      this.chargeOrbMesh.scale.set(orbScale, orbScale, orbScale);
    } else {
      this.chargeOrbMesh.visible = false;
    }

    const arrowVisible = weapons.isReady();
    this.recoilArrowGroup.visible = arrowVisible;

    if (arrowVisible) {
      const rawLength =
        weapons.getCurrentRecoilImpulse() * CFG.player.recoilArrowScale;
      const totalLength = Math.min(
        CFG.player.recoilArrowMax,
        Math.max(CFG.player.recoilArrowMin, rawLength)
      );
      const headLen = CFG.player.recoilArrowHeadLength;
      const shaftLen = Math.max(headLen * HALF, totalLength - headLen);
      const startOffset = CFG.player.recoilArrowStartOffset;

      this.arrowShaftMesh.scale.set(1, 1, shaftLen);
      this.arrowShaftMesh.position.set(0, 0, startOffset + shaftLen * HALF);
      this.arrowHeadMesh.position.set(
        0,
        0,
        startOffset + shaftLen + headLen * HALF
      );

      const recoilYaw = Math.atan2(-this.aimDirX, -this.aimDirZ);
      this.recoilArrowGroup.rotation.y = recoilYaw;
    }
  }
}
