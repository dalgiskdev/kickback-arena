import { CFG } from '../config';
import { TypedSignal } from '../core/events';

export type BodyKind = 'player' | 'enemy' | 'projectile' | 'mine';

export interface PhysicsBody {
  id: number;
  kind: BodyKind;
  active: boolean;
  x: number;
  z: number;
  prevX: number;
  prevZ: number;
  vx: number;
  vz: number;
  radius: number;
  mass: number;
  invMass: number;
  restitution: number;
  linearDamp: number;
  quadraticDrag: number;
  maxSpeed: number;
  collideBodies: boolean;
  collideWalls: boolean;
}

export interface WallSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  midX: number;
  midZ: number;
  nx: number;
  nz: number;
  length: number;
  angle: number;
}

export interface WallHitEvent {
  body: PhysicsBody;
  speed: number;
  contactX: number;
  contactZ: number;
  normalX: number;
  normalZ: number;
}

export interface BodiesCollideEvent {
  a: PhysicsBody;
  b: PhysicsBody;
  relativeSpeed: number;
  normalX: number;
  normalZ: number;
}

export interface BodyCreateOptions {
  kind: BodyKind;
  x?: number;
  z?: number;
  radius: number;
  mass: number;
  restitution: number;
  linearDamp?: number;
  quadraticDrag?: number;
  maxSpeed?: number;
  collideBodies?: boolean;
  collideWalls?: boolean;
  active?: boolean;
}

const TWO_PI = Math.PI * 2;
const HALF = 0.5;

export function buildOctagonVertices(
  circumradius: number,
  sides: number
): Array<{ x: number; z: number }> {
  const verts: Array<{ x: number; z: number }> = [];
  const halfStep = Math.PI / sides;
  for (let i = 0; i < sides; i++) {
    const theta = (i * TWO_PI) / sides + halfStep;
    verts.push({
      x: Math.cos(theta) * circumradius,
      z: Math.sin(theta) * circumradius,
    });
  }
  return verts;
}

export function buildArenaWalls(circumradius: number, sides: number): WallSegment[] {
  const verts = buildOctagonVertices(circumradius, sides);
  const walls: WallSegment[] = [];

  for (let i = 0; i < verts.length; i++) {
    const a = verts[i]!;
    const b = verts[(i + 1) % verts.length]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const midX = (a.x + b.x) * HALF;
    const midZ = (a.z + b.z) * HALF;
    const midLen = Math.hypot(midX, midZ);
    const nx = midLen > CFG.physics.epsilon ? -midX / midLen : 0;
    const nz = midLen > CFG.physics.epsilon ? -midZ / midLen : 1;
    const angle = Math.atan2(dz, dx);

    walls.push({
      ax: a.x,
      az: a.z,
      bx: b.x,
      bz: b.z,
      midX,
      midZ,
      nx,
      nz,
      length,
      angle,
    });
  }

  return walls;
}

export class PhysicsWorld {
  public readonly walls: readonly WallSegment[];
  public readonly onWallHit = new TypedSignal<WallHitEvent>();
  public readonly onBodiesCollide = new TypedSignal<BodiesCollideEvent>();

  private readonly bodies: PhysicsBody[] = [];
  private readonly activeCollideScratch: PhysicsBody[] = [];
  private readonly activeWallScratch: PhysicsBody[] = [];
  private nextId = 1;

  private readonly wallEventScratch: WallHitEvent;
  private readonly collideEventScratch: BodiesCollideEvent;

  public constructor() {
    this.walls = buildArenaWalls(CFG.arena.circumradius, CFG.arena.sides);
    const placeholder = this.makeRawBody({
      kind: 'player',
      radius: 1,
      mass: 1,
      restitution: 1,
      active: false,
    });
    this.wallEventScratch = {
      body: placeholder,
      speed: 0,
      contactX: 0,
      contactZ: 0,
      normalX: 0,
      normalZ: 1,
    };
    this.collideEventScratch = {
      a: placeholder,
      b: placeholder,
      relativeSpeed: 0,
      normalX: 1,
      normalZ: 0,
    };
  }

  public createBody(opts: BodyCreateOptions): PhysicsBody {
    const body = this.makeRawBody(opts);
    this.bodies.push(body);
    return body;
  }

  public removeBody(body: PhysicsBody): void {
    const idx = this.bodies.indexOf(body);
    if (idx !== -1) {
      this.bodies.splice(idx, 1);
    }
  }

  public getBodies(): readonly PhysicsBody[] {
    return this.bodies;
  }

  public teleportBody(body: PhysicsBody, x: number, z: number): void {
    body.x = x;
    body.z = z;
    body.prevX = x;
    body.prevZ = z;
    body.vx = 0;
    body.vz = 0;
  }

