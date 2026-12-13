import * as THREE from 'three';
import { CFG } from '../config';
import { SynthAudio } from '../audio/synth';
import { TypedSignal } from '../core/events';
import { SharedMaterials } from '../render/materials';
import { EffectsManager } from './particles';
import { Player } from './player';
import { WeaponSystem } from './weapons';

export type PickupType = 'minigun' | 'railgun' | 'health';

export interface PickupCollectedEvent {
  type: PickupType;
  toast: string;
  x: number;
  z: number;
  colorHex: number;
}

interface PickupSlot {
  active: boolean;
  type: PickupType;
  x: number;
  z: number;
  age: number;
  lifeRemaining: number;
  rootGroup: THREE.Group;
  floatingGroup: THREE.Group;
  hexMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  crossGroup: THREE.Group;
}

const HALF = 0.5;
const TWO_PI = Math.PI * 2;
const SPAWN_ATTEMPTS = 20;

export class PickupManager {
  public readonly onCollected = new TypedSignal<PickupCollectedEvent>();

  private readonly slots: PickupSlot[] = [];
  private cursor = 0;
  private nextIsRailgun = false;

  private readonly materials: SharedMaterials;
  private readonly effects: EffectsManager;
  private readonly audio: SynthAudio;
  private readonly collectedScratch: PickupCollectedEvent = {
    type: 'minigun',
    toast: 'MINIGUN!',
    x: 0,
    z: 0,
    colorHex: CFG.art.pickupMinigunColor,
  };

  public constructor(
    scene: THREE.Scene,
    materials: SharedMaterials,
    effects: EffectsManager,
    audio: SynthAudio
  ) {
    this.materials = materials;
    this.effects = effects;
    this.audio = audio;

    const hexGeo = new THREE.CylinderGeometry(
      CFG.pickups.hexRadius,
      CFG.pickups.hexRadius,
      CFG.pickups.hexHeight,
      CFG.pickups.hexSegments
    );
    const ringGeo = new THREE.RingGeometry(
      CFG.pickups.ringInnerRadius,
      CFG.pickups.ringOuterRadius,
      CFG.pickups.hexSegments
    );
    ringGeo.rotateX(-Math.PI * HALF);

    const crossArmA = new THREE.BoxGeometry(0.65, 0.14, 0.2);
    const crossArmB = new THREE.BoxGeometry(0.2, 0.14, 0.65);

    for (let i = 0; i < CFG.pools.pickups; i++) {
      const rootGroup = new THREE.Group();
      rootGroup.visible = false;

      const shadow = materials.createBlobShadowMesh(CFG.pickups.hexRadius);
      rootGroup.add(shadow);

      const floatingGroup = new THREE.Group();
      floatingGroup.position.y = CFG.pickups.baseY;
      rootGroup.add(floatingGroup);

      const hexMesh = new THREE.Mesh(hexGeo, materials.pickupMinigun);
      hexMesh.rotation.x = 0.35;
      floatingGroup.add(hexMesh);

      const ringMesh = new THREE.Mesh(ringGeo, materials.pickupMinigun);
      floatingGroup.add(ringMesh);

      const crossGroup = new THREE.Group();
      const m1 = new THREE.Mesh(crossArmA, materials.hitFlash);
      const m2 = new THREE.Mesh(crossArmB, materials.hitFlash);
      m1.position.y = CFG.pickups.hexHeight * 0.7;
      m2.position.y = CFG.pickups.hexHeight * 0.7;
      crossGroup.add(m1);
      crossGroup.add(m2);
      crossGroup.visible = false;
      floatingGroup.add(crossGroup);

      scene.add(rootGroup);

      this.slots.push({
        active: false,
        type: 'minigun',
        x: 0,
        z: 0,
        age: 0,
        lifeRemaining: 0,
        rootGroup,
        floatingGroup,
        hexMesh,
        ringMesh,
        crossGroup,
      });
    }
  }

