import * as THREE from 'three';
import { CFG } from '../config';
import { SynthAudio } from '../audio/synth';
import { TypedSignal } from '../core/events';
import { ArenaCamera } from '../render/camera';
import { SharedMaterials } from '../render/materials';
import { EnemyManager } from './enemies';
import { EffectsManager } from './particles';
import { PhysicsBody, PhysicsWorld } from './physics';
import { Player } from './player';

type MineState = 'idle' | 'armed';

interface MineSlot {
  active: boolean;
  state: MineState;
  fuseRemaining: number;
  pulseClock: number;
  body: PhysicsBody;
  group: THREE.Group;
  beaconMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
}

const HALF = 0.5;
const TWO_PI = Math.PI * 2;

export class MineManager {
  public readonly onPlayerDamaged = new TypedSignal<number>();

  private readonly slots: MineSlot[] = [];
  private readonly detonateScratch: MineSlot[] = [];
  private readonly physics: PhysicsWorld;
  private readonly materials: SharedMaterials;
  private readonly effects: EffectsManager;
  private readonly audio: SynthAudio;
  private readonly camera: ArenaCamera;

  public constructor(
    physics: PhysicsWorld,
    scene: THREE.Scene,
    materials: SharedMaterials,
    effects: EffectsManager,
    audio: SynthAudio,
    camera: ArenaCamera
  ) {
    this.physics = physics;
    this.materials = materials;
    this.effects = effects;
    this.audio = audio;
    this.camera = camera;

    const bodyGeo = new THREE.CylinderGeometry(
      CFG.mines.visualRadius * 0.82,
      CFG.mines.visualRadius,
      CFG.mines.visualHeight,
      CFG.mines.visualSegments
    );
    const beaconGeo = new THREE.SphereGeometry(CFG.mines.beaconRadius, 10, 8);
    const ringGeo = new THREE.RingGeometry(
      CFG.mines.triggerRadius - CFG.mines.ringThickness,
      CFG.mines.triggerRadius,
      28
    );
    ringGeo.rotateX(-Math.PI * HALF);

    for (let i = 0; i < CFG.pools.mines; i++) {
      const body = physics.createBody({
        kind: 'mine',
        radius: CFG.mines.visualRadius,
        mass: 0,
        restitution: CFG.arena.restitutionEnemy,
        collideBodies: true,
        collideWalls: false,
        active: false,
      });

      const group = new THREE.Group();
      group.visible = false;

      const shadow = materials.createBlobShadowMesh(CFG.mines.visualRadius);
      group.add(shadow);

      const puckMesh = new THREE.Mesh(bodyGeo, materials.mineBody);
      puckMesh.position.y = CFG.mines.visualHeight * HALF;
      group.add(puckMesh);

      const beaconMesh = new THREE.Mesh(beaconGeo, materials.mineBeaconIdle);
      beaconMesh.position.y = CFG.mines.visualHeight + CFG.mines.beaconRadius * 0.4;
      group.add(beaconMesh);

      const ringMesh = new THREE.Mesh(ringGeo, materials.mineRing);
      ringMesh.position.y = CFG.mines.ringY;
      group.add(ringMesh);

      scene.add(group);

      this.slots.push({
        active: false,
        state: 'idle',
        fuseRemaining: 0,
        pulseClock: Math.random() * TWO_PI,
        body,
        group,
        beaconMesh,
        ringMesh,
      });
    }
  }

