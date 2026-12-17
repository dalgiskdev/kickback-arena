import * as THREE from 'three';
import { CFG } from '../config';
import { detectTouchDevice } from '../core/input';
import { buildOctagonVertices, WallSegment } from '../game/physics';
import { generateIceTexture } from './ice';
import { SharedMaterials } from './materials';

const HALF = 0.5;
const DIAMETER_SCALE = 2;

function computeEffectivePixelRatio(
  width: number,
  height: number,
  isMobile: boolean
): number {
  const rawDpr = window.devicePixelRatio || 1;
  const maxDpr = isMobile
    ? CFG.renderer.mobileMaxPixelRatio
    : CFG.renderer.maxPixelRatio;
  let dpr = Math.min(rawDpr, maxDpr);

  if (isMobile) {
    const logicalPixels = Math.max(1, width * height);
    const maxBudgetDpr = Math.sqrt(CFG.renderer.mobileMaxPixels / logicalPixels);
    dpr = Math.min(dpr, Math.max(1, maxBudgetDpr));
  }

  return Math.max(1, dpr);
}

function createOctagonFloorGeometry(
  circumradius: number,
  sides: number
): THREE.BufferGeometry {
  const verts = buildOctagonVertices(circumradius, sides);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const diameter = circumradius * DIAMETER_SCALE;

  for (let i = 0; i < verts.length; i++) {
    const curr = verts[i]!;
    const next = verts[(i + 1) % verts.length]!;

    positions.push(0, 0, 0);
    positions.push(next.x, 0, next.z);
    positions.push(curr.x, 0, curr.z);

    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);

    uvs.push(HALF, HALF);
    uvs.push(next.x / diameter + HALF, next.z / diameter + HALF);
    uvs.push(curr.x / diameter + HALF, curr.z / diameter + HALF);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

export interface ArenaScene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  materials: SharedMaterials;
  setSectorPalette: (
    fogHex: number,
    wallNeonHex: number,
    dirLightHex: number,
    floorTintHex: number,
    instant?: boolean
  ) => void;
  updatePalette: (frameDt: number) => void;
  warmup: (camera: THREE.Camera) => void;
  dispose: () => void;
}