  public reset(): void {
    this.nextIsRailgun = false;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      s.active = false;
      s.rootGroup.visible = false;
    }
  }

  public onWaveStarted(waveNumber: number, playerX: number, playerZ: number): void {
    if (waveNumber >= CFG.pickups.weaponStartWave) {
      const type: PickupType = this.nextIsRailgun ? 'railgun' : 'minigun';
      this.nextIsRailgun = !this.nextIsRailgun;
      this.spawnRandom(type, playerX, playerZ);
    }

    if (waveNumber % CFG.pickups.healthWaveInterval === 0) {
      this.spawnRandom('health', playerX, playerZ);
    }
  }

  public spawnAt(type: PickupType, x: number, z: number): void {
    const slot = this.slots[this.cursor]!;
    this.cursor = (this.cursor + 1) % this.slots.length;

    slot.active = true;
    slot.type = type;
    slot.x = x;
    slot.z = z;
    slot.age = 0;
    slot.lifeRemaining = CFG.pickups.lifetime;

    const mat =
      type === 'minigun'
        ? this.materials.pickupMinigun
        : type === 'railgun'
          ? this.materials.pickupRailgun
          : this.materials.pickupHealth;

    slot.hexMesh.material = mat;
    slot.ringMesh.material = mat;
    slot.crossGroup.visible = type === 'health';
    slot.rootGroup.position.set(x, 0, z);
    slot.rootGroup.visible = true;
  }

  public fixedUpdate(
    dt: number,
    player: Player,
    weapons: WeaponSystem
  ): void {
    const collectDist = CFG.pickups.pickupRadius + player.body.radius * 0.25;
    const collectDistSq = collectDist * collectDist;

    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (!s.active) {
        continue;
      }

      s.age += dt;
      s.lifeRemaining -= dt;
      if (s.lifeRemaining <= 0) {
        s.active = false;
        s.rootGroup.visible = false;
        continue;
      }

      if (player.alive) {
        const dx = player.body.x - s.x;
        const dz = player.body.z - s.z;
        if (dx * dx + dz * dz <= collectDistSq) {
          this.collectPickup(s, player, weapons);
        }
      }
    }
  }

  public renderUpdate(frameDt: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i]!;
      if (!s.active) {
        continue;
      }

      s.floatingGroup.rotation.y += CFG.pickups.spinSpeed * frameDt;
      s.floatingGroup.position.y =
        CFG.pickups.baseY + Math.sin(s.age * CFG.pickups.bobFreq) * CFG.pickups.bobAmp;

      if (s.lifeRemaining <= CFG.pickups.blinkLastSec) {
        const visible =
          Math.sin(s.lifeRemaining * CFG.pickups.blinkHz * TWO_PI) > 0;
        s.rootGroup.visible = visible;
      } else {
        s.rootGroup.visible = true;
      }
    }
  }

  private spawnRandom(type: PickupType, playerX: number, playerZ: number): void {
    const minPlayerDistSq =
      CFG.pickups.minPlayerDist * CFG.pickups.minPlayerDist;
    let chosenX = 0;
    let chosenZ = 0;

    for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
      const angle = Math.random() * TWO_PI;
      const radius =
        CFG.pickups.minRadius +
        Math.random() * (CFG.pickups.maxRadius - CFG.pickups.minRadius);
      const cx = Math.cos(angle) * radius;
      const cz = Math.sin(angle) * radius;
      const dx = cx - playerX;
      const dz = cz - playerZ;
      chosenX = cx;
      chosenZ = cz;
      if (dx * dx + dz * dz >= minPlayerDistSq) {
        break;
      }
    }

    this.spawnAt(type, chosenX, chosenZ);
  }

  private collectPickup(
    slot: PickupSlot,
    player: Player,
    weapons: WeaponSystem
  ): void {
    slot.active = false;
    slot.rootGroup.visible = false;

    let toast = 'MINIGUN!';
    let colorHex: number = CFG.art.pickupMinigunColor;

    if (slot.type === 'minigun') {
      weapons.equip('minigun');
      toast = 'MINIGUN!';
      colorHex = CFG.art.pickupMinigunColor;
    } else if (slot.type === 'railgun') {
      weapons.equip('railgun');
      toast = 'RAILGUN!';
      colorHex = CFG.art.pickupRailgunColor;
    } else {
      player.heal(CFG.pickups.healthRestore);
      toast = `+${CFG.pickups.healthRestore} HP!`;
      colorHex = CFG.art.pickupHealthColor;
    }

    this.audio.pickup();
    this.effects.spawnEnemyBurst(slot.x, CFG.pickups.baseY, slot.z, colorHex);

    this.collectedScratch.type = slot.type;
    this.collectedScratch.toast = toast;
    this.collectedScratch.x = slot.x;
    this.collectedScratch.z = slot.z;
    this.collectedScratch.colorHex = colorHex;
    this.onCollected.emit(this.collectedScratch);
  }
}
