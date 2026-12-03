import * as THREE from 'three';
import {
  BreakableWindow,
  IndoorZone,
  RampCollider,
  RaycastHit,
  SolidBox,
  SurfaceType,
} from '../types';

const CELL_SIZE = 24;

export interface MoveResult {
  grounded: boolean;
  hitWall: boolean;
  surface: SurfaceType;
  hitCeiling: boolean;
}

export class CollisionWorld {
  private boxes: SolidBox[] = [];
  private boxById = new Map<number, SolidBox>();
  private ramps: RampCollider[] = [];
  private indoorZones: IndoorZone[] = [];
  private windows = new Map<number, BreakableWindow>();

  // Spatial hash map: "cx,cz" -> SolidBox[]
  private grid = new Map<string, SolidBox[]>();
  private rampGrid = new Map<string, RampCollider[]>();

  private nextBoxId = 1;
  private nextRampId = 1;
  private nextWindowId = 1;

  // World playable bounds
  public minX = -270;
  public maxX = 270;
  public minZ = -270;
  public maxZ = 270;

  // Deduplication stamp for fast queries
  private queryStamp = 0;
  private visitedBoxStamp = new Int32Array(20000);

  private ensureVisitedCapacity(id: number): void {
    if (id >= this.visitedBoxStamp.length) {
      const next = new Int32Array(Math.max(id + 4096, this.visitedBoxStamp.length * 2));
      next.set(this.visitedBoxStamp);
      this.visitedBoxStamp = next;
    }
  }

  private cellCoord(v: number): number {
    return Math.floor(v / CELL_SIZE);
  }

