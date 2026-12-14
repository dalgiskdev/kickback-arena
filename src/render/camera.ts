import * as THREE from 'three';
import { CFG } from '../config';

const DEG_TO_RAD = Math.PI / 180;
const NARROW_ASPECT_THRESHOLD = 1.3;
const MIN_CLAMPED_ASPECT = 0.45;
const MAX_DYNAMIC_FOV = 64;
const MAX_DISTANCE_SCALE = 1.65;

function clampVectorLength(
  x: number,
  z: number,
  maxLen: number,
  out: THREE.Vector2
): void {
  const lenSq = x * x + z * z;
  if (lenSq > maxLen * maxLen) {
    const scale = maxLen / Math.sqrt(lenSq);
    out.set(x * scale, z * scale);
  } else {
    out.set(x, z);
  }
}

export class ArenaCamera {
  public readonly camera: THREE.PerspectiveCamera;

  private focusX = 0;
  private focusZ = 0;
  private baseFov: number = CFG.camera.fov;
  private distanceScale = 1;
  private trauma = 0;
  private shakeClock = 0;
  private fovKickTimer = 0;
  private fovKickPeak = 0;
  private punchDirX = 0;
  private punchDirZ = 0;
  private punchTimer = 0;
  private punchDuration = 0.12;
  private punchMagnitude = 0;

  private readonly velLook = new THREE.Vector2();
  private readonly aimLook = new THREE.Vector2();

