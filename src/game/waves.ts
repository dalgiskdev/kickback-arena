import * as THREE from 'three';
import { CFG } from '../config';
import { SynthAudio } from '../audio/synth';
import { TypedSignal } from '../core/events';
import { EnemyArchetype, EnemyManager } from './enemies';
import { MineManager } from './mines';
import { WallSegment } from './physics';
import { PickupManager } from './pickups';
import { Player } from './player';

interface TelegraphSlot {
  active: boolean;
  archetype: EnemyArchetype;
  x: number;
  z: number;
  remaining: number;
  duration: number;
  hpScale: number;
  vmaxScale: number;
  group: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  beamMat: THREE.MeshBasicMaterial;
  beamMesh: THREE.Mesh;
}

const HALF = 0.5;
const TWO_PI = Math.PI * 2;
const WALL_MARGIN = 0.25;

function getArchetypeColor(archetype: EnemyArchetype): number {
  if (archetype === 'chaser') {
    return CFG.art.enemyChaserColor;
  }
  if (archetype === 'sniper') {
    return CFG.art.enemySniperColor;
  }
  return CFG.art.enemyBruiserCoreColor;
}

function getArchetypeRadius(archetype: EnemyArchetype): number {
  if (archetype === 'chaser') {
    return CFG.enemies.chaser.radius;
  }
  if (archetype === 'sniper') {
    return CFG.enemies.sniper.radius;
  }
  return CFG.enemies.bruiser.radius;
}

export class WaveDirector {
  public readonly onWaveBanner = new TypedSignal<number>();
  public readonly onWaveCleared = new TypedSignal<number>();
  public readonly onMilestoneBreak = new TypedSignal<number>();

  private currentWave = 0;
  private phase: 'interwave' | 'combat' | 'milestone_wait' = 'interwave';
  private interWaveTimer = 0;
  private cadenceTimer = 0;
  private currentHpScale = 1;
  private currentVmaxScale = 1;
  private pendingGraceTelegraph = 0;
  private activeWaveTelegraphDuration: number = CFG.waves.spawnTelegraph;

  private readonly spawnQueue: EnemyArchetype[] = [];
  private readonly telegraphs: TelegraphSlot[] = [];

  private readonly walls: readonly WallSegment[];
  private readonly audio: SynthAudio;