  public clearAll(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const m = this.slots[i]!;
      m.active = false;
      m.body.active = false;
      m.group.visible = false;
    }
  }

  public spawnForWave(
    waveNumber: number,
    playerX: number,
    playerZ: number,
    extraMines = 0
  ): void {
    this.clearAll();

    const count = Math.min(
      this.slots.length,
      CFG.mines.basePerWave +
        Math.floor(waveNumber / CFG.mines.waveDivisor) +
        extraMines
    );

    const minPlayerDistSq = CFG.mines.minPlayerDist * CFG.mines.minPlayerDist;
    const minSpacingSq = CFG.mines.minSpacing * CFG.mines.minSpacing;

    let spawned = 0;
    for (let s = 0; s < count; s++) {
      let chosenX = 0;
      let chosenZ = 0;
      let valid = false;

      for (let attempt = 0; attempt < CFG.mines.spawnAttempts; attempt++) {
        const angle = Math.random() * TWO_PI;
        const radius =
          CFG.mines.minSpawnRadius +
          Math.random() * (CFG.mines.maxSpawnRadius - CFG.mines.minSpawnRadius);
        const cx = Math.cos(angle) * radius;
        const cz = Math.sin(angle) * radius;

        const pdx = cx - playerX;
        const pdz = cz - playerZ;
        if (pdx * pdx + pdz * pdz < minPlayerDistSq) {
          continue;
        }

        let overlapsMine = false;
        for (let k = 0; k < spawned; k++) {
          const existing = this.slots[k]!;
          if (!existing.active) {
            continue;
          }
          const mdx = cx - existing.body.x;
          const mdz = cz - existing.body.z;
          if (mdx * mdx + mdz * mdz < minSpacingSq) {
            overlapsMine = true;
            break;
          }
        }

        if (!overlapsMine) {
          chosenX = cx;
          chosenZ = cz;
          valid = true;
          break;
        }
      }

      if (!valid) {
        const fallbackAngle = (s / Math.max(1, count)) * TWO_PI;
        chosenX = Math.cos(fallbackAngle) * CFG.mines.maxSpawnRadius * 0.75;
        chosenZ = Math.sin(fallbackAngle) * CFG.mines.maxSpawnRadius * 0.75;
      }

      const slot = this.slots[spawned]!;
      spawned++;
      this.physics.teleportBody(slot.body, chosenX, chosenZ);
      slot.body.active = true;
      slot.active = true;
      slot.state = 'idle';
      slot.fuseRemaining = 0;
      slot.pulseClock = Math.random() * TWO_PI;
      slot.beaconMesh.material = this.materials.mineBeaconIdle;
      slot.group.position.set(chosenX, 0, chosenZ);
      slot.group.visible = true;
    }
  }

  public fixedUpdate(
    dt: number,
    player: Player,
    enemies: EnemyManager
  ): void {
    const enemyList = enemies.getAllEnemies();
    const triggerR = CFG.mines.triggerRadius;

    this.detonateScratch.length = 0;

    for (let i = 0; i < this.slots.length; i++) {
      const m = this.slots[i]!;
      if (!m.active) {
        continue;
      }

      m.pulseClock += dt;

      if (m.state === 'idle') {
        let triggered = false;
        if (player.alive) {
          const pdx = player.body.x - m.body.x;
          const pdz = player.body.z - m.body.z;
          const reach = triggerR + player.body.radius * HALF;
          if (pdx * pdx + pdz * pdz <= reach * reach) {
            triggered = true;
          }
        }

        if (!triggered) {
          for (let eIdx = 0; eIdx < enemyList.length; eIdx++) {
            const e = enemyList[eIdx]!;
            if (!e.active) {
              continue;
            }
            const edx = e.body.x - m.body.x;
            const edz = e.body.z - m.body.z;
            const reach = triggerR + e.body.radius * HALF;
            if (edx * edx + edz * edz <= reach * reach) {
              triggered = true;
              break;
            }
          }
        }

        if (triggered) {
          m.state = 'armed';
          m.fuseRemaining = CFG.mines.fuse;
          this.audio.uiClick();
        }
      } else {
        m.fuseRemaining -= dt;
        if (m.fuseRemaining <= 0) {
          this.detonateScratch.push(m);
        }
      }
    }

    for (let i = 0; i < this.detonateScratch.length; i++) {
      this.detonateMine(this.detonateScratch[i]!, player, enemies);
    }
  }

  public renderUpdate(): void {
    for (let i = 0; i < this.slots.length; i++) {
      const m = this.slots[i]!;
      if (!m.active) {
        continue;
      }

      if (m.state === 'armed') {
        const blink =
          Math.sin(m.fuseRemaining * CFG.mines.fuseBlinkHz * TWO_PI) > 0;
        m.beaconMesh.material = blink
          ? this.materials.mineBeaconHot
          : this.materials.mineBeaconIdle;
        const ringPulse = 1 + (1 - m.fuseRemaining / CFG.mines.fuse) * 0.25;
        m.ringMesh.scale.set(ringPulse, ringPulse, 1);
      } else {
        const idlePulse =
          0.95 + Math.sin(m.pulseClock * CFG.mines.idlePulseFreq) * 0.05;
        m.beaconMesh.material = this.materials.mineBeaconIdle;
        m.ringMesh.scale.set(idlePulse, idlePulse, 1);
      }
    }
  }

  private detonateMine(
    mine: MineSlot,
    player: Player,
    enemies: EnemyManager
  ): void {
    if (!mine.active) {
      return;
    }

    const mx = mine.body.x;
    const mz = mine.body.z;
    const expRadius = CFG.mines.explosionRadius;

    mine.active = false;
    mine.body.active = false;
    mine.group.visible = false;

    this.effects.spawnExplosion(mx, mz, expRadius);
    this.audio.explosion();
    this.camera.addTrauma(CFG.camera.trauma.explosion);

    enemies.applyRadialAoE(
      mx,
      mz,
      expRadius,
      CFG.mines.dmgEnemy,
      CFG.mines.radialImpulse,
      player
    );

    if (player.alive) {
      const pdx = player.body.x - mx;
      const pdz = player.body.z - mz;
      const hitR = expRadius + player.body.radius;
      if (pdx * pdx + pdz * pdz <= hitR * hitR) {
        this.onPlayerDamaged.emit(CFG.mines.dmgPlayer);
      }
    }

    const chainReach = expRadius + CFG.mines.visualRadius;
    const chainReachSq = chainReach * chainReach;
    for (let i = 0; i < this.slots.length; i++) {
      const other = this.slots[i]!;
      if (!other.active) {
        continue;
      }
      const dx = other.body.x - mx;
      const dz = other.body.z - mz;
      if (dx * dx + dz * dz <= chainReachSq) {
        if (other.state === 'idle') {
          other.state = 'armed';
          other.fuseRemaining = CFG.mines.chainStagger;
        } else if (other.fuseRemaining > CFG.mines.chainStagger) {
          other.fuseRemaining = CFG.mines.chainStagger;
        }
      }
    }
  }
}
