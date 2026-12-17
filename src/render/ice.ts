import * as THREE from 'three';
import { CFG } from '../config';

const HALF = 0.5;
const TWO_PI = Math.PI * 2;

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function drawRinkMarkings(ctx: CanvasRenderingContext2D, size: number): void {
  const center = size * HALF;

  ctx.save();

  const blueOffset = size * CFG.art.rinkBlueLineOffsetRatio;
  ctx.strokeStyle = CFG.art.rinkLineBlue;
  ctx.lineWidth = CFG.art.rinkBlueLineWidth;
  ctx.beginPath();
  ctx.moveTo(0, center - blueOffset);
  ctx.lineTo(size, center - blueOffset);
  ctx.moveTo(0, center + blueOffset);
  ctx.lineTo(size, center + blueOffset);
  ctx.stroke();

  ctx.strokeStyle = CFG.art.rinkLineRed;
  ctx.lineWidth = CFG.art.rinkCenterLineWidth;
  ctx.beginPath();
  ctx.moveTo(0, center);
  ctx.lineTo(size, center);
  ctx.stroke();

  const outerRingRadius = size * CFG.art.rinkOuterRingRadiusRatio;
  ctx.strokeStyle = CFG.art.rinkLineBlue;
  ctx.lineWidth = CFG.art.rinkCircleLineWidth;
  ctx.beginPath();
  ctx.arc(center, center, outerRingRadius, 0, TWO_PI);
  ctx.stroke();

  const centerCircleRadius = size * CFG.art.rinkCenterCircleRadiusRatio;
  ctx.fillStyle = CFG.art.rinkCreaseFill;
  ctx.beginPath();
  ctx.arc(center, center, centerCircleRadius, 0, TWO_PI);
  ctx.fill();

  ctx.strokeStyle = CFG.art.rinkLineBlue;
  ctx.lineWidth = CFG.art.rinkCircleLineWidth;
  ctx.beginPath();
  ctx.arc(center, center, centerCircleRadius, 0, TWO_PI);
  ctx.stroke();

  ctx.fillStyle = CFG.art.rinkLineRed;
  ctx.beginPath();
  ctx.arc(center, center, size * CFG.art.rinkCenterDotRadiusRatio, 0, TWO_PI);
  ctx.fill();

  const faceoffOffset = size * CFG.art.rinkFaceoffOffsetRatio;
  const faceoffRadius = size * CFG.art.rinkFaceoffCircleRadiusRatio;
  const signs = [-1, 1] as const;

  ctx.strokeStyle = CFG.art.rinkLineRed;
  ctx.lineWidth = CFG.art.rinkCircleLineWidth;
  for (let ix = 0; ix < signs.length; ix++) {
    for (let iy = 0; iy < signs.length; iy++) {
      const fx = center + signs[ix]! * faceoffOffset;
      const fy = center + signs[iy]! * faceoffOffset;
      ctx.beginPath();
      ctx.arc(fx, fy, faceoffRadius, 0, TWO_PI);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(fx, fy, size * CFG.art.rinkCenterDotRadiusRatio * HALF, 0, TWO_PI);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawFrostNoise(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.save();
  const brightStyle = `rgba(255, 255, 255, ${CFG.art.iceNoiseAlpha})`;
  const darkStyle = `rgba(30, 75, 105, ${CFG.art.iceNoiseAlpha})`;
  const halfDots = Math.floor(CFG.art.iceNoiseDots * HALF);

  ctx.fillStyle = brightStyle;
  ctx.beginPath();
  for (let i = 0; i < halfDots; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const dotSize = randRange(1, 2.6);
    ctx.rect(x, y, dotSize, dotSize);
  }
  ctx.fill();

  ctx.fillStyle = darkStyle;
  ctx.beginPath();
  for (let i = halfDots; i < CFG.art.iceNoiseDots; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const dotSize = randRange(1, 2.6);
    ctx.rect(x, y, dotSize, dotSize);
  }
  ctx.fill();
  ctx.restore();
}

function drawSkateScratches(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.save();
  for (let i = 0; i < CFG.art.iceScratchCount; i++) {
    const cx = Math.random() * size;
    const cy = Math.random() * size;
    const radius = randRange(CFG.art.iceScratchRadiusMin, CFG.art.iceScratchRadiusMax);
    const startAngle = Math.random() * TWO_PI;
    const arcSpan = randRange(0.2, 0.95);
    const alpha = randRange(CFG.art.iceScratchAlphaMin, CFG.art.iceScratchAlphaMax);
    ctx.strokeStyle = `rgba(240, 252, 255, ${alpha.toFixed(3)})`;
    ctx.lineWidth = randRange(
      CFG.art.iceScratchLineWidthMin,
      CFG.art.iceScratchLineWidthMax
    );
    ctx.beginPath();
    ctx.arc(cx, cy, radius, startAngle, startAngle + arcSpan);
    ctx.stroke();
  }
  ctx.restore();
}

function drawIceCracks(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.save();
  ctx.strokeStyle = `rgba(232, 250, 255, ${CFG.art.iceCrackAlpha})`;
  ctx.lineWidth = CFG.art.iceCrackWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < CFG.art.iceCrackCount; i++) {
    let x = randRange(size * 0.12, size * 0.88);
    let y = randRange(size * 0.12, size * 0.88);
    let angle = Math.random() * TWO_PI;
    const segments = Math.floor(
      randRange(CFG.art.iceCrackSegmentsMin, CFG.art.iceCrackSegmentsMax + 1)
    );

    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < segments; s++) {
      angle += randRange(-CFG.art.iceCrackJitterRad, CFG.art.iceCrackJitterRad);
      const step = randRange(CFG.art.iceCrackStepMin, CFG.art.iceCrackStepMax);
      x += Math.cos(angle) * step;
      y += Math.sin(angle) * step;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function generateIceTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = CFG.art.iceCanvasSize;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, CFG.art.iceGradTop);
    grad.addColorStop(HALF, CFG.art.iceGradMid);
    grad.addColorStop(1, CFG.art.iceGradBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    drawRinkMarkings(ctx, size);
    drawFrostNoise(ctx, size);
    drawSkateScratches(ctx, size);
    drawIceCracks(ctx, size);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(CFG.art.iceAnisotropy, maxAnisotropy);
  texture.needsUpdate = true;
  return texture;
}
