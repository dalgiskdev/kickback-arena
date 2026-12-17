import * as THREE from 'three';
import { CFG } from '../config';
import { SharedMaterials } from '../render/materials';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxLife: number;
  baseSize: number;
  rotX: number;
  rotY: number;
  spinX: number;
  spinY: number;
  colorR: number;
  colorG: number;
  colorB: number;
}

interface SkidSlot {
  active: boolean;
  age: number;
}

interface MuzzleFlashSlot {
  active: boolean;
  age: number;
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
}

interface ShockwaveSlot {
  active: boolean;
  age: number;
  maxLife: number;
  maxRadius: number;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
}

interface RailBeamSlot {
  active: boolean;
  age: number;
  maxLife: number;
  baseWidth: number;
  length: number;
  group: THREE.Group;
  outerMesh: THREE.Mesh;
  coreMesh: THREE.Mesh;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
}

const HALF = 0.5;
const TWO_PI = Math.PI * 2;
const VERTS_PER_QUAD = 4;
const POS_STRIDE = 3;
const COLOR_STRIDE = 4;
const INDICES_PER_QUAD = 6;
const MIN_SHOCKWAVE_START = 0.2;

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export class EffectsManager {
  private readonly instancedParticles: THREE.InstancedMesh;
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;
  private activeParticleCount = 0;

  private readonly skidGeometry: THREE.BufferGeometry;
  private readonly skidMesh: THREE.Mesh;
  private readonly skidPositions: Float32Array;
  private readonly skidColors: Float32Array;
  private readonly skidPositionAttr: THREE.BufferAttribute;
  private readonly skidColorAttr: THREE.BufferAttribute;
  private readonly skidSlots: SkidSlot[] = [];
  private readonly skidBaseColor = new THREE.Color(CFG.art.skidMarkColor);
  private driftSprayColorHex: number = CFG.art.iceChipColor;
  private skidCursor = 0;
  private activeSkidCount = 0;
  private skidPosDirtyMin = -1;
  private skidPosDirtyMax = -1;
  private skidColDirtyMin = -1;
  private skidColDirtyMax = -1;

  private readonly flashes: MuzzleFlashSlot[] = [];
  private flashCursor = 0;

  private readonly shockwaves: ShockwaveSlot[] = [];
  private shockwaveCursor = 0;

  private readonly railBeams: RailBeamSlot[] = [];
  private railBeamCursor = 0;

  private readonly dummyColor = new THREE.Color();

  public constructor(scene: THREE.Scene, materials: SharedMaterials) {
    const particleCount = CFG.pools.particles;
    const chipGeo = new THREE.BoxGeometry(1, 1, 1);
    this.instancedParticles = new THREE.InstancedMesh(
      chipGeo,
      materials.particleInstanced,
      particleCount
    );
    this.instancedParticles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.instancedParticles.frustumCulled = false;

    const defaultColor = new THREE.Color(CFG.art.iceChipColor);
    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < particleCount; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        prevX: 0,
        prevY: 0,
        prevZ: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxLife: 1,
        baseSize: 0.1,
        rotX: 0,
        rotY: 0,
        spinX: 0,
        spinY: 0,
        colorR: defaultColor.r,
        colorG: defaultColor.g,
        colorB: defaultColor.b,
      });
      this.instancedParticles.setMatrixAt(i, zeroMatrix);
      this.instancedParticles.setColorAt(i, defaultColor);
    }
    this.instancedParticles.instanceMatrix.needsUpdate = true;
    if (this.instancedParticles.instanceColor) {
      this.instancedParticles.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.instancedParticles.instanceColor.needsUpdate = true;
    }
    this.instancedParticles.count = 0;
    this.instancedParticles.visible = false;
    scene.add(this.instancedParticles);

    const maxSkids = CFG.pools.skidMarks;
    const totalVerts = maxSkids * VERTS_PER_QUAD;
    this.skidPositions = new Float32Array(totalVerts * POS_STRIDE);
    this.skidColors = new Float32Array(totalVerts * COLOR_STRIDE);
    const indices = new Uint16Array(maxSkids * INDICES_PER_QUAD);

    for (let i = 0; i < maxSkids; i++) {
      this.skidSlots.push({ active: false, age: 0 });
      const vBase = i * VERTS_PER_QUAD;
      const iBase = i * INDICES_PER_QUAD;
      indices[iBase] = vBase;
      indices[iBase + 1] = vBase + 1;
      indices[iBase + 2] = vBase + 2;
      indices[iBase + 3] = vBase;
      indices[iBase + 4] = vBase + 2;
      indices[iBase + 5] = vBase + 3;
    }

    this.skidGeometry = new THREE.BufferGeometry();
    this.skidPositionAttr = new THREE.BufferAttribute(this.skidPositions, POS_STRIDE);
    this.skidPositionAttr.setUsage(THREE.DynamicDrawUsage);
    this.skidColorAttr = new THREE.BufferAttribute(this.skidColors, COLOR_STRIDE);
    this.skidColorAttr.setUsage(THREE.DynamicDrawUsage);

    this.skidGeometry.setAttribute('position', this.skidPositionAttr);
    this.skidGeometry.setAttribute('color', this.skidColorAttr);
    this.skidGeometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.skidGeometry.setDrawRange(0, 0);

    const skidMesh = new THREE.Mesh(this.skidGeometry, materials.skidMark);
    skidMesh.frustumCulled = false;
    skidMesh.renderOrder = 0;
    skidMesh.visible = false;
    this.skidMesh = skidMesh;
    scene.add(skidMesh);

    for (let i = 0; i < CFG.pools.muzzleFlashes; i++) {
      const mat = new THREE.SpriteMaterial({
        map: materials.muzzleFlashTexture,
        color: CFG.art.muzzleFlashColor,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 3;
      scene.add(sprite);
      this.flashes.push({
        active: false,
        age: 0,
        sprite,
        material: mat,
      });
    }

    const ringGeo = new THREE.RingGeometry(
      CFG.juice.shockwaveInnerRatio,
      1,
      CFG.juice.shockwaveSegments
    );
    ringGeo.rotateX(-Math.PI * HALF);
    for (let i = 0; i < CFG.pools.shockwaves; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: CFG.art.shockwaveOrangeColor,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      scene.add(mesh);
      this.shockwaves.push({
        active: false,
        age: 0,
        maxLife: CFG.juice.shockwaveDuration,
        maxRadius: 1,
        mesh,
        material: mat,
      });
    }

    const beamGeo = new THREE.BoxGeometry(1, 0.14, 1);
    for (let i = 0; i < CFG.pools.railBeams; i++) {
      const outerMat = new THREE.MeshBasicMaterial({
        color: CFG.art.railBeamOuterColor,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        color: CFG.art.railBeamCoreColor,
        transparent: true,
        opacity: 1.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const group = new THREE.Group();
      const outerMesh = new THREE.Mesh(beamGeo, outerMat);
      const coreMesh = new THREE.Mesh(beamGeo, coreMat);
      outerMesh.renderOrder = 3;
      coreMesh.renderOrder = 4;
      group.add(outerMesh);
      group.add(coreMesh);
      group.visible = false;
      scene.add(group);

      this.railBeams.push({
        active: false,
        age: 0,
        maxLife: CFG.weapons.railgun.beamFadeDuration,
        baseWidth: CFG.weapons.railgun.beamWidth,
        length: 1,
        group,
        outerMesh,
        coreMesh,
        outerMat,
        coreMat,
      });
    }
  }

  public setTrailPalette(skidHex: number, sprayHex: number): void {
    this.skidBaseColor.setHex(skidHex);
    this.driftSprayColorHex = sprayHex;
  }

  public spawnWaveClearCelebration(x: number, z: number): void {
    const count = CFG.combo.waveClearSparkleCount;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * TWO_PI + randRange(-0.08, 0.08);
      const speed = randRange(5.5, 13.5);
      const up = randRange(3.5, 9.5);
      const life = randRange(0.45, 0.85);
      const size = randRange(0.12, 0.24);
      const color = i % 2 === 0 ? CFG.art.playerColor : CFG.art.iceChipColor;
      this.allocateParticle(
        x,
        0.55,
        z,
        Math.cos(angle) * speed,
        up,
        Math.sin(angle) * speed,
        life,
        size,
        color
      );
    }
  }

  public clearAll(): void {
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i]!.active = false;
    }
    this.activeParticleCount = 0;
    this.instancedParticles.count = 0;
    this.instancedParticles.visible = false;

    for (let i = 0; i < this.skidSlots.length; i++) {
      this.skidSlots[i]!.active = false;
      this.setSkidAlpha(i, 0);
    }
    this.activeSkidCount = 0;
    this.skidPosDirtyMin = -1;
    this.skidPosDirtyMax = -1;
    this.skidColDirtyMin = -1;
    this.skidColDirtyMax = -1;
    this.skidGeometry.setDrawRange(0, 0);
    this.skidMesh.visible = false;

    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i]!;
      f.active = false;
      f.sprite.visible = false;
    }

    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i]!;
      sw.active = false;
      sw.mesh.visible = false;
    }

    for (let i = 0; i < this.railBeams.length; i++) {
      const rb = this.railBeams[i]!;
      rb.active = false;
      rb.group.visible = false;
    }
  }

  public spawnIceChips(
    x: number,
    z: number,
    normalX: number,
    normalZ: number,
    impactSpeed: number
  ): void {
    const rawCount = Math.round(impactSpeed * CFG.juice.iceChipCountPerSpeed);
    const count = Math.min(
      CFG.juice.iceChipMaxCount,
      Math.max(CFG.juice.iceChipMinCount, rawCount)
    );
    const baseAngle = Math.atan2(normalZ, normalX);
    const maxLaunch = Math.min(
      CFG.juice.iceChipMaxSpeed,
      Math.max(CFG.juice.iceChipMinSpeed, impactSpeed * CFG.juice.iceChipSpeedScale)
    );

    for (let i = 0; i < count; i++) {
      const angle =
        baseAngle + randRange(-CFG.juice.iceChipSpreadRad, CFG.juice.iceChipSpreadRad);
      const speed = randRange(CFG.juice.iceChipMinSpeed, maxLaunch);
      const upSpeed = randRange(CFG.juice.iceChipUpMin, CFG.juice.iceChipUpMax);
      const life = randRange(CFG.juice.iceChipLifeMin, CFG.juice.iceChipLifeMax);
      const size = randRange(CFG.juice.iceChipSizeMin, CFG.juice.iceChipSizeMax);

      this.allocateParticle(
        x,
        size,
        z,
        Math.cos(angle) * speed,
        upSpeed,
        Math.sin(angle) * speed,
        life,
        size,
        this.driftSprayColorHex
      );
    }
  }

  public spawnDriftSpray(x: number, z: number, velX: number, velZ: number): void {
    const speed = Math.hypot(velX, velZ);
    if (speed <= CFG.physics.epsilon) {
      return;
    }
    const backAngle = Math.atan2(-velZ, -velX);
    for (let i = 0; i < CFG.juice.driftSprayCount; i++) {
      const angle = backAngle + randRange(-1.0, 1.0);
      const launch = randRange(
        CFG.juice.driftSpraySpeedMin,
        CFG.juice.driftSpraySpeedMax
      );
      const up = randRange(CFG.juice.driftSprayUpMin, CFG.juice.driftSprayUpMax);
      const life = randRange(CFG.juice.driftSprayLifeMin, CFG.juice.driftSprayLifeMax);
      const size = randRange(CFG.juice.driftSpraySizeMin, CFG.juice.driftSpraySizeMax);
      this.allocateParticle(
        x,
        size,
        z,
        Math.cos(angle) * launch,
        up,
        Math.sin(angle) * launch,
        life,
        size,
        this.driftSprayColorHex
      );
    }
  }

  public spawnWallSparks(
    x: number,
    y: number,
    z: number,
    normalX: number,
    normalZ: number,
    colorHex: number = CFG.art.shotgunPelletColor
  ): void {
    const baseAngle = Math.atan2(normalZ, normalX);
    for (let i = 0; i < CFG.juice.pelletSparkCount; i++) {
      const angle =
        baseAngle + randRange(-CFG.juice.iceChipSpreadRad, CFG.juice.iceChipSpreadRad);
      const speed = randRange(
        CFG.juice.pelletSparkSpeedMin,
        CFG.juice.pelletSparkSpeedMax
      );
      const upSpeed = randRange(
        CFG.juice.pelletSparkUpMin,
        CFG.juice.pelletSparkUpMax
      );
      const life = randRange(CFG.juice.pelletSparkLifeMin, CFG.juice.pelletSparkLifeMax);
      const size = randRange(CFG.juice.pelletSparkSizeMin, CFG.juice.pelletSparkSizeMax);

      this.allocateParticle(
        x,
        y,
        z,
        Math.cos(angle) * speed,
        upSpeed,
        Math.sin(angle) * speed,
        life,
        size,
        colorHex
      );
    }
  }

  public spawnEnemyBurst(x: number, y: number, z: number, colorHex: number): void {
    const count = CFG.juice.enemyKillParticleCount;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TWO_PI;
      const speed = randRange(3.5, 11.5);
      const up = randRange(2.5, 8.0);
      const life = randRange(0.28, 0.62);
      const size = randRange(0.12, 0.28);
      this.allocateParticle(
        x,
        y,
        z,
        Math.cos(angle) * speed,
        up,
        Math.sin(angle) * speed,
        life,
        size,
        colorHex
      );
    }
  }

  public spawnExplosion(x: number, z: number, radius: number): void {
    const count = CFG.juice.explosionParticleCount;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TWO_PI;
      const speed = randRange(
        CFG.juice.explosionSpeedMin,
        CFG.juice.explosionSpeedMax
      );
      const up = randRange(CFG.juice.explosionUpMin, CFG.juice.explosionUpMax);
      const life = randRange(CFG.juice.explosionLifeMin, CFG.juice.explosionLifeMax);
      const size = randRange(CFG.juice.explosionSizeMin, CFG.juice.explosionSizeMax);
      const color =
        i % 3 === 0 ? CFG.art.explosionGoldColor : CFG.art.explosionOrangeColor;
      this.allocateParticle(
        x,
        0.35,
        z,
        Math.cos(angle) * speed,
        up,
        Math.sin(angle) * speed,
        life,
        size,
        color
      );
    }

    this.spawnShockwave(x, z, radius, CFG.art.shockwaveOrangeColor);
    this.spawnMuzzleFlash(x, 0.75, z, CFG.art.explosionOrangeColor, 2.8);
  }

  public spawnShockwave(
    x: number,
    z: number,
    maxRadius: number,
    colorHex: number
  ): void {
    const slot = this.shockwaves[this.shockwaveCursor]!;
    this.shockwaveCursor = (this.shockwaveCursor + 1) % this.shockwaves.length;

    slot.active = true;
    slot.age = 0;
    slot.maxLife = CFG.juice.shockwaveDuration;
    slot.maxRadius = maxRadius;
    slot.material.color.setHex(colorHex);
    slot.material.opacity = 0.95;
    slot.mesh.position.set(x, CFG.juice.shockwaveY, z);
    slot.mesh.scale.set(MIN_SHOCKWAVE_START, 1, MIN_SHOCKWAVE_START);
    slot.mesh.visible = true;
  }

  public spawnRailBeam(
    startX: number,
    startZ: number,
    endX: number,
    endZ: number,
    y: number
  ): void {
    const dx = endX - startX;
    const dz = endZ - startZ;
    const length = Math.hypot(dx, dz);
    if (length <= CFG.physics.epsilon) {
      return;
    }

    const slot = this.railBeams[this.railBeamCursor]!;
    this.railBeamCursor = (this.railBeamCursor + 1) % this.railBeams.length;

    slot.active = true;
    slot.age = 0;
    slot.maxLife = CFG.weapons.railgun.beamFadeDuration;
    slot.baseWidth = CFG.weapons.railgun.beamWidth;
    slot.length = length;

    const midX = (startX + endX) * HALF;
    const midZ = (startZ + endZ) * HALF;
    const yaw = Math.atan2(dx, dz);

    slot.group.position.set(midX, y, midZ);
    slot.group.rotation.y = yaw;

    const coreW = slot.baseWidth * CFG.weapons.railgun.beamCoreWidthFactor;
    slot.outerMesh.scale.set(slot.baseWidth, 1, length);
    slot.coreMesh.scale.set(coreW, 1.2, length);
    slot.outerMat.opacity = 0.85;
    slot.coreMat.opacity = 1.0;
    slot.group.visible = true;
  }

  public stampSkidMark(x: number, z: number, velX: number, velZ: number): void {
    const speed = Math.hypot(velX, velZ);
    if (speed <= CFG.physics.epsilon) {
      return;
    }

    const dirX = velX / speed;
    const dirZ = velZ / speed;
    const perpX = -dirZ;
    const perpZ = dirX;

    const halfWidth = CFG.juice.skidQuadWidth * HALF;
    const length = Math.min(
      CFG.juice.skidQuadMaxLength,
      CFG.juice.skidQuadBaseLength + speed * CFG.juice.skidQuadSpeedLengthScale
    );
    const halfLen = length * HALF;

    const idx = this.skidCursor;
    this.skidCursor = (this.skidCursor + 1) % this.skidSlots.length;

    const slot = this.skidSlots[idx]!;
    if (!slot.active) {
      this.activeSkidCount++;
    }
    slot.active = true;
    slot.age = 0;

    const fx = dirX * halfLen;
    const fz = dirZ * halfLen;
    const rx = perpX * halfWidth;
    const rz = perpZ * halfWidth;
    const y = CFG.juice.skidY;

    const pBase = idx * VERTS_PER_QUAD * POS_STRIDE;

    this.skidPositions[pBase] = x - fx - rx;
    this.skidPositions[pBase + 1] = y;
    this.skidPositions[pBase + 2] = z - fz - rz;

    this.skidPositions[pBase + 3] = x + fx - rx;
    this.skidPositions[pBase + 4] = y;
    this.skidPositions[pBase + 5] = z + fz - rz;

    this.skidPositions[pBase + 6] = x + fx + rx;
    this.skidPositions[pBase + 7] = y;
    this.skidPositions[pBase + 8] = z + fz + rz;

    this.skidPositions[pBase + 9] = x - fx + rx;
    this.skidPositions[pBase + 10] = y;
    this.skidPositions[pBase + 11] = z - fz + rz;

    this.setSkidAlpha(idx, CFG.juice.skidMaxAlpha);
    this.markSkidPosDirty(idx);
    this.markSkidColDirty(idx);
  }

  public spawnMuzzleFlash(
    x: number,
    y: number,
    z: number,
    colorHex: number = CFG.art.muzzleFlashColor,
    scaleMult: number = 1
  ): void {
    const slot = this.flashes[this.flashCursor]!;
    this.flashCursor = (this.flashCursor + 1) % this.flashes.length;

    slot.active = true;
    slot.age = 0;
    slot.sprite.position.set(x, y, z);
    const size = CFG.juice.muzzleFlashSize * scaleMult;
    slot.sprite.scale.set(size, size, 1);
    slot.material.color.setHex(colorHex);
    slot.material.opacity = 1;
    slot.material.rotation = Math.random() * TWO_PI;
    slot.sprite.visible = true;
  }

  public fixedUpdate(dt: number): void {
    if (this.activeParticleCount > 0) {
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i]!;
        if (!p.active) {
          continue;
        }

        p.age += dt;
        if (p.age >= p.maxLife) {
          p.active = false;
          this.activeParticleCount = Math.max(0, this.activeParticleCount - 1);
          continue;
        }

        p.prevX = p.x;
        p.prevY = p.y;
        p.prevZ = p.z;

        p.vy -= CFG.juice.iceChipGravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;

        const floorY = p.baseSize * HALF;
        if (p.y < floorY) {
          p.y = floorY;
          p.vy = -p.vy * CFG.juice.iceChipFloorBounce;
        }

        p.rotX += p.spinX * dt;
        p.rotY += p.spinY * dt;
      }
    }

    if (this.activeSkidCount > 0) {
      const fadeDur = CFG.juice.skidFadeDuration;
      for (let i = 0; i < this.skidSlots.length; i++) {
        const slot = this.skidSlots[i]!;
        if (!slot.active) {
          continue;
        }
        slot.age += dt;
        if (slot.age >= fadeDur) {
          slot.active = false;
          this.activeSkidCount = Math.max(0, this.activeSkidCount - 1);
          this.setSkidAlpha(i, 0);
        } else {
          const lifeRatio = 1 - slot.age / fadeDur;
          this.setSkidAlpha(i, lifeRatio * CFG.juice.skidMaxAlpha);
        }
        this.markSkidColDirty(i);
      }
    }

    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i]!;
      if (!sw.active) {
        continue;
      }
      sw.age += dt;
      if (sw.age >= sw.maxLife) {
        sw.active = false;
        sw.mesh.visible = false;
      } else {
        const progress = sw.age / sw.maxLife;
        const eased = 1 - (1 - progress) * (1 - progress);
        const r = Math.max(MIN_SHOCKWAVE_START, sw.maxRadius * eased);
        sw.mesh.scale.set(r, 1, r);
        sw.material.opacity = (1 - progress) * 0.92;
      }
    }

    for (let i = 0; i < this.railBeams.length; i++) {
      const rb = this.railBeams[i]!;
      if (!rb.active) {
        continue;
      }
      rb.age += dt;
      if (rb.age >= rb.maxLife) {
        rb.active = false;
        rb.group.visible = false;
      } else {
        const remain = 1 - rb.age / rb.maxLife;
        const w = rb.baseWidth * remain;
        const cw = w * CFG.weapons.railgun.beamCoreWidthFactor;
        rb.outerMesh.scale.set(Math.max(0.01, w), 1, rb.length);
        rb.coreMesh.scale.set(Math.max(0.01, cw), 1.2, rb.length);
        rb.outerMat.opacity = remain * 0.85;
        rb.coreMat.opacity = remain;
      }
    }
  }

  public renderUpdate(alpha: number, frameDt: number): void {
    if (this.activeParticleCount === 0) {
      if (this.instancedParticles.visible) {
        this.instancedParticles.count = 0;
        this.instancedParticles.visible = false;
      }
    } else {
      const matArr = this.instancedParticles.instanceMatrix.array as Float32Array;
      const colorAttr = this.instancedParticles.instanceColor;
      const colArr = colorAttr ? (colorAttr.array as Float32Array) : null;

      let writeIdx = 0;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i]!;
        if (!p.active) {
          continue;
        }

        const ix = p.prevX + (p.x - p.prevX) * alpha;
        const iy = p.prevY + (p.y - p.prevY) * alpha;
        const iz = p.prevZ + (p.z - p.prevZ) * alpha;
        const lifeRemaining = Math.max(0, 1 - p.age / p.maxLife);
        const s = p.baseSize * lifeRemaining;

        const cx = Math.cos(p.rotX);
        const sx = Math.sin(p.rotX);
        const cy = Math.cos(p.rotY);
        const sy = Math.sin(p.rotY);

        // Column-major 4x4 matrix: T(ix, iy, iz) * Rx(rotX) * Ry(rotY) * S(s, s, s)
        const m = writeIdx * 16;
        matArr[m] = cy * s;
        matArr[m + 1] = sx * sy * s;
        matArr[m + 2] = -cx * sy * s;
        matArr[m + 3] = 0;
        matArr[m + 4] = 0;
        matArr[m + 5] = cx * s;
        matArr[m + 6] = sx * s;
        matArr[m + 7] = 0;
        matArr[m + 8] = sy * s;
        matArr[m + 9] = -sx * cy * s;
        matArr[m + 10] = cx * cy * s;
        matArr[m + 11] = 0;
        matArr[m + 12] = ix;
        matArr[m + 13] = iy;
        matArr[m + 14] = iz;
        matArr[m + 15] = 1;

        if (colArr) {
          const c = writeIdx * 3;
          colArr[c] = p.colorR;
          colArr[c + 1] = p.colorG;
          colArr[c + 2] = p.colorB;
        }
        writeIdx++;
      }

      this.instancedParticles.count = writeIdx;
      this.instancedParticles.visible = writeIdx > 0;
      if (writeIdx > 0) {
        this.instancedParticles.instanceMatrix.clearUpdateRanges();
        this.instancedParticles.instanceMatrix.addUpdateRange(0, writeIdx * 16);
        this.instancedParticles.instanceMatrix.needsUpdate = true;
        if (colorAttr) {
          colorAttr.clearUpdateRanges();
          colorAttr.addUpdateRange(0, writeIdx * 3);
          colorAttr.needsUpdate = true;
        }
      }
    }

    // Flush dirty skid mark ranges and tight draw range
    if (this.activeSkidCount === 0) {
      if (this.skidMesh.visible) {
        this.skidGeometry.setDrawRange(0, 0);
        this.skidMesh.visible = false;
      }
      this.skidPosDirtyMin = -1;
      this.skidPosDirtyMax = -1;
      this.skidColDirtyMin = -1;
      this.skidColDirtyMax = -1;
    } else {
      let minActive = -1;
      let maxActive = -1;
      for (let i = 0; i < this.skidSlots.length; i++) {
        if (this.skidSlots[i]!.active) {
          if (minActive === -1) {
            minActive = i;
          }
          maxActive = i;
        }
      }
      if (minActive !== -1) {
        this.skidGeometry.setDrawRange(
          minActive * INDICES_PER_QUAD,
          (maxActive - minActive + 1) * INDICES_PER_QUAD
        );
        this.skidMesh.visible = true;
      } else {
        this.skidGeometry.setDrawRange(0, 0);
        this.skidMesh.visible = false;
      }

      if (this.skidPosDirtyMin !== -1) {
        const start = this.skidPosDirtyMin * VERTS_PER_QUAD * POS_STRIDE;
        const count =
          (this.skidPosDirtyMax - this.skidPosDirtyMin + 1) *
          VERTS_PER_QUAD *
          POS_STRIDE;
        this.skidPositionAttr.clearUpdateRanges();
        this.skidPositionAttr.addUpdateRange(start, count);
        this.skidPositionAttr.needsUpdate = true;
        this.skidPosDirtyMin = -1;
        this.skidPosDirtyMax = -1;
      }

      if (this.skidColDirtyMin !== -1) {
        const start = this.skidColDirtyMin * VERTS_PER_QUAD * COLOR_STRIDE;
        const count =
          (this.skidColDirtyMax - this.skidColDirtyMin + 1) *
          VERTS_PER_QUAD *
          COLOR_STRIDE;
        this.skidColorAttr.clearUpdateRanges();
        this.skidColorAttr.addUpdateRange(start, count);
        this.skidColorAttr.needsUpdate = true;
        this.skidColDirtyMin = -1;
        this.skidColDirtyMax = -1;
      }
    }

    const flashDur = CFG.juice.muzzleFlashDuration;
    for (let i = 0; i < this.flashes.length; i++) {
      const f = this.flashes[i]!;
      if (!f.active) {
        continue;
      }
      f.age += frameDt;
      if (f.age >= flashDur) {
        f.active = false;
        f.sprite.visible = false;
      } else {
        const t = 1 - f.age / flashDur;
        f.material.opacity = t;
      }
    }
  }

  private allocateParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxLife: number,
    size: number,
    colorHex: number
  ): void {
    const idx = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % this.particles.length;

    const p = this.particles[idx]!;
    if (!p.active) {
      this.activeParticleCount++;
    }
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.prevX = x;
    p.prevY = y;
    p.prevZ = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxLife = maxLife;
    p.baseSize = size;
    p.rotX = Math.random() * Math.PI;
    p.rotY = Math.random() * Math.PI;
    p.spinX = randRange(-CFG.juice.particleSpinRange, CFG.juice.particleSpinRange);
    p.spinY = randRange(-CFG.juice.particleSpinRange, CFG.juice.particleSpinRange);

    this.dummyColor.setHex(colorHex);
    p.colorR = this.dummyColor.r;
    p.colorG = this.dummyColor.g;
    p.colorB = this.dummyColor.b;
  }

  private markSkidPosDirty(idx: number): void {
    if (this.skidPosDirtyMin === -1) {
      this.skidPosDirtyMin = idx;
      this.skidPosDirtyMax = idx;
    } else {
      if (idx < this.skidPosDirtyMin) this.skidPosDirtyMin = idx;
      if (idx > this.skidPosDirtyMax) this.skidPosDirtyMax = idx;
    }
  }

  private markSkidColDirty(idx: number): void {
    if (this.skidColDirtyMin === -1) {
      this.skidColDirtyMin = idx;
      this.skidColDirtyMax = idx;
    } else {
      if (idx < this.skidColDirtyMin) this.skidColDirtyMin = idx;
      if (idx > this.skidColDirtyMax) this.skidColDirtyMax = idx;
    }
  }

  private setSkidAlpha(quadIndex: number, alpha: number): void {
    const cBase = quadIndex * VERTS_PER_QUAD * COLOR_STRIDE;
    const r = this.skidBaseColor.r;
    const g = this.skidBaseColor.g;
    const b = this.skidBaseColor.b;
    for (let v = 0; v < VERTS_PER_QUAD; v++) {
      const offset = cBase + v * COLOR_STRIDE;
      this.skidColors[offset] = r;
      this.skidColors[offset + 1] = g;
      this.skidColors[offset + 2] = b;
      this.skidColors[offset + 3] = alpha;
    }
  }
}