export function createArenaScene(
  container: HTMLElement,
  walls: readonly WallSegment[],
  onResize: (width: number, height: number) => void
): ArenaScene {
  const isMobile =
    detectTouchDevice() ||
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches);

  const renderer = new THREE.WebGLRenderer({
    antialias: CFG.renderer.antialias,
    powerPreference: CFG.renderer.powerPreference,
  });
  const initWidth = Math.max(1, window.innerWidth);
  const initHeight = Math.max(1, window.innerHeight);
  renderer.setPixelRatio(
    computeEffectivePixelRatio(initWidth, initHeight, isMobile)
  );
  renderer.setSize(initWidth, initHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const bgColor = new THREE.Color(CFG.art.bgColor);
  scene.background = bgColor;
  scene.fog = new THREE.Fog(CFG.art.bgColor, CFG.art.fogNear, CFG.art.fogFar);

  const materials = new SharedMaterials();

  const hemiLight = new THREE.HemisphereLight(
    CFG.art.hemiSkyColor,
    CFG.art.hemiGroundColor,
    CFG.art.hemiIntensity
  );
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(
    CFG.art.dirLightColor,
    CFG.art.dirLightIntensity
  );
  dirLight.position.set(CFG.art.dirLightX, CFG.art.dirLightY, CFG.art.dirLightZ);
  scene.add(dirLight);

  const apronInnerRadius = Math.max(
    1,
    CFG.arena.circumradius * Math.cos(Math.PI / CFG.arena.sides) - 0.5
  );
  const apronGeo = new THREE.RingGeometry(
    apronInnerRadius,
    CFG.arena.outerApronRadius,
    CFG.arena.outerApronSegments
  );
  apronGeo.rotateX(-Math.PI * HALF);
  const apronMesh = new THREE.Mesh(apronGeo, materials.apron);
  apronMesh.position.y = CFG.arena.outerApronY;
  apronMesh.matrixAutoUpdate = false;
  apronMesh.updateMatrix();
  scene.add(apronMesh);

  const iceTexture = generateIceTexture(renderer.capabilities.getMaxAnisotropy());
  const iceMaterial = new THREE.MeshStandardMaterial({
    map: iceTexture,
    roughness: CFG.art.iceRoughness,
    metalness: CFG.art.iceMetalness,
  });
  const floorGeo = createOctagonFloorGeometry(CFG.arena.circumradius, CFG.arena.sides);
  const floorMesh = new THREE.Mesh(floorGeo, iceMaterial);
  floorMesh.matrixAutoUpdate = false;
  floorMesh.updateMatrix();
  scene.add(floorMesh);

  const thickness = CFG.arena.wallThickness;
  const wallHeight = CFG.arena.wallHeight;
  const cornerExtension = thickness * Math.tan(Math.PI / CFG.arena.sides);
  const stripHeight = CFG.arena.neonStripHeight;
  const stripDepth = Math.max(thickness - CFG.arena.neonStripInset * DIAMETER_SCALE, stripHeight);

  const arenaGroup = new THREE.Group();
  const wallCount = walls.length;
  const sharedBoxLength =
    (walls[0]?.length ?? 0) + cornerExtension * DIAMETER_SCALE;
  const sharedWallGeo = new THREE.BoxGeometry(sharedBoxLength, wallHeight, thickness);
  const sharedNeonGeo = new THREE.BoxGeometry(sharedBoxLength, stripHeight, stripDepth);

  const wallInstanced = new THREE.InstancedMesh(
    sharedWallGeo,
    materials.wall,
    wallCount
  );
  const neonInstanced = new THREE.InstancedMesh(
    sharedNeonGeo,
    materials.wallNeon,
    wallCount
  );

  const wallDummy = new THREE.Object3D();
  for (let i = 0; i < wallCount; i++) {
    const w = walls[i]!;
    const boxLength = w.length + cornerExtension * DIAMETER_SCALE;
    const scaleX = sharedBoxLength > 0 ? boxLength / sharedBoxLength : 1;
    const centerX = w.midX - w.nx * thickness * HALF;
    const centerZ = w.midZ - w.nz * thickness * HALF;

    wallDummy.position.set(centerX, wallHeight * HALF, centerZ);
    wallDummy.rotation.set(0, -w.angle, 0);
    wallDummy.scale.set(scaleX, 1, 1);
    wallDummy.updateMatrix();
    wallInstanced.setMatrixAt(i, wallDummy.matrix);

    wallDummy.position.set(centerX, wallHeight + stripHeight * HALF, centerZ);
    wallDummy.updateMatrix();
    neonInstanced.setMatrixAt(i, wallDummy.matrix);
  }
  wallInstanced.instanceMatrix.needsUpdate = true;
  wallInstanced.matrixAutoUpdate = false;
  wallInstanced.updateMatrix();
  wallInstanced.frustumCulled = false;

  neonInstanced.instanceMatrix.needsUpdate = true;
  neonInstanced.matrixAutoUpdate = false;
  neonInstanced.updateMatrix();
  neonInstanced.frustumCulled = false;

  arenaGroup.add(wallInstanced);
  arenaGroup.add(neonInstanced);
  arenaGroup.matrixAutoUpdate = false;
  arenaGroup.updateMatrix();
  scene.add(arenaGroup);

  const handleResize = (): void => {
    const vv = window.visualViewport;
    const width = Math.max(
      1,
      Math.round(container.clientWidth || (vv ? vv.width : window.innerWidth))
    );
    const height = Math.max(
      1,
      Math.round(container.clientHeight || (vv ? vv.height : window.innerHeight))
    );
    renderer.setPixelRatio(
      computeEffectivePixelRatio(width, height, isMobile)
    );
    renderer.setSize(width, height);
    onResize(width, height);
  };
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleResize);
  }

  const curFog = new THREE.Color(CFG.art.bgColor);
  const startFog = curFog.clone();
  const targetFog = curFog.clone();

  const curNeon = new THREE.Color(CFG.art.wallNeonColor);
  const startNeon = curNeon.clone();
  const targetNeon = curNeon.clone();

  const curDir = new THREE.Color(CFG.art.dirLightColor);
  const startDir = curDir.clone();
  const targetDir = curDir.clone();

  const curFloor = new THREE.Color(0xffffff);
  const startFloor = curFloor.clone();
  const targetFloor = curFloor.clone();

  let paletteLerpTimer = 0;

  const applyColorsNow = (): void => {
    bgColor.copy(curFog);
    if (scene.fog instanceof THREE.Fog) {
      scene.fog.color.copy(curFog);
    }
    materials.wallNeon.color.copy(curNeon);
    materials.wallNeon.emissive.copy(curNeon);
    dirLight.color.copy(curDir);
    iceMaterial.color.copy(curFloor);
  };

  const setSectorPalette = (
    fogHex: number,
    wallNeonHex: number,
    dirLightHex: number,
    floorTintHex: number,
    instant = false
  ): void => {
    targetFog.setHex(fogHex);
    targetNeon.setHex(wallNeonHex);
    targetDir.setHex(dirLightHex);
    targetFloor.setHex(floorTintHex);

    if (instant) {
      curFog.copy(targetFog);
      curNeon.copy(targetNeon);
      curDir.copy(targetDir);
      curFloor.copy(targetFloor);
      paletteLerpTimer = 0;
      applyColorsNow();
      return;
    }

    startFog.copy(curFog);
    startNeon.copy(curNeon);
    startDir.copy(curDir);
    startFloor.copy(curFloor);
    paletteLerpTimer = CFG.waves.sectorLerpDuration;
  };

  const updatePalette = (frameDt: number): void => {
    if (paletteLerpTimer <= 0) {
      return;
    }
    paletteLerpTimer = Math.max(0, paletteLerpTimer - frameDt);
    const t = 1 - paletteLerpTimer / CFG.waves.sectorLerpDuration;
    curFog.copy(startFog).lerp(targetFog, t);
    curNeon.copy(startNeon).lerp(targetNeon, t);
    curDir.copy(startDir).lerp(targetDir, t);
    curFloor.copy(startFloor).lerp(targetFloor, t);
    applyColorsNow();
  };

  const warmup = (camera: THREE.Camera): void => {
    const savedVisibility: Array<{ obj: THREE.Object3D; visible: boolean }> = [];
    const savedFrustum: Array<{ obj: THREE.Object3D; culled: boolean }> = [];
    const savedInstancedCounts: Array<{ mesh: THREE.InstancedMesh; count: number }> = [];
    const savedDrawRanges: Array<{ geo: THREE.BufferGeometry; start: number; count: number }> = [];

    scene.traverse((obj) => {
      if (!obj.visible) {
        savedVisibility.push({ obj, visible: false });
        obj.visible = true;
      }
      if (obj.frustumCulled) {
        savedFrustum.push({ obj, culled: true });
        obj.frustumCulled = false;
      }
      if (obj instanceof THREE.InstancedMesh && obj.count === 0) {
        savedInstancedCounts.push({ mesh: obj, count: 0 });
        obj.count = 1;
      } else if (
        obj instanceof THREE.Mesh &&
        obj.geometry.drawRange.count === 0
      ) {
        savedDrawRanges.push({
          geo: obj.geometry,
          start: obj.geometry.drawRange.start,
          count: 0,
        });
        obj.geometry.setDrawRange(0, 6);
      }
    });

    // Include materials that are only swapped onto meshes mid-combat
    const warmupGeo = new THREE.BoxGeometry(0.001, 0.001, 0.001);
    const swappedMaterials: readonly THREE.Material[] = [
      materials.playerHurt,
      materials.enemyElite,
      materials.hitFlash,
      materials.mineBeaconHot,
      materials.pickupRailgun,
      materials.pickupHealth,
    ];
    const tempMeshes: THREE.Mesh[] = [];
    for (let i = 0; i < swappedMaterials.length; i++) {
      const m = new THREE.Mesh(warmupGeo, swappedMaterials[i]!);
      m.position.set(0, -100, 0);
      m.frustumCulled = false;
      scene.add(m);
      tempMeshes.push(m);
    }

    renderer.compile(scene, camera);
    renderer.render(scene, camera);

    for (let i = 0; i < tempMeshes.length; i++) {
      scene.remove(tempMeshes[i]!);
    }
    warmupGeo.dispose();

    for (let i = 0; i < savedDrawRanges.length; i++) {
      const entry = savedDrawRanges[i]!;
      entry.geo.setDrawRange(entry.start, entry.count);
    }
    for (let i = 0; i < savedInstancedCounts.length; i++) {
      const entry = savedInstancedCounts[i]!;
      entry.mesh.count = entry.count;
    }
    for (let i = 0; i < savedFrustum.length; i++) {
      const entry = savedFrustum[i]!;
      entry.obj.frustumCulled = entry.culled;
    }
    for (let i = 0; i < savedVisibility.length; i++) {
      const entry = savedVisibility[i]!;
      entry.obj.visible = entry.visible;
    }

    renderer.render(scene, camera);
  };

  const dispose = (): void => {
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('orientationchange', handleResize);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', handleResize);
    }
    renderer.dispose();
  };

  return {
    renderer,
    scene,
    materials,
    setSectorPalette,
    updatePalette,
    warmup,
    dispose,
  };
}
