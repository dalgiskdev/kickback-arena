import * as THREE from 'three';
import { CFG } from '../config';

const DEG_TO_RAD = Math.PI / 180;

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
  private trauma = 0;
  private shakeClock = 0;
  private fovKickTimer = 0;
  private fovKickPeak = 0;

  private readonly velLook = new THREE.Vector2();
  private readonly aimLook = new THREE.Vector2();

  public constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(
      CFG.camera.fov,
      aspect,
      CFG.camera.near,
      CFG.camera.far
    );
    this.reset(0, 0);
  }

  public resize(width: number, height: number): void {
    this.camera.aspect = Math.max(width, 1) / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }

  public reset(playerX: number, playerZ: number): void {
    this.focusX = playerX;
    this.focusZ = playerZ;
    this.trauma = 0;
    this.fovKickTimer = 0;
    this.camera.fov = CFG.camera.fov;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(
      playerX + CFG.camera.offsetX,
      CFG.camera.offsetY,
      playerZ + CFG.camera.offsetZ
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
      this.camera.fov = CFG.camera.fov + this.fovKickPeak * Math.min(1, ratio);
      this.camera.updateProjectionMatrix();
    } else if (this.camera.fov !== CFG.camera.fov) {
      this.camera.fov = CFG.camera.fov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.set(
      this.focusX + CFG.camera.offsetX + shakeX,
      CFG.camera.offsetY + shakeY,
      this.focusZ + CFG.camera.offsetZ + shakeZ
    );

    const lookX = interpPlayerX + (this.focusX - interpPlayerX) + shakeX;
    const lookZ = interpPlayerZ + (this.focusZ - interpPlayerZ) + shakeZ;
    this.camera.lookAt(lookX, 0, lookZ);
    if (shakeRoll !== 0) {
      this.camera.rotateZ(shakeRoll);
    }
  }
}
