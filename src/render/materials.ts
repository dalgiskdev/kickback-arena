import * as THREE from 'three';
import { CFG } from '../config';

const HALF = 0.5;
const TWO_PI = Math.PI * 2;

export function createBlobShadowTexture(): THREE.CanvasTexture {
  const size = CFG.art.blobShadowCanvasSize;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const center = size * HALF;
    const grad = ctx.createRadialGradient(center, center, 0, center, center, center);
    grad.addColorStop(0, 'rgba(3, 8, 14, 0.95)');
    grad.addColorStop(0.5, 'rgba(3, 8, 14, 0.45)');
    grad.addColorStop(1, 'rgba(3, 8, 14, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function createMuzzleFlashTexture(): THREE.CanvasTexture {
  const size = CFG.art.muzzleFlashCanvasSize;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const center = size * HALF;
    const grad = ctx.createRadialGradient(center, center, 0, center, center, center);
    grad.addColorStop(0, 'rgba(255, 255, 240, 1.0)');
    grad.addColorStop(0.25, 'rgba(255, 232, 140, 0.92)');
    grad.addColorStop(0.58, 'rgba(53, 240, 208, 0.35)');
    grad.addColorStop(1, 'rgba(53, 240, 208, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(center, center, center, 0, TWO_PI);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class SharedMaterials {
  public readonly blobShadowTexture: THREE.CanvasTexture;
  public readonly muzzleFlashTexture: THREE.CanvasTexture;
  private readonly blobShadowGeometry: THREE.PlaneGeometry;

  public readonly blobShadow: THREE.MeshBasicMaterial;
  public readonly wall: THREE.MeshStandardMaterial;
  public readonly wallNeon: THREE.MeshStandardMaterial;
  public readonly apron: THREE.MeshBasicMaterial;

  public readonly playerBody: THREE.MeshStandardMaterial;
  public readonly playerHurt: THREE.MeshBasicMaterial;
  public readonly playerVisor: THREE.MeshBasicMaterial;
  public readonly playerGun: THREE.MeshStandardMaterial;
  public readonly playerChargeOrb: THREE.MeshBasicMaterial;
  public readonly recoilArrow: THREE.MeshBasicMaterial;

  public readonly bulletInstanced: THREE.MeshBasicMaterial;
  public readonly particleInstanced: THREE.MeshStandardMaterial;
  public readonly skidMark: THREE.MeshBasicMaterial;

  public readonly enemyChaser: THREE.MeshStandardMaterial;
  public readonly enemySniper: THREE.MeshStandardMaterial;
  public readonly sniperLaser: THREE.MeshBasicMaterial;
  public readonly enemyBruiser: THREE.MeshStandardMaterial;
  public readonly enemyBruiserCore: THREE.MeshBasicMaterial;
  public readonly enemyElite: THREE.MeshStandardMaterial;
  public readonly hitFlash: THREE.MeshBasicMaterial;

  public readonly mineBody: THREE.MeshStandardMaterial;
  public readonly mineBeaconIdle: THREE.MeshBasicMaterial;
  public readonly mineBeaconHot: THREE.MeshBasicMaterial;
  public readonly mineRing: THREE.MeshBasicMaterial;

  public readonly pickupMinigun: THREE.MeshStandardMaterial;
  public readonly pickupRailgun: THREE.MeshStandardMaterial;
  public readonly pickupHealth: THREE.MeshStandardMaterial;

  public constructor() {
    this.blobShadowTexture = createBlobShadowTexture();
    this.muzzleFlashTexture = createMuzzleFlashTexture();
    this.blobShadowGeometry = new THREE.PlaneGeometry(1, 1);
    this.blobShadowGeometry.rotateX(-Math.PI * HALF);

    this.blobShadow = new THREE.MeshBasicMaterial({
      map: this.blobShadowTexture,
      transparent: true,
      opacity: CFG.art.blobShadowOpacity,
      depthWrite: false,
    });

    this.wall = new THREE.MeshStandardMaterial({
      color: CFG.art.wallColor,
      roughness: CFG.art.wallRoughness,
      metalness: CFG.art.wallMetalness,
    });

    this.wallNeon = new THREE.MeshStandardMaterial({
      color: CFG.art.wallNeonColor,
      emissive: CFG.art.wallNeonColor,
      emissiveIntensity: CFG.art.wallNeonEmissiveIntensity,
      roughness: 0.2,
      metalness: 0.1,
    });

    this.apron = new THREE.MeshBasicMaterial({
      color: CFG.art.apronColor,
    });

    this.playerBody = new THREE.MeshStandardMaterial({
      color: CFG.art.playerColor,
      emissive: CFG.art.playerEmissive,
      emissiveIntensity: CFG.art.playerEmissiveIntensity,
      roughness: 0.24,
      metalness: 0.18,
    });

    this.playerHurt = new THREE.MeshBasicMaterial({
      color: CFG.art.playerHurtColor,
    });

    this.playerVisor = new THREE.MeshBasicMaterial({
      color: CFG.art.playerVisorColor,
    });

    this.playerGun = new THREE.MeshStandardMaterial({
      color: CFG.art.playerGunColor,
      roughness: 0.35,
      metalness: 0.65,
    });

    this.playerChargeOrb = new THREE.MeshBasicMaterial({
      color: CFG.art.pickupRailgunColor,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });

    this.recoilArrow = new THREE.MeshBasicMaterial({
      color: CFG.art.recoilArrowColor,
      transparent: true,
      opacity: CFG.player.recoilArrowOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.bulletInstanced = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });

    this.particleInstanced = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.06,
    });

    this.skidMark = new THREE.MeshBasicMaterial({
      color: CFG.art.skidMarkColor,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      side: THREE.DoubleSide,
    });

    this.enemyChaser = new THREE.MeshStandardMaterial({
      color: CFG.art.enemyChaserColor,
      emissive: CFG.art.enemyChaserEmissive,
      emissiveIntensity: 0.65,
      roughness: 0.3,
      metalness: 0.15,
    });

    this.enemySniper = new THREE.MeshStandardMaterial({
      color: CFG.art.enemySniperColor,
      emissive: CFG.art.enemySniperEmissive,
      emissiveIntensity: 0.72,
      roughness: 0.25,
      metalness: 0.22,
    });

    this.sniperLaser = new THREE.MeshBasicMaterial({
      color: CFG.art.enemySniperLaserColor,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.enemyBruiser = new THREE.MeshStandardMaterial({
      color: CFG.art.enemyBruiserColor,
      emissive: CFG.art.enemyBruiserEmissive,
      emissiveIntensity: 0.55,
      roughness: 0.42,
      metalness: 0.38,
    });

    this.enemyBruiserCore = new THREE.MeshBasicMaterial({
      color: CFG.art.enemyBruiserCoreColor,
    });

    this.enemyElite = new THREE.MeshStandardMaterial({
      color: 0xffd24d,
      emissive: 0xffa814,
      emissiveIntensity: 1.0,
      roughness: 0.22,
      metalness: 0.35,
    });

    this.hitFlash = new THREE.MeshBasicMaterial({
      color: CFG.art.hitFlashColor,
    });

    this.mineBody = new THREE.MeshStandardMaterial({
      color: CFG.art.mineBodyColor,
      roughness: 0.38,
      metalness: 0.5,
    });

    this.mineBeaconIdle = new THREE.MeshBasicMaterial({
      color: CFG.art.mineBeaconColor,
    });

    this.mineBeaconHot = new THREE.MeshBasicMaterial({
      color: CFG.art.hitFlashColor,
    });

    this.mineRing = new THREE.MeshBasicMaterial({
      color: CFG.art.mineRingColor,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.pickupMinigun = new THREE.MeshStandardMaterial({
      color: CFG.art.pickupMinigunColor,
      emissive: CFG.art.pickupMinigunColor,
      emissiveIntensity: 0.7,
      roughness: 0.2,
      metalness: 0.25,
    });

    this.pickupRailgun = new THREE.MeshStandardMaterial({
      color: CFG.art.pickupRailgunColor,
      emissive: CFG.art.pickupRailgunColor,
      emissiveIntensity: 0.75,
      roughness: 0.2,
      metalness: 0.25,
    });

    this.pickupHealth = new THREE.MeshStandardMaterial({
      color: CFG.art.pickupHealthColor,
      emissive: CFG.art.pickupHealthColor,
      emissiveIntensity: 0.7,
      roughness: 0.2,
      metalness: 0.2,
    });
  }

  public updateElitePulse(elapsedSec: number): void {
    const wave =
      0.5 + 0.5 * Math.sin(elapsedSec * CFG.waves.elitePulseHz * TWO_PI);
    this.enemyElite.emissiveIntensity =
      CFG.waves.eliteEmissiveMin +
      (CFG.waves.eliteEmissiveMax - CFG.waves.eliteEmissiveMin) * wave;
  }

  public createBlobShadowMesh(entityRadius: number): THREE.Mesh {
    const diameter = entityRadius * CFG.art.blobShadowScale;
    const mesh = new THREE.Mesh(this.blobShadowGeometry, this.blobShadow);
    mesh.scale.set(diameter, 1, diameter);
    mesh.position.y = CFG.art.blobShadowY;
    mesh.renderOrder = 1;
    return mesh;
  }
}