  public step(dt: number): void {
    const count = this.bodies.length;
    const activeCollide = this.activeCollideScratch;
    const activeWall = this.activeWallScratch;
    activeCollide.length = 0;
    activeWall.length = 0;

    for (let i = 0; i < count; i++) {
      const b = this.bodies[i]!;
      if (!b.active) {
        continue;
      }

      b.prevX = b.x;
      b.prevZ = b.z;

      if (b.linearDamp > 0) {
        const dampFactor = Math.exp(-b.linearDamp * dt);
        b.vx *= dampFactor;
        b.vz *= dampFactor;
      }

      if (b.quadraticDrag > 0 && b.invMass > 0) {
        const speed = Math.hypot(b.vx, b.vz);
        if (speed > CFG.physics.epsilon) {
          const dragDenom = 1 + b.quadraticDrag * b.invMass * speed * dt;
          b.vx /= dragDenom;
          b.vz /= dragDenom;
        }
      }

      if (b.maxSpeed > 0) {
        const speedSq = b.vx * b.vx + b.vz * b.vz;
        const maxSq = b.maxSpeed * b.maxSpeed;
        if (speedSq > maxSq) {
          const scale = b.maxSpeed / Math.sqrt(speedSq);
          b.vx *= scale;
          b.vz *= scale;
        }
      }

      b.x += b.vx * dt;
      b.z += b.vz * dt;

      if (b.collideBodies) {
        activeCollide.push(b);
      }
      if (b.collideWalls) {
        activeWall.push(b);
      }
    }

    const collideCount = activeCollide.length;
    for (let i = 0; i < collideCount; i++) {
      const a = activeCollide[i]!;
      for (let j = i + 1; j < collideCount; j++) {
        this.solveCirclePair(a, activeCollide[j]!);
      }
    }

    const wallCount = this.walls.length;
    const wallBodyCount = activeWall.length;
    for (let i = 0; i < wallBodyCount; i++) {
      const b = activeWall[i]!;
      for (let w = 0; w < wallCount; w++) {
        this.solveWallCollision(b, this.walls[w]!);
      }
    }
  }

  private solveCirclePair(a: PhysicsBody, b: PhysicsBody): void {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const minDist = a.radius + b.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) {
      return;
    }

    const invMassSum = a.invMass + b.invMass;
    if (invMassSum <= 0) {
      return;
    }

    const dist = Math.sqrt(distSq);
    let nx = 1;
    let nz = 0;
    if (dist > CFG.physics.epsilon) {
      nx = dx / dist;
      nz = dz / dist;
    }

    const penetration = minDist - dist;
    const correctionMag =
      (Math.max(penetration - CFG.physics.positionalSlop, 0) / invMassSum) *
      CFG.physics.positionalCorrection;

    a.x -= nx * correctionMag * a.invMass;
    a.z -= nz * correctionMag * a.invMass;
    b.x += nx * correctionMag * b.invMass;
    b.z += nz * correctionMag * b.invMass;

    const rvx = b.vx - a.vx;
    const rvz = b.vz - a.vz;
    const velAlongNormal = rvx * nx + rvz * nz;

    if (velAlongNormal < 0) {
      const e = Math.min(a.restitution, b.restitution);
      const impulseScalar = (-(1 + e) * velAlongNormal) / invMassSum;
      const impulseX = impulseScalar * nx;
      const impulseZ = impulseScalar * nz;

      a.vx -= impulseX * a.invMass;
      a.vz -= impulseZ * a.invMass;
      b.vx += impulseX * b.invMass;
      b.vz += impulseZ * b.invMass;

      this.collideEventScratch.a = a;
      this.collideEventScratch.b = b;
      this.collideEventScratch.relativeSpeed = -velAlongNormal;
      this.collideEventScratch.normalX = nx;
      this.collideEventScratch.normalZ = nz;
      this.onBodiesCollide.emit(this.collideEventScratch);
    }
  }

  private solveWallCollision(body: PhysicsBody, wall: WallSegment): void {
    const abx = wall.bx - wall.ax;
    const abz = wall.bz - wall.az;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq <= CFG.physics.epsilon) {
      return;
    }

    const apx = body.x - wall.ax;
    const apz = body.z - wall.az;
    let t = (apx * abx + apz * abz) / abLenSq;
    if (t < 0) {
      t = 0;
    } else if (t > 1) {
      t = 1;
    }

    const closestX = wall.ax + t * abx;
    const closestZ = wall.az + t * abz;

    const signedInward = apx * wall.nx + apz * wall.nz;
    const rx = body.x - closestX;
    const rz = body.z - closestZ;
    const distSq = rx * rx + rz * rz;

    let nx = wall.nx;
    let nz = wall.nz;
    let penetration = 0;

    if (signedInward < 0) {
      penetration = body.radius - signedInward;
    } else if (distSq < body.radius * body.radius) {
      const dist = Math.sqrt(distSq);
      if (dist > CFG.physics.epsilon) {
        nx = rx / dist;
        nz = rz / dist;
      }
      penetration = body.radius - dist;
    } else {
      return;
    }

    body.x += nx * penetration;
    body.z += nz * penetration;

    const vn = body.vx * nx + body.vz * nz;
    if (vn < 0) {
      const impactSpeed = -vn;
      const bounceFactor = 1 + body.restitution;
      body.vx -= bounceFactor * vn * nx;
      body.vz -= bounceFactor * vn * nz;

      this.wallEventScratch.body = body;
      this.wallEventScratch.speed = impactSpeed;
      this.wallEventScratch.contactX = closestX;
      this.wallEventScratch.contactZ = closestZ;
      this.wallEventScratch.normalX = nx;
      this.wallEventScratch.normalZ = nz;
      this.onWallHit.emit(this.wallEventScratch);
    }
  }

  private makeRawBody(opts: BodyCreateOptions): PhysicsBody {
    const x = opts.x ?? 0;
    const z = opts.z ?? 0;
    const invMass = opts.mass > 0 ? 1 / opts.mass : 0;
    return {
      id: this.nextId++,
      kind: opts.kind,
      active: opts.active ?? true,
      x,
      z,
      prevX: x,
      prevZ: z,
      vx: 0,
      vz: 0,
      radius: opts.radius,
      mass: opts.mass,
      invMass,
      restitution: opts.restitution,
      linearDamp: opts.linearDamp ?? 0,
      quadraticDrag: opts.quadraticDrag ?? 0,
      maxSpeed: opts.maxSpeed ?? 0,
      collideBodies: opts.collideBodies ?? true,
      collideWalls: opts.collideWalls ?? true,
    };
  }
}