  private cellKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public addBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    surface: SurfaceType = 'concrete',
    options?: { blocksBullets?: boolean; blocksMovement?: boolean; breakableWindowId?: number }
  ): number {
    const id = this.nextBoxId++;
    const box: SolidBox = {
      id,
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
      surface,
      blocksBullets: options?.blocksBullets ?? true,
      blocksMovement: options?.blocksMovement ?? true,
      breakableWindowId: options?.breakableWindowId,
    };
    this.boxes.push(box);
    this.boxById.set(id, box);
    this.ensureVisitedCapacity(id);

    const cx0 = this.cellCoord(minX);
    const cx1 = this.cellCoord(maxX);
    const cz0 = this.cellCoord(minZ);
    const cz1 = this.cellCoord(maxZ);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = this.cellKey(cx, cz);
        let arr = this.grid.get(key);
        if (!arr) {
          arr = [];
          this.grid.set(key, arr);
        }
        arr.push(box);
      }
    }
    return id;
  }

  public addRamp(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    yStart: number,
    yEnd: number,
    axis: RampCollider['axis'],
    surface: SurfaceType = 'metal'
  ): number {
    const id = this.nextRampId++;
    const ramp: RampCollider = {
      id,
      minX,
      maxX,
      minZ,
      maxZ,
      yStart,
      yEnd,
      axis,
      surface,
    };
    this.ramps.push(ramp);

    const cx0 = this.cellCoord(minX - 1);
    const cx1 = this.cellCoord(maxX + 1);
    const cz0 = this.cellCoord(minZ - 1);
    const cz1 = this.cellCoord(maxZ + 1);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = this.cellKey(cx, cz);
        let arr = this.rampGrid.get(key);
        if (!arr) {
          arr = [];
          this.rampGrid.set(key, arr);
        }
        arr.push(ramp);
      }
    }
    return id;
  }

  public addBreakableWindow(
    mesh: THREE.Mesh,
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    chunkId: string
  ): number {
    const winId = this.nextWindowId++;
    const boxId = this.addBox(minX, minY, minZ, maxX, maxY, maxZ, 'glass', {
      blocksBullets: true,
      blocksMovement: true,
      breakableWindowId: winId,
    });
    const center = new THREE.Vector3(
      (minX + maxX) * 0.5,
      (minY + maxY) * 0.5,
      (minZ + maxZ) * 0.5
    );
    const size = new THREE.Vector3(maxX - minX, maxY - minY, maxZ - minZ);
    this.windows.set(winId, {
      id: winId,
      boxId,
      mesh,
      center,
      size,
      broken: false,
      chunkId,
    });
    return winId;
  }

  public breakWindow(winId: number): BreakableWindow | null {
    const win = this.windows.get(winId);
    if (!win || win.broken) return null;
    win.broken = true;
    win.mesh.visible = false;
    const box = this.boxById.get(win.boxId);
    if (box) {
      box.blocksBullets = false;
      box.blocksMovement = false;
    }
    return win;
  }

  public addIndoorZone(zone: IndoorZone): void {
    this.indoorZones.push(zone);
  }

  public getIndoorZoneAt(x: number, y: number, z: number): IndoorZone | null {
    for (let i = 0; i < this.indoorZones.length; i++) {
      const zne = this.indoorZones[i];
      if (
        x >= zne.minX &&
        x <= zne.maxX &&
        y >= zne.minY &&
        y <= zne.maxY &&
        z >= zne.minZ &&
        z <= zne.maxZ
      ) {
        return zne;
      }
    }
    return null;
  }

  public isIndoors(x: number, y: number, z: number): boolean {
    return this.getIndoorZoneAt(x, y, z) !== null;
  }

  private getBoxesInBounds(minX: number, maxX: number, minZ: number, maxZ: number, out: SolidBox[]): void {
    out.length = 0;
    const stamp = ++this.queryStamp;
    const cx0 = this.cellCoord(minX);
    const cx1 = this.cellCoord(maxX);
    const cz0 = this.cellCoord(minZ);
    const cz1 = this.cellCoord(maxZ);

    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const arr = this.grid.get(this.cellKey(cx, cz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (this.visitedBoxStamp[b.id] !== stamp) {
            this.visitedBoxStamp[b.id] = stamp;
            out.push(b);
          }
        }
      }
    }
  }

  private getRampsNear(x: number, z: number, out: RampCollider[]): void {
    out.length = 0;
    const cx = this.cellCoord(x);
    const cz = this.cellCoord(z);
    const arr = this.rampGrid.get(this.cellKey(cx, cz));
    if (!arr) return;
    for (let i = 0; i < arr.length; i++) {
      out.push(arr[i]);
    }
  }

  public getRampHeightAt(ramp: RampCollider, x: number, z: number): number {
    let t = 0;
    if (ramp.axis === 'z+') {
      t = (z - ramp.minZ) / Math.max(0.001, ramp.maxZ - ramp.minZ);
    } else if (ramp.axis === 'z-') {
      t = (ramp.maxZ - z) / Math.max(0.001, ramp.maxZ - ramp.minZ);
    } else if (ramp.axis === 'x+') {
      t = (x - ramp.minX) / Math.max(0.001, ramp.maxX - ramp.minX);
    } else {
      t = (ramp.maxX - x) / Math.max(0.001, ramp.maxX - ramp.minX);
    }
    t = Math.max(0, Math.min(1, t));
    return ramp.yStart + t * (ramp.yEnd - ramp.yStart);
  }

  private tempBoxes: SolidBox[] = [];
  private tempRamps: RampCollider[] = [];

  /**
   * Resolves character movement (feet position, velocity, radius, height) against
   * AABB walls/floors/ceilings and sloped ramps/stairwells with smooth step-up.
   */
  public resolveMovement(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    dt: number,
    radius: number,
    height: number,
    wasGrounded: boolean
  ): MoveResult {
    const stepHeight = 0.55;
    let grounded = false;
    let hitWall = false;
    let hitCeiling = false;
    let surface: SurfaceType = 'asphalt';

    // Horizontal move X
    const prevX = pos.x;
    pos.x += vel.x * dt;
    pos.x = Math.max(this.minX + radius, Math.min(this.maxX - radius, pos.x));

    this.getBoxesInBounds(pos.x - radius - 0.5, pos.x + radius + 0.5, pos.z - radius - 0.5, pos.z + radius + 0.5, this.tempBoxes);

    for (let i = 0; i < this.tempBoxes.length; i++) {
      const b = this.tempBoxes[i];
      if (!b.blocksMovement) continue;
      if (pos.y + height <= b.minY + 0.04 || pos.y >= b.maxY - 0.04) continue;
      if (pos.z + radius <= b.minZ || pos.z - radius >= b.maxZ) continue;
      if (pos.x + radius > b.minX && pos.x - radius < b.maxX) {
        // Check if step-up is possible
        const liftNeeded = b.maxY - pos.y;
        if (liftNeeded > 0 && liftNeeded <= stepHeight && vel.y <= 1.0) {
          pos.y = b.maxY;
          grounded = true;
          surface = b.surface;
          continue;
        }
        if (pos.x > prevX) {
          pos.x = b.minX - radius;
        } else if (pos.x < prevX) {
          pos.x = b.maxX + radius;
        } else {
          // Depenetrate nearest side
          const dLeft = Math.abs(pos.x + radius - b.minX);
          const dRight = Math.abs(b.maxX - (pos.x - radius));
          pos.x = dLeft < dRight ? b.minX - radius : b.maxX + radius;
        }
        vel.x = 0;
        hitWall = true;
      }
    }

    // Horizontal move Z
    const prevZ = pos.z;
    pos.z += vel.z * dt;
    pos.z = Math.max(this.minZ + radius, Math.min(this.maxZ - radius, pos.z));

    this.getBoxesInBounds(pos.x - radius - 0.5, pos.x + radius + 0.5, pos.z - radius - 0.5, pos.z + radius + 0.5, this.tempBoxes);

    for (let i = 0; i < this.tempBoxes.length; i++) {
      const b = this.tempBoxes[i];
      if (!b.blocksMovement) continue;
      if (pos.y + height <= b.minY + 0.04 || pos.y >= b.maxY - 0.04) continue;
      if (pos.x + radius <= b.minX || pos.x - radius >= b.maxX) continue;
      if (pos.z + radius > b.minZ && pos.z - radius < b.maxZ) {
        const liftNeeded = b.maxY - pos.y;
        if (liftNeeded > 0 && liftNeeded <= stepHeight && vel.y <= 1.0) {
          pos.y = b.maxY;
          grounded = true;
          surface = b.surface;
          continue;
        }
        if (pos.z > prevZ) {
          pos.z = b.minZ - radius;
        } else if (pos.z < prevZ) {
          pos.z = b.maxZ + radius;
        } else {
          const dBack = Math.abs(pos.z + radius - b.minZ);
          const dFront = Math.abs(b.maxZ - (pos.z - radius));
          pos.z = dBack < dFront ? b.minZ - radius : b.maxZ + radius;
        }
        vel.z = 0;
        hitWall = true;
      }
    }

    // Vertical move Y
    const prevY = pos.y;
    pos.y += vel.y * dt;

    // Ground plane safety
    if (pos.y <= 0) {
      pos.y = 0;
      if (vel.y < 0) vel.y = 0;
      grounded = true;
      surface = 'asphalt';
    }

    // Check AABB floors & ceilings
    for (let i = 0; i < this.tempBoxes.length; i++) {
      const b = this.tempBoxes[i];
      if (!b.blocksMovement) continue;
      if (pos.x + radius <= b.minX + 0.01 || pos.x - radius >= b.maxX - 0.01) continue;
      if (pos.z + radius <= b.minZ + 0.01 || pos.z - radius >= b.maxZ - 0.01) continue;

      // Landing on top of box
      if (vel.y <= 0 && prevY >= b.maxY - 0.35 && pos.y <= b.maxY) {
        pos.y = b.maxY;
        vel.y = 0;
        grounded = true;
        surface = b.surface;
      } else if (vel.y > 0 && prevY + height <= b.minY + 0.2 && pos.y + height > b.minY) {
        // Hitting ceiling
        pos.y = b.minY - height;
        vel.y = 0;
        hitCeiling = true;
      }
    }

    // Check sloped ramps (stairwells, overpass approaches)
    this.getRampsNear(pos.x, pos.z, this.tempRamps);
    let bestRampY = -Infinity;
    let bestRampSurface: SurfaceType = surface;
    const rampPad = radius * 0.45;
    for (let i = 0; i < this.tempRamps.length; i++) {
      const r = this.tempRamps[i];
      if (
        pos.x >= r.minX - rampPad &&
        pos.x <= r.maxX + rampPad &&
        pos.z >= r.minZ - rampPad &&
        pos.z <= r.maxZ + rampPad
      ) {
        const ry = this.getRampHeightAt(r, pos.x, pos.z);
        const snapDown = wasGrounded && vel.y <= 0.1 ? 0.75 : 0.15;
        if (ry <= pos.y + stepHeight + 0.25 && ry >= pos.y - snapDown) {
          if (ry > bestRampY) {
            bestRampY = ry;
            bestRampSurface = r.surface;
          }
        }
      }
    }
    if (bestRampY > -Infinity && vel.y <= 1.2) {
      if (bestRampY >= pos.y - 0.75) {
        pos.y = Math.max(pos.y, bestRampY);
        if (wasGrounded && bestRampY < pos.y + 0.75) {
          pos.y = bestRampY;
        }
        vel.y = 0;
        grounded = true;
        surface = bestRampSurface;
      }
    }

    return { grounded, hitWall, surface, hitCeiling };
  }

  /**
   * Fast 2D DDA grid raycast against all solid world boxes & ground plane.
   */
  public raycast(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number,
    ignoreBreakableGlass = false
  ): RaycastHit | null {
    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const dx = direction.x;
    const dy = direction.y;
    const dz = direction.z;

    let closestT = maxDistance;
    let hitSurface: SurfaceType = 'concrete';
    let hitNormalX = 0;
    let hitNormalY = 1;
    let hitNormalZ = 0;
    let hitBoxId: number | undefined;
    let hitWindowId: number | undefined;
    let hasHit = false;

    // Ground plane y = 0 intersection
    if (dy < -1e-6 && oy > 0) {
      const tGround = -oy / dy;
      if (tGround > 0 && tGround < closestT) {
        closestT = tGround;
        hitSurface = 'asphalt';
        hitNormalX = 0;
        hitNormalY = 1;
        hitNormalZ = 0;
        hasHit = true;
      }
    }

    // Traverse spatial grid cells along ray using 2D DDA
    const stamp = ++this.queryStamp;
    let cx = this.cellCoord(ox);
    let cz = this.cellCoord(oz);

    const stepX = dx >= 0 ? 1 : -1;
    const stepZ = dz >= 0 ? 1 : -1;

    const invDx = Math.abs(dx) > 1e-8 ? 1 / dx : 1e30;
    const invDy = Math.abs(dy) > 1e-8 ? 1 / dy : 1e30;
    const invDz = Math.abs(dz) > 1e-8 ? 1 / dz : 1e30;

    const nextGridX = (cx + (stepX > 0 ? 1 : 0)) * CELL_SIZE;
    const nextGridZ = (cz + (stepZ > 0 ? 1 : 0)) * CELL_SIZE;

    let tMaxX = Math.abs(dx) > 1e-8 ? (nextGridX - ox) * invDx : 1e30;
    let tMaxZ = Math.abs(dz) > 1e-8 ? (nextGridZ - oz) * invDz : 1e30;
    const tDeltaX = Math.abs(dx) > 1e-8 ? Math.abs(CELL_SIZE * invDx) : 1e30;
    const tDeltaZ = Math.abs(dz) > 1e-8 ? Math.abs(CELL_SIZE * invDz) : 1e30;

    let currentT = 0;
    const maxSteps = 48;

    for (let step = 0; step < maxSteps && currentT <= closestT; step++) {
      const arr = this.grid.get(this.cellKey(cx, cz));
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (this.visitedBoxStamp[b.id] === stamp) continue;
          this.visitedBoxStamp[b.id] = stamp;

          if (!b.blocksBullets) continue;
          if (ignoreBreakableGlass && b.breakableWindowId !== undefined) continue;

          // Slab AABB intersection
          const tx1 = (b.minX - ox) * invDx;
          const tx2 = (b.maxX - ox) * invDx;
          let tmin = Math.min(tx1, tx2);
          let tmax = Math.max(tx1, tx2);
          let nx = tx1 < tx2 ? -1 : 1;
          let ny = 0;
          let nz = 0;

          const ty1 = (b.minY - oy) * invDy;
          const ty2 = (b.maxY - oy) * invDy;
          const tyMin = Math.min(ty1, ty2);
          const tyMax = Math.max(ty1, ty2);
          if (tyMin > tmin) {
            tmin = tyMin;
            nx = 0;
            ny = ty1 < ty2 ? -1 : 1;
            nz = 0;
          }
          tmax = Math.min(tmax, tyMax);

          const tz1 = (b.minZ - oz) * invDz;
          const tz2 = (b.maxZ - oz) * invDz;
          const tzMin = Math.min(tz1, tz2);
          const tzMax = Math.max(tz1, tz2);
          if (tzMin > tmin) {
            tmin = tzMin;
            nx = 0;
            ny = 0;
            nz = tz1 < tz2 ? -1 : 1;
          }
          tmax = Math.min(tmax, tzMax);

          if (tmax >= Math.max(0, tmin) && tmin > 0.001 && tmin < closestT) {
            closestT = tmin;
            hitSurface = b.surface;
            hitNormalX = nx;
            hitNormalY = ny;
            hitNormalZ = nz;
            hitBoxId = b.id;
            hitWindowId = b.breakableWindowId;
            hasHit = true;
          }
        }
      }

      if (tMaxX < tMaxZ) {
        currentT = tMaxX;
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        currentT = tMaxZ;
        tMaxZ += tDeltaZ;
        cz += stepZ;
      }
    }

    if (!hasHit) return null;

    return {
      distance: closestT,
      point: new THREE.Vector3(ox + dx * closestT, oy + dy * closestT, oz + dz * closestT),
      normal: new THREE.Vector3(hitNormalX, hitNormalY, hitNormalZ),
      surface: hitSurface,
      boxId: hitBoxId,
      breakableWindowId: hitWindowId,
    };
  }

  public hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const diff = new THREE.Vector3().subVectors(to, from);
    const dist = diff.length();
    if (dist < 0.05) return true;
    diff.divideScalar(dist);
    const hit = this.raycast(from, diff, dist - 0.15, true);
    return hit === null;
  }

  public getFloorHeightBelow(x: number, y: number, z: number): number {
    this.getBoxesInBounds(x - 0.4, x + 0.4, z - 0.4, z + 0.4, this.tempBoxes);
    let bestY = 0;
    for (let i = 0; i < this.tempBoxes.length; i++) {
      const b = this.tempBoxes[i];
      if (!b.blocksMovement) continue;
      if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        if (b.maxY <= y + 0.6 && b.maxY > bestY) {
          bestY = b.maxY;
        }
      }
    }
    this.getRampsNear(x, z, this.tempRamps);
    for (let i = 0; i < this.tempRamps.length; i++) {
      const r = this.tempRamps[i];
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
        const ry = this.getRampHeightAt(r, x, z);
        if (ry <= y + 0.6 && ry > bestY) {
          bestY = ry;
        }
      }
    }
    return bestY;
  }
}
