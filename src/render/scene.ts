import * as THREE from 'three';
import { CFG } from '../config';
import { buildOctagonVertices, WallSegment } from '../game/physics';
import { generateIceTexture } from './ice';
import { SharedMaterials } from './materials';

const HALF = 0.5;
const DIAMETER_SCALE = 2;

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
  dispose: () => void;
}

export function createArenaScene(
  container: HTMLElement,
  walls: readonly WallSegment[],
  onResize: (width: number, height: number) => void
): ArenaScene {
  const renderer = new THREE.WebGLRenderer({
    antialias: CFG.renderer.antialias,
    powerPreference: CFG.renderer.powerPreference,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, CFG.renderer.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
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

  const apronGeo = new THREE.CircleGeometry(
    CFG.arena.outerApronRadius,
    CFG.arena.outerApronSegments
  );
  apronGeo.rotateX(-Math.PI * HALF);
  const apronMesh = new THREE.Mesh(apronGeo, materials.apron);
  apronMesh.position.y = CFG.arena.outerApronY;
  scene.add(apronMesh);

  const iceTexture = generateIceTexture(renderer.capabilities.getMaxAnisotropy());
  const iceMaterial = new THREE.MeshStandardMaterial({
    map: iceTexture,
    roughness: CFG.art.iceRoughness,
    metalness: CFG.art.iceMetalness,
  });
  const floorGeo = createOctagonFloorGeometry(CFG.arena.circumradius, CFG.arena.sides);
  const floorMesh = new THREE.Mesh(floorGeo, iceMaterial);
  scene.add(floorMesh);

  const thickness = CFG.arena.wallThickness;
  const wallHeight = CFG.arena.wallHeight;
  const cornerExtension = thickness * Math.tan(Math.PI / CFG.arena.sides);
  const stripHeight = CFG.arena.neonStripHeight;
  const stripDepth = Math.max(thickness - CFG.arena.neonStripInset * DIAMETER_SCALE, stripHeight);

  const arenaGroup = new THREE.Group();
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]!;
    const boxLength = w.length + cornerExtension * DIAMETER_SCALE;

    const wallGeo = new THREE.BoxGeometry(boxLength, wallHeight, thickness);
    const wallMesh = new THREE.Mesh(wallGeo, materials.wall);

    const centerX = w.midX - w.nx * thickness * HALF;
    const centerZ = w.midZ - w.nz * thickness * HALF;
    wallMesh.position.set(centerX, wallHeight * HALF, centerZ);
    wallMesh.rotation.y = -w.angle;
    arenaGroup.add(wallMesh);

    const neonGeo = new THREE.BoxGeometry(boxLength, stripHeight, stripDepth);
    const neonMesh = new THREE.Mesh(neonGeo, materials.wallNeon);
    neonMesh.position.set(centerX, wallHeight + stripHeight * HALF, centerZ);
    neonMesh.rotation.y = -w.angle;
    arenaGroup.add(neonMesh);
  }
  scene.add(arenaGroup);

  const handleResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, CFG.renderer.maxPixelRatio));
    renderer.setSize(width, height);
    onResize(width, height);
  };
  window.addEventListener('resize', handleResize);

  const dispose = (): void => {
    window.removeEventListener('resize', handleResize);
    renderer.dispose();
  };

  return {
    renderer,
    scene,
    materials,
    dispose,
  };
}