  public constructor(
    scene: THREE.Scene,
    walls: readonly WallSegment[],
    audio: SynthAudio
  ) {
    this.walls = walls;
    this.audio = audio;

    const ringGeo = new THREE.RingGeometry(
      CFG.waves.telegraphInnerRadius,
      CFG.waves.telegraphOuterRadius,
      CFG.waves.telegraphSegments
    );
    ringGeo.rotateX(-Math.PI * HALF);

    const beamGeo = new THREE.CylinderGeometry(
      CFG.waves.telegraphInnerRadius * 0.65,
      CFG.waves.telegraphInnerRadius * 0.85,
      CFG.waves.telegraphBeamHeight,
      16,
      1,
      true
    );

    for (let i = 0; i < CFG.pools.spawnTelegraphs; i++) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: CFG.art.enemyChaserColor,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });

      const beamMat = new THREE.MeshBasicMaterial({
        color: CFG.art.enemyChaserColor,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });

      const group = new THREE.Group();
      group.visible = false;

      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = CFG.waves.telegraphY;
      group.add(ringMesh);

      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.y = CFG.waves.telegraphBeamHeight * HALF;
      group.add(beamMesh);

      scene.add(group);

      this.telegraphs.push({
        active: false,
        archetype: 'chaser',
        x: 0,
        z: 0,
        remaining: 0,
        duration: CFG.waves.spawnTelegraph,
        hpScale: 1,
        vmaxScale: 1,
        group,
        ringMat,
        beamMat,
        beamMesh,
      });
    }
  }

  public startFromWaveOne(): void {
    this.clearTelegraphs();
    this.spawnQueue.length = 0;
    this.currentWave = 0;
    this.pendingGraceTelegraph = 0;
    this.activeWaveTelegraphDuration = CFG.waves.spawnTelegraph;
    this.enterInterWave();
  }

  public resumeAfterMilestoneBreak(): void {
    this.pendingGraceTelegraph = CFG.waves.milestoneGrace;
    this.enterInterWave();
  }

  public getCurrentWave(): number {
    return Math.max(1, this.currentWave);
  }

  public getRemainingHostiles(enemies: EnemyManager): number {
    return (
      enemies.getActiveCount() +
      this.getActiveTelegraphCount() +
      this.spawnQueue.length
    );
  }

  public fixedUpdate(
    dt: number,
    player: Player,
    enemies: EnemyManager,
    mines: MineManager,
    pickups: PickupManager
  ): void {
    if (!player.alive || this.phase === 'milestone_wait') {
      return;
    }

    if (this.phase === 'interwave') {
      this.interWaveTimer -= dt;
      if (this.interWaveTimer <= 0) {
        this.beginCombatWave(player, mines, pickups);
      }
      return;
    }

    for (let i = 0; i < this.telegraphs.length; i++) {
      const t = this.telegraphs[i]!;
      if (!t.active) {
        continue;
      }

      t.remaining -= dt;
      if (t.remaining <= 0) {
        t.active = false;
        t.group.visible = false;
        enemies.spawn(t.archetype, t.x, t.z, t.hpScale, t.vmaxScale);
      }
    }

    if (this.cadenceTimer > 0) {
      this.cadenceTimer = Math.max(0, this.cadenceTimer - dt);
    }

    const totalInFlight =
      enemies.getActiveCount() + this.getActiveTelegraphCount();
    if (
      this.spawnQueue.length > 0 &&
      totalInFlight < CFG.waves.maxAlive &&
      this.cadenceTimer <= 0
    ) {
      const slot = this.findFreeTelegraph();
      if (slot) {
        const nextArchetype = this.spawnQueue.pop()!;
        this.startTelegraph(slot, nextArchetype, player.body.x, player.body.z);
        this.cadenceTimer = CFG.waves.spawnCadence;
      }
    }

    if (
      this.spawnQueue.length === 0 &&
      this.getActiveTelegraphCount() === 0 &&
      enemies.getActiveCount() === 0
    ) {
      this.onWaveCleared.emit(this.currentWave);
      if (
        this.currentWave > 0 &&
        this.currentWave % CFG.waves.milestoneInterval === 0
      ) {
        this.phase = 'milestone_wait';
        this.onMilestoneBreak.emit(this.currentWave);
      } else {
        this.enterInterWave();
      }
    }
  }

  public renderUpdate(): void {
    for (let i = 0; i < this.telegraphs.length; i++) {
      const t = this.telegraphs[i]!;
      if (!t.active) {
        continue;
      }
      const duration = Math.max(CFG.physics.epsilon, t.duration);
      const progress = 1 - Math.max(0, t.remaining / duration);
      const ringScale = 0.65 + progress * 0.55;
      t.group.scale.set(ringScale, 1, ringScale);
      t.ringMat.opacity = 0.35 + progress * 0.65;
      t.beamMat.opacity = 0.1 + progress * 0.38;
      t.beamMesh.scale.y = 0.3 + progress * 0.7;
    }
  }

  private enterInterWave(): void {
    this.phase = 'interwave';
    this.interWaveTimer = CFG.waves.interWavePause;
    const upcomingWave = this.currentWave + 1;
    this.onWaveBanner.emit(upcomingWave);
    this.audio.waveStart();
  }

  private beginCombatWave(
    player: Player,
    mines: MineManager,
    pickups: PickupManager
  ): void {
    this.currentWave += 1;
    this.phase = 'combat';
    this.cadenceTimer = 0;
    this.activeWaveTelegraphDuration = Math.max(
      CFG.waves.spawnTelegraph,
      this.pendingGraceTelegraph
    );
    this.pendingGraceTelegraph = 0;

    const n = this.currentWave;
    this.currentVmaxScale = Math.min(
      CFG.waves.vmaxScaleCap,
      1 + CFG.waves.vmaxScaleStep * n
    );
    this.currentHpScale = Math.min(
      CFG.waves.hpScaleCap,
      1 + CFG.waves.hpScaleStep * (n - 1)
    );

    this.buildWaveQueue(n);
    mines.spawnForWave(n, player.body.x, player.body.z);
    pickups.onWaveStarted(n, player.body.x, player.body.z);
  }

  private buildWaveQueue(wave: number): void {
    this.spawnQueue.length = 0;
    let budget = CFG.waves.baseBudget + CFG.waves.budgetPerWave * wave;
    const costs = CFG.waves.costs;

    const sniperUnlocked = wave >= CFG.waves.sniperUnlockWave;
    const bruiserUnlocked = wave >= CFG.waves.bruiserUnlockWave;

    if (bruiserUnlocked && budget >= costs.bruiser) {
      this.spawnQueue.push('bruiser');
      budget -= costs.bruiser;
    }
    if (sniperUnlocked && budget >= costs.sniper) {
      this.spawnQueue.push('sniper');
      budget -= costs.sniper;
    }

    const candidates: EnemyArchetype[] = [];
    while (budget > 0) {
      candidates.length = 0;
      if (budget >= costs.chaser) {
        candidates.push('chaser');
      }
      if (sniperUnlocked && budget >= costs.sniper) {
        candidates.push('sniper');
      }
      if (bruiserUnlocked && budget >= costs.bruiser) {
        candidates.push('bruiser');
      }
      if (candidates.length === 0) {
        break;
      }

      const pick = candidates[Math.floor(Math.random() * candidates.length)]!;
      this.spawnQueue.push(pick);
      budget -= costs[pick];
    }

    for (let i = this.spawnQueue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = this.spawnQueue[i]!;
      this.spawnQueue[i] = this.spawnQueue[j]!;
      this.spawnQueue[j] = tmp;
    }
  }

  private startTelegraph(
    slot: TelegraphSlot,
    archetype: EnemyArchetype,
    playerX: number,
    playerZ: number
  ): void {
    const enemyRadius = getArchetypeRadius(archetype);
    const minPlayerDistSq =
      CFG.waves.minPlayerDist * CFG.waves.minPlayerDist;

    let chosenX = 0;
    let chosenZ = -CFG.waves.spawnRingMin;

    for (
      let attempt = 0;
      attempt < CFG.enemies.shared.spawnSampleAttempts;
      attempt++
    ) {
      const angle = Math.random() * TWO_PI;
      const radius =
        CFG.waves.spawnRingMin +
        Math.random() * (CFG.waves.spawnRingMax - CFG.waves.spawnRingMin);
      const cx = Math.cos(angle) * radius;
      const cz = Math.sin(angle) * radius;

      const pdx = cx - playerX;
      const pdz = cz - playerZ;
      if (pdx * pdx + pdz * pdz < minPlayerDistSq) {
        continue;
      }

      if (!this.isInsideWalls(cx, cz, enemyRadius + WALL_MARGIN)) {
        continue;
      }

      chosenX = cx;
      chosenZ = cz;
      break;
    }

    const color = getArchetypeColor(archetype);
    const telegraphDur = this.activeWaveTelegraphDuration;
    slot.active = true;
    slot.archetype = archetype;
    slot.x = chosenX;
    slot.z = chosenZ;
    slot.duration = telegraphDur;
    slot.remaining = telegraphDur;
    slot.hpScale = this.currentHpScale;
    slot.vmaxScale = this.currentVmaxScale;
    slot.ringMat.color.setHex(color);
    slot.beamMat.color.setHex(color);
    slot.group.position.set(chosenX, 0, chosenZ);
    slot.group.scale.set(0.65, 1, 0.65);
    slot.group.visible = true;
  }

  private isInsideWalls(x: number, z: number, margin: number): boolean {
    for (let i = 0; i < this.walls.length; i++) {
      const w = this.walls[i]!;
      const signed = (x - w.ax) * w.nx + (z - w.az) * w.nz;
      if (signed < margin) {
        return false;
      }
    }
    return true;
  }

  private findFreeTelegraph(): TelegraphSlot | null {
    for (let i = 0; i < this.telegraphs.length; i++) {
      const t = this.telegraphs[i]!;
      if (!t.active) {
        return t;
      }
    }
    return null;
  }

  private getActiveTelegraphCount(): number {
    let count = 0;
    for (let i = 0; i < this.telegraphs.length; i++) {
      if (this.telegraphs[i]!.active) {
        count++;
      }
    }
    return count;
  }

  private clearTelegraphs(): void {
    for (let i = 0; i < this.telegraphs.length; i++) {
      const t = this.telegraphs[i]!;
      t.active = false;
      t.group.visible = false;
    }
  }
}