  public constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(
      CFG.camera.fov,
      aspect,
      CFG.camera.near,
      CFG.camera.far
    );
    this.updateResponsiveFraming(aspect);
    this.reset(0, 0);
  }

  private requiredDistance(aspect: number, fovDeg: number): number {
    const tanHalf = Math.tan((fovDeg * DEG_TO_RAD) / 2);
    const half = CFG.arena.circumradius * CFG.camera.framingMarginScale;
    const byHeight = half / tanHalf;
    const byWidth = half / (tanHalf * aspect);
    return Math.max(byHeight, byWidth);
  }

  private updateResponsiveFraming(aspect: number): void {
    const safeAspect = Math.max(aspect, MIN_CLAMPED_ASPECT);
    if (safeAspect < NARROW_ASPECT_THRESHOLD) {
      const ratio = NARROW_ASPECT_THRESHOLD / safeAspect;
      this.baseFov = Math.min(
        MAX_DYNAMIC_FOV,
        CFG.camera.fov * Math.pow(ratio, 0.25)
      );
      const refDist = this.requiredDistance(NARROW_ASPECT_THRESHOLD, CFG.camera.fov);
      const needDist = this.requiredDistance(safeAspect, this.baseFov);
      this.distanceScale = Math.min(
        CFG.camera.framingMaxDistanceScale,
        Math.max(1, needDist / refDist)
      );
    } else {
      this.baseFov = CFG.camera.fov;
      this.distanceScale = 1;
    }
  }

  public resize(width: number, height: number): void {
    const aspect = Math.max(width, 1) / Math.max(height, 1);
    this.camera.aspect = aspect;
    this.updateResponsiveFraming(aspect);
    if (this.fovKickTimer <= 0) {
      this.camera.fov = this.baseFov;
    }
    this.camera.updateProjectionMatrix();
  }

  public reset(playerX: number, playerZ: number): void {
    this.focusX = playerX;
    this.focusZ = playerZ;
    this.trauma = 0;
    this.fovKickTimer = 0;
    this.fovKickPeak = 0;
    this.punchTimer = 0;
    this.punchMagnitude = 0;
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(
      playerX + CFG.camera.offsetX * this.distanceScale,
      CFG.camera.offsetY * this.distanceScale,
      playerZ + CFG.camera.offsetZ * this.distanceScale
    );
    this.camera.lookAt(playerX, 0, playerZ);
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1, Math.max(0, this.trauma + amount));
  }

  public triggerFovKick(deg: number, duration: number): void {
    this.fovKickPeak = deg;
    this.fovKickTimer = duration;
  }

  public triggerDirectionalPunch(
    dirX: number,
    dirZ: number,
    magnitude: number,
    duration: number
  ): void {
    const len = Math.hypot(dirX, dirZ);
    if (len <= CFG.physics.epsilon) {
      return;
    }
    this.punchDirX = dirX / len;
    this.punchDirZ = dirZ / len;
    this.punchMagnitude = magnitude;
    this.punchDuration = Math.max(CFG.physics.epsilon, duration);
    this.punchTimer = this.punchDuration;
  }

  public update(
    frameDt: number,
    interpPlayerX: number,
    interpPlayerZ: number,
    velX: number,
    velZ: number,
    aimOffsetX: number,
    aimOffsetZ: number
  ): void {
    clampVectorLength(
      velX * CFG.camera.velLookaheadScale,
      velZ * CFG.camera.velLookaheadScale,
      CFG.camera.velLookaheadMax,
      this.velLook
    );

    clampVectorLength(
      aimOffsetX * CFG.camera.aimLookaheadScale,
      aimOffsetZ * CFG.camera.aimLookaheadScale,
      CFG.camera.aimLookaheadMax,
      this.aimLook
    );

    const desiredX = interpPlayerX + this.velLook.x + this.aimLook.x;
    const desiredZ = interpPlayerZ + this.velLook.y + this.aimLook.y;

    const blend = 1 - Math.exp(-CFG.camera.followStiffness * frameDt);
    this.focusX += (desiredX - this.focusX) * blend;
    this.focusZ += (desiredZ - this.focusZ) * blend;

    this.shakeClock += frameDt;
    if (this.trauma > 0) {
      this.trauma = Math.max(0, this.trauma - CFG.camera.traumaDecay * frameDt);
    }

    const shakeMag = this.trauma * this.trauma;
    const maxOff = CFG.camera.maxShakeOffset * shakeMag;
    const shakeX = Math.sin(this.shakeClock * CFG.camera.shakeFreqX) * maxOff;
    const shakeY = Math.cos(this.shakeClock * CFG.camera.shakeFreqY) * maxOff;
    const shakeZ = Math.sin(this.shakeClock * CFG.camera.shakeFreqZ) * maxOff;
    const shakeRoll =
      Math.sin(this.shakeClock * CFG.camera.shakeFreqRoll) *
      (CFG.camera.maxShakeRollDeg * DEG_TO_RAD) *
      shakeMag;

    if (this.fovKickTimer > 0) {
      this.fovKickTimer = Math.max(0, this.fovKickTimer - frameDt);
      const ratio =
        CFG.camera.railgunFovKickDuration > 0
          ? this.fovKickTimer / CFG.camera.railgunFovKickDuration
          : 0;
      this.camera.fov = this.baseFov + this.fovKickPeak * Math.min(1, ratio);
      this.camera.updateProjectionMatrix();
    } else if (this.camera.fov !== this.baseFov) {
      this.camera.fov = this.baseFov;
      this.camera.updateProjectionMatrix();
    }

    let punchX = 0;
    let punchZ = 0;
    if (this.punchTimer > 0) {
      this.punchTimer = Math.max(0, this.punchTimer - frameDt);
      const t = this.punchTimer / this.punchDuration;
      const spring = Math.sin(t * Math.PI);
      punchX = this.punchDirX * this.punchMagnitude * spring;
      punchZ = this.punchDirZ * this.punchMagnitude * spring;
    }

    this.camera.position.set(
      this.focusX + CFG.camera.offsetX * this.distanceScale + shakeX + punchX,
      CFG.camera.offsetY * this.distanceScale + shakeY,
      this.focusZ + CFG.camera.offsetZ * this.distanceScale + shakeZ + punchZ
    );

    const lookX = interpPlayerX + (this.focusX - interpPlayerX) + shakeX + punchX;
    const lookZ = interpPlayerZ + (this.focusZ - interpPlayerZ) + shakeZ + punchZ;
    this.camera.lookAt(lookX, 0, lookZ);
    if (shakeRoll !== 0) {
      this.camera.rotateZ(shakeRoll);
    }
  }
}
