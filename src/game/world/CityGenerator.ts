import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CityMaterialSet } from '../graphics/ProceduralTextures';
import {
  MinimapBuildingFootprint,
  NavNode,
  PowerId,
  PowerSpawnPoint,
  SurfaceType,
} from '../types';
import { ChunkCuller } from './ChunkCuller';
import { CollisionWorld } from './CollisionWorld';

type MaterialKey = keyof CityMaterialSet;

class ChunkBuilder {
  private buckets = new Map<MaterialKey, THREE.BufferGeometry[]>();
  private bounds = new THREE.Box3();
  private hasGeometry = false;

  public addGeometry(matKey: MaterialKey, geo: THREE.BufferGeometry): void {
    let list = this.buckets.get(matKey);
    if (!list) {
      list = [];
      this.buckets.set(matKey, list);
    }
    geo.computeBoundingBox();
    if (geo.boundingBox) {
      this.bounds.union(geo.boundingBox);
      this.hasGeometry = true;
    }
    list.push(geo);
  }

  public addBox(
    matKey: MaterialKey,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    uvScale = 4
  ): void {
    const geo = createWorldUVBox(w, h, d, uvScale);
    geo.translate(cx, cy, cz);
    this.addGeometry(matKey, geo);
  }

  public addSlopedRamp(
    matKey: MaterialKey,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    yStart: number,
    yEnd: number,
    axis: 'x+' | 'x-' | 'z+' | 'z-',
    thickness = 0.28
  ): void {
    const w = maxX - minX;
    const d = maxZ - minZ;
    const dy = yEnd - yStart;
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const cy = (yStart + yEnd) * 0.5 - thickness * 0.5;

    let geo: THREE.BufferGeometry;
    if (axis === 'z+' || axis === 'z-') {
      const length = Math.hypot(d, dy);
      const angle = Math.atan2(dy, d);
      geo = createWorldUVBox(w, thickness, length, 2.2);
      geo.rotateX(axis === 'z+' ? -angle : angle);
      geo.translate(cx, cy, cz);
    } else {
      const length = Math.hypot(w, dy);
      const angle = Math.atan2(dy, w);
      geo = createWorldUVBox(length, thickness, d, 2.2);
      geo.rotateZ(axis === 'x+' ? angle : -angle);
      geo.translate(cx, cy, cz);
    }
    this.addGeometry(matKey, geo);
  }

  public finalize(
    id: string,
    materials: CityMaterialSet,
    parent: THREE.Group,
    culler: ChunkCuller,
    isInteriorDetail = false,
    castShadow = true,
    receiveShadow = true,
    alwaysVisible = false
  ): THREE.Group | null {
    if (!this.hasGeometry) return null;
    const group = new THREE.Group();
    group.name = id;

    for (const [matKey, geos] of this.buckets.entries()) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (let i = 0; i < geos.length; i++) {
        geos[i].dispose();
      }
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, materials[matKey]);
      mesh.castShadow = castShadow && matKey !== 'asphalt' && matKey !== 'asphaltCrosswalk' && matKey !== 'sidewalk';
      mesh.receiveShadow = receiveShadow;
      mesh.frustumCulled = false; // Handled at chunk level by ChunkCuller
      group.add(mesh);
    }

    parent.add(group);
    culler.registerChunk(id, group, this.bounds.clone(), isInteriorDetail, alwaysVisible);
    return group;
  }
}

function createWorldUVBox(w: number, h: number, d: number, tileMeters = 4): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;

  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    let sx = w / tileMeters;
    let sy = h / tileMeters;
    if (nx > 0.5) {
      sx = d / tileMeters;
      sy = h / tileMeters;
    } else if (ny > 0.5) {
      sx = w / tileMeters;
      sy = d / tileMeters;
    }
    uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
  }
  uv.needsUpdate = true;
  return geo;
}

export interface GeneratedCity {
  root: THREE.Group;
  spawnPoints: THREE.Vector3[];
  powerSpawns: PowerSpawnPoint[];
  navNodes: NavNode[];
  minimapBuildings: MinimapBuildingFootprint[];
  worldRadius: number;
}

// Seeded deterministic PRNG so multiplayer clients generate identical cities
class SeededRng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  public next(): number {
    this.s = (this.s * 1664525 + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  public range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  public pick<T>(arr: T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
}

interface EnterableBuildingSpec {
  id: string;
  name: string;
  bx: number;
  bz: number;
  offsetX: number;
  offsetZ: number;
  width: number;
  depth: number;
  floors: number;
  exteriorMat: MaterialKey;
  accentMat: MaterialKey;
  roofPower?: PowerId;
  interiorPower?: PowerId;
}

const BLOCK_PITCH = 104;
const BLOCK_SIZE = 86;
const ROAD_WIDTH = BLOCK_PITCH - BLOCK_SIZE; // 18m avenues
const FLOOR_H = 4.2;

export function generateTacticalCity(
  materials: CityMaterialSet,
  collision: CollisionWorld,
  culler: ChunkCuller
): GeneratedCity {
  const root = new THREE.Group();
  root.name = 'TacticalCityWorld';

  const rng = new SeededRng(20260401);
  const spawnPoints: THREE.Vector3[] = [];
  const powerSpawns: PowerSpawnPoint[] = [];
  const navNodes: NavNode[] = [];
  const minimapBuildings: MinimapBuildingFootprint[] = [];

  // Instanced prop transforms
  const lampMatrices: THREE.Matrix4[] = [];
  const lampHeadMatrices: THREE.Matrix4[] = [];
  const treeTrunkMatrices: THREE.Matrix4[] = [];
  const treeCanopyMatrices: THREE.Matrix4[] = [];
  const hvacMatrices: THREE.Matrix4[] = [];

  // Track nav nodes for street intersections
  const intersectionNodes = new Map<string, number>();

  const addNavNode = (
    x: number,
    y: number,
    z: number,
    tag: NavNode['tag'],
    buildingId?: string
  ): number => {
    const id = navNodes.length;
    navNodes.push({ id, x, y, z, neighbors: [], tag, buildingId });
    return id;
  };

  const connectNav = (a: number, b: number): void => {
    if (a === b || a < 0 || b < 0) return;
    if (!navNodes[a].neighbors.includes(b)) navNodes[a].neighbors.push(b);
    if (!navNodes[b].neighbors.includes(a)) navNodes[b].neighbors.push(a);
  };

  // World bounds (-266 to +266 = 532m x 532m tactical district)
  const worldHalf = 264;
  collision.minX = -worldHalf;
  collision.maxX = worldHalf;
  collision.minZ = -worldHalf;
  collision.maxZ = worldHalf;

  // Base asphalt ground plane (single draw call, always visible)
  const groundMat = materials.asphalt.clone();
  if (groundMat.map) {
    groundMat.map = groundMat.map.clone();
    groundMat.map.repeat.set(36, 36);
    groundMat.map.needsUpdate = true;
  }
  const baseGround = new THREE.Mesh(new THREE.PlaneGeometry(760, 760), groundMat);
  baseGround.rotation.x = -Math.PI / 2;
  baseGround.position.y = -0.02;
  baseGround.receiveShadow = true;
  root.add(baseGround);

  // Define 9 multi-story fully enterable tactical buildings
  const enterableSpecs: EnterableBuildingSpec[] = [
    {
      id: 'vanguard_hq',
      name: 'VANGUARD HQ',
      bx: 0,
      bz: -1,
      offsetX: 0,
      offsetZ: 8,
      width: 34,
      depth: 28,
      floors: 4,
      exteriorMat: 'concreteLight',
      accentMat: 'emissiveCyan',
      roofPower: 'flight',
      interiorPower: 'recon',
    },
    {
      id: 'metro_bank',
      name: 'METRO BANK',
      bx: 0,
      bz: 1,
      offsetX: 0,
      offsetZ: -8,
      width: 34,
      depth: 26,
      floors: 3,
      exteriorMat: 'concreteLight',
      accentMat: 'emissiveAmber',
      roofPower: 'shield',
      interiorPower: 'holoclone',
    },
    {
      id: 'apex_tower',
      name: 'APEX TECH',
      bx: -1,
      bz: 0,
      offsetX: 8,
      offsetZ: 0,
      width: 32,
      depth: 28,
      floors: 4,
      exteriorMat: 'concreteDark',
      accentMat: 'emissiveCyan',
      roofPower: 'recon',
      interiorPower: 'stealth',
    },
    {
      id: 'civic_annex',
      name: 'CIVIC ANNEX',
      bx: 1,
      bz: 0,
      offsetX: -8,
      offsetZ: 0,
      width: 32,
      depth: 28,
      floors: 3,
      exteriorMat: 'brickUrban',
      accentMat: 'emissiveWarm',
      roofPower: 'flight',
      interiorPower: 'speed',
    },
    {
      id: 'nw_condos',
      name: 'NW RESIDENCE',
      bx: -1,
      bz: -1,
      offsetX: 10,
      offsetZ: 10,
      width: 30,
      depth: 26,
      floors: 3,
      exteriorMat: 'brickUrban',
      accentMat: 'emissiveWarm',
      roofPower: 'stealth',
      interiorPower: 'shield',
    },
    {
      id: 'ne_depot',
      name: 'NE COMMAND',
      bx: 1,
      bz: -1,
      offsetX: -10,
      offsetZ: 10,
      width: 32,
      depth: 26,
      floors: 2,
      exteriorMat: 'concreteDark',
      accentMat: 'emissiveAmber',
      roofPower: 'speed',
      interiorPower: 'holoclone',
    },
    {
      id: 'sw_clinic',
      name: 'SW CLINIC',
      bx: -1,
      bz: 1,
      offsetX: 10,
      offsetZ: -10,
      width: 30,
      depth: 26,
      floors: 3,
      exteriorMat: 'concreteLight',
      accentMat: 'emissiveCyan',
      roofPower: 'holoclone',
      interiorPower: 'flight',
    },
    {
      id: 'se_hub',
      name: 'SE LOGISTICS',
      bx: 1,
      bz: 1,
      offsetX: -10,
      offsetZ: -10,
      width: 32,
      depth: 26,
      floors: 2,
      exteriorMat: 'brickUrban',
      accentMat: 'emissiveAmber',
      roofPower: 'shield',
      interiorPower: 'recon',
    },
    {
      id: 'south_terminal',
      name: 'SOUTH TERMINAL',
      bx: 0,
      bz: 2,
      offsetX: 0,
      offsetZ: -14,
      width: 34,
      depth: 24,
      floors: 2,
      exteriorMat: 'concreteDark',
      accentMat: 'emissiveCyan',
      roofPower: 'speed',
      interiorPower: 'stealth',
    },
  ];

  const enterableByBlock = new Map<string, EnterableBuildingSpec>();
  for (const spec of enterableSpecs) {
    enterableByBlock.set(`${spec.bx},${spec.bz}`, spec);
  }

  // Create road intersection navigation nodes (-2.5 .. +2.5)
  for (let ix = -2; ix <= 3; ix++) {
    for (let iz = -2; iz <= 3; iz++) {
      const wx = (ix - 0.5) * BLOCK_PITCH;
      const wz = (iz - 0.5) * BLOCK_PITCH;
      if (Math.abs(wx) > worldHalf - 6 || Math.abs(wz) > worldHalf - 6) continue;
      const id = addNavNode(wx, 0.2, wz, 'street');
      intersectionNodes.set(`${ix},${iz}`, id);
    }
  }
  for (const [key, nodeId] of intersectionNodes.entries()) {
    const [ix, iz] = key.split(',').map(Number);
    const east = intersectionNodes.get(`${ix + 1},${iz}`);
    const south = intersectionNodes.get(`${ix},${iz + 1}`);
    if (east !== undefined) connectNav(nodeId, east);
    if (south !== undefined) connectNav(nodeId, south);
  }

  // Build street markings & crosswalks in merged street chunks
  const streetChunk = new ChunkBuilder();
  for (let i = -2; i <= 3; i++) {
    const roadCoord = (i - 0.5) * BLOCK_PITCH;
    if (Math.abs(roadCoord) > worldHalf) continue;

    // Crosswalks at each intersection
    for (let j = -2; j <= 3; j++) {
      const crossCoord = (j - 0.5) * BLOCK_PITCH;
      if (Math.abs(crossCoord) > worldHalf) continue;

      const cwOff = ROAD_WIDTH * 0.5 + 1.8;
      // N/S crosswalks
      streetChunk.addBox('asphaltCrosswalk', roadCoord, 0.015, crossCoord - cwOff, ROAD_WIDTH - 2.5, 0.03, 3.8, 4.5);
      streetChunk.addBox('asphaltCrosswalk', roadCoord, 0.015, crossCoord + cwOff, ROAD_WIDTH - 2.5, 0.03, 3.8, 4.5);
      // E/W crosswalks (rotated geometry)
      const cwW = createWorldUVBox(ROAD_WIDTH - 2.5, 0.03, 3.8, 4.5);
      cwW.rotateY(Math.PI / 2);
      cwW.translate(roadCoord - cwOff, 0.015, crossCoord);
      streetChunk.addGeometry('asphaltCrosswalk', cwW);

      const cwE = createWorldUVBox(ROAD_WIDTH - 2.5, 0.03, 3.8, 4.5);
      cwE.rotateY(Math.PI / 2);
      cwE.translate(roadCoord + cwOff, 0.015, crossCoord);
      streetChunk.addGeometry('asphaltCrosswalk', cwE);
    }
  }
  streetChunk.finalize('chunk_crosswalks', materials, root, culler, false, false, true);

  // Helper to add a box visually AND physically
  const addSolidBox = (
    chunk: ChunkBuilder,
    mat: MaterialKey,
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    surface: SurfaceType,
    uvScale = 4
  ) => {
    chunk.addBox(mat, cx, cy, cz, w, h, d, uvScale);
    collision.addBox(
      cx - w * 0.5,
      cy - h * 0.5,
      cz - d * 0.5,
      cx + w * 0.5,
      cy + h * 0.5,
      cz + d * 0.5,
      surface
    );
  };

  // Helper to add a tactical parked vehicle (cover + urban atmosphere)
  const addVehicle = (
    chunk: ChunkBuilder,
    x: number,
    y: number,
    z: number,
    rotY: number,
    bodyMat: MaterialKey
  ) => {
    const isEW = Math.abs(Math.sin(rotY)) > 0.7;
    const len = 4.6;
    const wid = 2.05;
    const w = isEW ? len : wid;
    const d = isEW ? wid : len;

    // Lower chassis
    chunk.addBox(bodyMat, x, y + 0.55, z, w, 0.78, d, 2.5);
    // Cabin upper
    chunk.addBox(bodyMat, x, y + 1.18, z, isEW ? len * 0.54 : wid * 0.88, 0.58, isEW ? wid * 0.88 : len * 0.54, 2.5);
    // Tinted windshield/windows band
    chunk.addBox('glassReflective', x, y + 1.18, z, isEW ? len * 0.56 : wid * 0.9, 0.42, isEW ? wid * 0.9 : len * 0.56, 2);
    // Wheels/undercarriage dark block
    chunk.addBox('steelDark', x, y + 0.25, z, w * 0.94, 0.42, d * 0.94, 2);
    // Warm tactical headlights & glowing crimson taillights (Modern Warfare street atmosphere!)
    if (isEW) {
      chunk.addBox('emissiveWarm', x + w * 0.5 + 0.03, y + 0.62, z - d * 0.3, 0.08, 0.16, 0.34, 1);
      chunk.addBox('emissiveWarm', x + w * 0.5 + 0.03, y + 0.62, z + d * 0.3, 0.08, 0.16, 0.34, 1);
      chunk.addBox('emissiveRed', x - w * 0.5 - 0.03, y + 0.66, z - d * 0.3, 0.08, 0.15, 0.36, 1);
      chunk.addBox('emissiveRed', x - w * 0.5 - 0.03, y + 0.66, z + d * 0.3, 0.08, 0.15, 0.36, 1);
    } else {
      chunk.addBox('emissiveWarm', x - w * 0.3, y + 0.62, z + d * 0.5 + 0.03, 0.34, 0.16, 0.08, 1);
      chunk.addBox('emissiveWarm', x + w * 0.3, y + 0.62, z + d * 0.5 + 0.03, 0.34, 0.16, 0.08, 1);
      chunk.addBox('emissiveRed', x - w * 0.3, y + 0.66, z - d * 0.5 - 0.03, 0.36, 0.15, 0.08, 1);
      chunk.addBox('emissiveRed', x + w * 0.3, y + 0.66, z - d * 0.5 - 0.03, 0.36, 0.15, 0.08, 1);
    }

    // Single crisp collision AABB for cover
    collision.addBox(
      x - w * 0.5,
      y,
      z - d * 0.5,
      x + w * 0.5,
      y + 1.48,
      z + d * 0.5,
      'metal'
    );
  };

  // Helper to add street lamp to instanced list
  const pushStreetLamp = (x: number, y: number, z: number) => {
    const m = new THREE.Matrix4().makeTranslation(x, y + 3.4, z);
    lampMatrices.push(m);
    const mh = new THREE.Matrix4().makeTranslation(x, y + 6.9, z);
    lampHeadMatrices.push(mh);
    collision.addBox(x - 0.18, y, z - 0.18, x + 0.18, y + 6.8, z + 0.18, 'metal');
  };

  // Helper to add plaza/sidewalk tree
  const pushTree = (x: number, y: number, z: number, scale = 1) => {
    const mt = new THREE.Matrix4();
    mt.compose(
      new THREE.Vector3(x, y + 1.6 * scale, z),
      new THREE.Quaternion(),
      new THREE.Vector3(scale, scale, scale)
    );
    treeTrunkMatrices.push(mt);
    const mc = new THREE.Matrix4();
    mc.compose(
      new THREE.Vector3(x, y + 4.3 * scale, z),
      new THREE.Quaternion(),
      new THREE.Vector3(scale, scale, scale)
    );
    treeCanopyMatrices.push(mc);
    collision.addBox(x - 0.3 * scale, y, z - 0.3 * scale, x + 0.3 * scale, y + 3.2 * scale, z + 0.3 * scale, 'wood');
  };

  // Helper: Build a fully enterable multi-story tactical building with switchback stairwell,
  // interior hallways/rooms, breakable overlook windows, and accessible rooftop!
  const buildEnterableBuilding = (
    spec: EnterableBuildingSpec,
    chunk: ChunkBuilder,
    interiorChunk: ChunkBuilder,
    blockCenterX: number,
    blockCenterZ: number
  ) => {
    const cx = blockCenterX + spec.offsetX;
    const cz = blockCenterZ + spec.offsetZ;
    const W = spec.width;
    const D = spec.depth;
    const halfW = W * 0.5;
    const halfD = D * 0.5;
    const baseY = 0.25; // Sidewalk height
    const wallT = 0.45;
    const slabT = 0.32;
    const stairBayW = 6.2; // East wing stairwell bay: [halfW - stairBayW, halfW - wallT]
    const stairMinX = cx + halfW - stairBayW;
    const stairMidX = cx + halfW - stairBayW * 0.5;
    const stairMaxX = cx + halfW - wallT;
    const stairRunMinZ = cz - 5.4;
    const stairRunMaxZ = cz + 5.4;

    minimapBuildings.push({
      x: cx,
      z: cz,
      w: W,
      d: D,
      enterable: true,
      label: spec.name,
    });

    const buildingWindowGroup = new THREE.Group();
    buildingWindowGroup.name = `windows_${spec.id}`;
    const winBounds = new THREE.Box3(
      new THREE.Vector3(cx - halfW - 1, baseY, cz - halfD - 1),
      new THREE.Vector3(cx + halfW + 1, baseY + spec.floors * FLOOR_H + 1, cz + halfD + 1)
    );
    root.add(buildingWindowGroup);
    culler.registerChunk(`chunk_windows_${spec.id}`, buildingWindowGroup, winBounds, true);

    // Helper for wall segments with doorway or window openings
    const addExteriorWallX = (
      zPos: number,
      floorY: number,
      isGround: boolean,
      faceSouth: boolean
    ) => {
      const xLeft = cx - halfW;
      const xRight = cx + halfW;
      if (isGround) {
        // Wide central entrance doorway (4.0m wide x 3.1m tall) + side windows
        const doorW = 4.0;
        const doorH = 3.1;
        const doorMinX = cx - 4.0 - doorW * 0.5;
        const doorMaxX = cx - 4.0 + doorW * 0.5;

        // Left wall segment
        const leftW = doorMinX - xLeft;
        if (leftW > 0.2) {
          addSolidBox(chunk, spec.exteriorMat, xLeft + leftW * 0.5, floorY + FLOOR_H * 0.5, zPos, leftW, FLOOR_H, wallT, 'concrete');
        }
        // Header above door
        addSolidBox(chunk, spec.exteriorMat, (doorMinX + doorMaxX) * 0.5, floorY + doorH + (FLOOR_H - doorH) * 0.5, zPos, doorW, FLOOR_H - doorH, wallT, 'concrete');
        // Glowing doorway tactical accent strip
        chunk.addBox(spec.accentMat, (doorMinX + doorMaxX) * 0.5, floorY + doorH + 0.14, zPos + (faceSouth ? 0.26 : -0.26), doorW * 0.8, 0.16, 0.1, 1);

        // Right wall segment up to corner
        const rightW = xRight - doorMaxX;
        if (rightW > 0.2) {
          addSolidBox(chunk, spec.exteriorMat, doorMaxX + rightW * 0.5, floorY + FLOOR_H * 0.5, zPos, rightW, FLOOR_H, wallT, 'concrete');
        }
      } else {
        // Upper floor with 2 wide tactical overlook windows (waist-high sill 1.05m, glass height 1.95m)
        const sillH = 1.05;
        const winH = 1.95;
        const topH = FLOOR_H - sillH - winH;
        const win1Center = cx - halfW * 0.48;
        const win2Center = cx + halfW * 0.04;
        const winW = 4.8;

        // Continuous lower sill wall + continuous upper lintel wall
        addSolidBox(chunk, spec.exteriorMat, cx, floorY + sillH * 0.5, zPos, W, sillH, wallT, 'concrete');
        addSolidBox(chunk, spec.exteriorMat, cx, floorY + sillH + winH + topH * 0.5, zPos, W, topH, wallT, 'concrete');

        // Pillars between & outside windows
        const intervals: [number, number][] = [
          [xLeft, win1Center - winW * 0.5],
          [win1Center + winW * 0.5, win2Center - winW * 0.5],
          [win2Center + winW * 0.5, xRight],
        ];
        for (const [a, b] of intervals) {
          if (b - a > 0.2) {
            addSolidBox(chunk, spec.exteriorMat, (a + b) * 0.5, floorY + sillH + winH * 0.5, zPos, b - a, winH, wallT, 'concrete');
          }
        }

        // Add breakable glass to window 1, leave window 2 open sniper vantage on alternating floors
        const glassWins = [win1Center, ...(Math.round(floorY) % 2 === 0 ? [win2Center] : [])];
        for (const wc of glassWins) {
          const pane = new THREE.Mesh(
            new THREE.BoxGeometry(winW - 0.1, winH - 0.08, 0.08),
            materials.breakableGlass
          );
          pane.position.set(wc, floorY + sillH + winH * 0.5, zPos);
          buildingWindowGroup.add(pane);
          collision.addBreakableWindow(
            pane,
            wc - winW * 0.5,
            floorY + sillH,
            zPos - 0.12,
            wc + winW * 0.5,
            floorY + sillH + winH,
            zPos + 0.12,
            `chunk_${spec.bx}_${spec.bz}`
          );
        }
      }
    };

    const addExteriorWallZ = (
      xPos: number,
      floorY: number,
      isGround: boolean,
      isWestWall: boolean
    ) => {
      const zBack = cz - halfD;
      const zFront = cz + halfD;
      if (isGround && isWestWall) {
        // West entrance doorway for multi-angle flanking
        const doorW = 3.8;
        const doorH = 3.1;
        const doorMinZ = cz - doorW * 0.5;
        const doorMaxZ = cz + doorW * 0.5;
        addSolidBox(chunk, spec.exteriorMat, xPos, floorY + FLOOR_H * 0.5, (zBack + doorMinZ) * 0.5, wallT, FLOOR_H, doorMinZ - zBack, 'concrete');
        addSolidBox(chunk, spec.exteriorMat, xPos, floorY + doorH + (FLOOR_H - doorH) * 0.5, cz, wallT, FLOOR_H - doorH, doorW, 'concrete');
        addSolidBox(chunk, spec.exteriorMat, xPos, floorY + FLOOR_H * 0.5, (doorMaxZ + zFront) * 0.5, wallT, FLOOR_H, zFront - doorMaxZ, 'concrete');
      } else if (!isGround && isWestWall) {
        // Upper floor overlook windows along West side
        const sillH = 1.05;
        const winH = 1.95;
        const topH = FLOOR_H - sillH - winH;
        const winW = 5.4;
        addSolidBox(chunk, spec.exteriorMat, xPos, floorY + sillH * 0.5, cz, wallT, sillH, D, 'concrete');
        addSolidBox(chunk, spec.exteriorMat, xPos, floorY + sillH + winH + topH * 0.5, cz, wallT, topH, D, 'concrete');
        const w1 = cz - halfD * 0.46;
        const w2 = cz + halfD * 0.46;
        const segs: [number, number][] = [
          [zBack, w1 - winW * 0.5],
          [w1 + winW * 0.5, w2 - winW * 0.5],
          [w2 + winW * 0.5, zFront],
        ];
        for (const [a, b] of segs) {
          if (b - a > 0.2) {
            addSolidBox(chunk, spec.exteriorMat, xPos, floorY + sillH + winH * 0.5, (a + b) * 0.5, wallT, winH, b - a, 'concrete');
          }
        }
        // Breakable glass on w1
        const pane = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, winH - 0.08, winW - 0.1),
          materials.breakableGlass
        );
        pane.position.set(xPos, floorY + sillH + winH * 0.5, w1);
        buildingWindowGroup.add(pane);
        collision.addBreakableWindow(
          pane,
          xPos - 0.12,
          floorY + sillH,
          w1 - winW * 0.5,
          xPos + 0.12,
          floorY + sillH + winH,
          w1 + winW * 0.5,
          `chunk_${spec.bx}_${spec.bz}`
        );
      } else {
        // Solid stairwell east wall (with narrow vertical accent glass slot visually)
        addSolidBox(chunk, spec.exteriorMat, xPos, floorY + FLOOR_H * 0.5, cz, wallT, FLOOR_H, D, 'concrete');
      }
    };

    // Track stairwell nav nodes across floors
    let prevFloorLandingNode = -1;
    let prevRoomNode = -1;

    // Ground slab
    addSolidBox(chunk, 'interiorFloor', cx, baseY - 0.12, cz, W, 0.24, D, 'interior', 3);

    // Entrance outside nav nodes (South, North, West)
    const southOutside = addNavNode(cx - 4.0, baseY + 0.1, cz + halfD + 3.5, 'entrance', spec.id);
    const northOutside = addNavNode(cx - 4.0, baseY + 0.1, cz - halfD - 3.5, 'entrance', spec.id);
    const westOutside = addNavNode(cx - halfW - 3.5, baseY + 0.1, cz, 'entrance', spec.id);

    // Connect entrances to nearest street intersection nodes
    for (const ent of [southOutside, northOutside, westOutside]) {
      const en = navNodes[ent];
      let bestId = -1;
      let bestDist = Infinity;
      for (const [, idx] of intersectionNodes.entries()) {
        const n = navNodes[idx];
        const dist = Math.hypot(n.x - en.x, n.z - en.z);
        if (dist < bestDist) {
          bestDist = dist;
          bestId = idx;
        }
      }
      if (bestId >= 0) connectNav(ent, bestId);
    }

    for (let f = 0; f < spec.floors; f++) {
      const floorY = baseY + f * FLOOR_H;

      // Register indoor acoustic + HUD tactical zone
      collision.addIndoorZone({
        name: `${spec.name} ${f + 1}F`,
        buildingId: spec.id,
        floor: f + 1,
        minX: cx - halfW,
        minY: floorY,
        minZ: cz - halfD,
        maxX: cx + halfW,
        maxY: floorY + FLOOR_H,
        maxZ: cz + halfD,
      });

      // Floor slab for upper floors (f > 0): split around stairwell shaft!
      if (f > 0) {
        const slabY = floorY - slabT * 0.5;
        // Main west floor area: [cx - halfW, stairMinX]
        const mainW = stairMinX - (cx - halfW);
        addSolidBox(chunk, 'interiorFloor', cx - halfW + mainW * 0.5, slabY, cz, mainW, slabT, D, 'interior', 3);

        // North landing inside stairwell bay: [stairMinX, cx + halfW], [cz - halfD, stairRunMinZ]
        const bayW = cx + halfW - stairMinX;
        const northLandD = stairRunMinZ - (cz - halfD);
        if (northLandD > 0.2) {
          addSolidBox(chunk, 'interiorFloor', stairMinX + bayW * 0.5, slabY, cz - halfD + northLandD * 0.5, bayW, slabT, northLandD, 'interior', 3);
        }
        // South landing inside stairwell bay: [stairMinX, cx + halfW], [stairRunMaxZ, cz + halfD]
        const southLandD = cz + halfD - stairRunMaxZ;
        if (southLandD > 0.2) {
          addSolidBox(chunk, 'interiorFloor', stairMinX + bayW * 0.5, slabY, stairRunMaxZ + southLandD * 0.5, bayW, slabT, southLandD, 'interior', 3);
        }
      }

      // Exterior walls (North, South, West, East)
      addExteriorWallX(cz - halfD + wallT * 0.5, floorY, f === 0, false);
      addExteriorWallX(cz + halfD - wallT * 0.5, floorY, f === 0, true);
      addExteriorWallZ(cx - halfW + wallT * 0.5, floorY, f === 0, true);
      addExteriorWallZ(cx + halfW - wallT * 0.5, floorY, f === 0, false);

      // Stairwell separation wall along stairMinX (open at North and South landings!)
      addSolidBox(
        chunk,
        'interiorWall',
        stairMinX - 0.15,
        floorY + FLOOR_H * 0.5,
        cz,
        0.3,
        FLOOR_H,
        stairRunMaxZ - stairRunMinZ,
        'interior',
        3
      );

      // Interior tactical room dividers (creates hallways & CQB corner rooms with wide open doorways!)
      const divX = cx - 4.0;
      // Central E-W partition with wide corridor opening at x = divX
      const roomWallZ = cz + (f % 2 === 0 ? -1.5 : 1.5);
      const westSegLen = (divX - 2.2) - (cx - halfW + 1.0);
      if (westSegLen > 1.0) {
        addSolidBox(chunk, 'interiorWall', cx - halfW + 1.0 + westSegLen * 0.5, floorY + FLOOR_H * 0.5, roomWallZ, westSegLen, FLOOR_H, 0.3, 'interior', 3);
      }
      const eastSegStart = divX + 2.2;
      const eastSegLen = (stairMinX - 2.6) - eastSegStart;
      if (eastSegLen > 1.0) {
        addSolidBox(chunk, 'interiorWall', eastSegStart + eastSegLen * 0.5, floorY + FLOOR_H * 0.5, roomWallZ, eastSegLen, FLOOR_H, 0.3, 'interior', 3);
      }

      // Interior structural columns & CQB tactical cover (placed in interiorDetail chunk for close-range culling!)
      addSolidBox(interiorChunk, 'crateTactical', cx - halfW + 5.0, floorY + 0.65, cz - 5.2, 1.8, 1.3, 1.4, 'wood', 2);
      addSolidBox(interiorChunk, 'crateTactical', cx + 1.2, floorY + 0.65, cz + 5.0, 2.2, 1.3, 1.3, 'wood', 2);
      addSolidBox(interiorChunk, 'concreteDark', cx - 7.5, floorY + 0.55, cz + 4.5, 2.8, 1.1, 0.8, 'concrete', 2);

      // Interior ceiling warm fluorescent light strip (visual only)
      interiorChunk.addBox('emissiveWarm', cx - 3.5, floorY + FLOOR_H - 0.38, cz - 5.5, 4.2, 0.1, 0.45, 1);
      interiorChunk.addBox('emissiveWarm', cx - 3.5, floorY + FLOOR_H - 0.38, cz + 5.5, 4.2, 0.1, 0.45, 1);

      // Walkable Stairwell Flight ascending from floor f to floor f+1!
      const evenFlight = f % 2 === 0;
      const laneMinX = evenFlight ? stairMinX + 0.15 : stairMidX + 0.15;
      const laneMaxX = evenFlight ? stairMidX - 0.15 : stairMaxX - 0.15;
      const axis = evenFlight ? 'z+' : 'z-';

      chunk.addSlopedRamp(
        'stairMetal',
        laneMinX,
        laneMaxX,
        stairRunMinZ,
        stairRunMaxZ,
        floorY,
        floorY + FLOOR_H,
        axis,
        0.26
      );
      collision.addRamp(
        laneMinX,
        laneMaxX,
        stairRunMinZ,
        stairRunMaxZ,
        floorY,
        floorY + FLOOR_H,
        axis,
        'metal'
      );

      // Center metal handrail between the two stairwell lanes
      chunk.addBox(
        'steelDark',
        stairMidX,
        floorY + FLOOR_H * 0.5 + 0.4,
        cz,
        0.12,
        1.1,
        stairRunMaxZ - stairRunMinZ,
        2
      );

      // Navigation nodes for this floor
      const roomCenterNode = addNavNode(cx - 4.0, floorY + 0.1, cz, 'interior', spec.id);
      const southLandNode = addNavNode(stairMidX, floorY + 0.1, cz + halfD - 2.6, 'stairs', spec.id);
      const northLandNode = addNavNode(stairMidX, floorY + 0.1, cz - halfD + 2.6, 'stairs', spec.id);
      connectNav(roomCenterNode, southLandNode);
      connectNav(roomCenterNode, northLandNode);

      if (f === 0) {
        connectNav(southOutside, roomCenterNode);
        connectNav(northOutside, roomCenterNode);
        connectNav(westOutside, roomCenterNode);
        // Spawn point inside ground floor lobby
        spawnPoints.push(new THREE.Vector3(cx - 4.0, floorY + 0.1, cz - 4.0));
      } else if (prevFloorLandingNode >= 0) {
        // Connect landing at top of previous flight to this floor's matching landing
        const arrivalLanding = f % 2 === 1 ? southLandNode : northLandNode;
        connectNav(prevFloorLandingNode, arrivalLanding);
        if (prevRoomNode >= 0) connectNav(arrivalLanding, roomCenterNode);
      }

      // Flight departure node for next floor
      prevFloorLandingNode = evenFlight ? northLandNode : southLandNode;
      prevRoomNode = roomCenterNode;

      // Spawn interior tactical power on 2F (f === 1)
      if (f === 1 && spec.interiorPower) {
        powerSpawns.push({
          id: `pwr_${spec.id}_2f`,
          powerId: spec.interiorPower,
          x: cx - 5.5,
          y: floorY,
          z: cz + 4.0,
          locationLabel: `${spec.name} 2F`,
        });
      }
    }

    // Accessible Rooftop!
    const roofY = baseY + spec.floors * FLOOR_H;
    const roofSlabY = roofY - slabT * 0.5;
    const mainW = stairMinX - (cx - halfW);
    addSolidBox(chunk, 'rooftopTar', cx - halfW + mainW * 0.5, roofSlabY, cz, mainW, slabT, D, 'concrete', 4);

    const bayW = cx + halfW - stairMinX;
    const northLandD = stairRunMinZ - (cz - halfD);
    if (northLandD > 0.2) {
      addSolidBox(chunk, 'rooftopTar', stairMinX + bayW * 0.5, roofSlabY, cz - halfD + northLandD * 0.5, bayW, slabT, northLandD, 'concrete', 4);
    }
    const southLandD = cz + halfD - stairRunMaxZ;
    if (southLandD > 0.2) {
      addSolidBox(chunk, 'rooftopTar', stairMinX + bayW * 0.5, roofSlabY, stairRunMaxZ + southLandD * 0.5, bayW, slabT, southLandD, 'concrete', 4);
    }

    // Waist-high Rooftop Parapets (1.15m cover around perimeter with sniper sightline notches)
    const parH = 1.15;
    addSolidBox(chunk, spec.exteriorMat, cx, roofY + parH * 0.5, cz - halfD + wallT * 0.5, W, parH, wallT, 'concrete', 4);
    addSolidBox(chunk, spec.exteriorMat, cx, roofY + parH * 0.5, cz + halfD - wallT * 0.5, W, parH, wallT, 'concrete', 4);
    addSolidBox(chunk, spec.exteriorMat, cx - halfW + wallT * 0.5, roofY + parH * 0.5, cz, wallT, parH, D, 'concrete', 4);
    addSolidBox(chunk, spec.exteriorMat, cx + halfW - wallT * 0.5, roofY + parH * 0.5, cz, wallT, parH, D, 'concrete', 4);

    // Guardrail on west edge of stairwell roof opening
    addSolidBox(chunk, 'steelDark', stairMinX - 0.12, roofY + 0.55, cz, 0.24, 1.1, stairRunMaxZ - stairRunMinZ, 'metal', 2);

    // Rooftop tactical HVAC units & cover crates
    addSolidBox(chunk, 'steelDark', cx - 7.0, roofY + 0.9, cz - 6.0, 3.4, 1.8, 2.6, 'metal', 2);
    addSolidBox(chunk, 'crateTactical', cx - 6.5, roofY + 0.65, cz + 6.5, 2.0, 1.3, 1.5, 'wood', 2);
    const hvacM = new THREE.Matrix4().makeTranslation(cx - 1.5, roofY + 0.75, cz - 7.5);
    hvacMatrices.push(hvacM);

    // Rooftop glowing beacon strip for clear skyline landmarks
    chunk.addBox(spec.accentMat, cx, roofY + parH + 0.12, cz - halfD + 0.25, W * 0.5, 0.2, 0.2, 1);
    chunk.addBox(spec.accentMat, cx, roofY + parH + 0.12, cz + halfD - 0.25, W * 0.5, 0.2, 0.2, 1);

    // Rooftop nav nodes connected to top stairwell arrival landing
    const roofLandingZ = spec.floors % 2 === 1 ? cz + halfD - 2.6 : cz - halfD + 2.6;
    const roofLandNode = addNavNode(stairMidX, roofY + 0.1, roofLandingZ, 'roof', spec.id);
    const roofCenterNode = addNavNode(cx - 4.0, roofY + 0.1, cz, 'roof', spec.id);
    if (prevFloorLandingNode >= 0) connectNav(prevFloorLandingNode, roofLandNode);
    connectNav(roofLandNode, roofCenterNode);

    // Rooftop spawn & power module
    spawnPoints.push(new THREE.Vector3(cx - 3.5, roofY + 0.1, cz + 2.5));
    if (spec.roofPower) {
      powerSpawns.push({
        id: `pwr_${spec.id}_roof`,
        powerId: spec.roofPower,
        x: cx - 3.0,
        y: roofY,
        z: cz,
        locationLabel: `${spec.name} ROOF`,
      });
    }
  };

  // Generate all 5x5 city blocks!
  for (let bx = -2; bx <= 2; bx++) {
    for (let bz = -2; bz <= 2; bz++) {
      const blockCX = bx * BLOCK_PITCH;
      const blockCZ = bz * BLOCK_PITCH;
      const chunk = new ChunkBuilder();
      const interiorChunk = new ChunkBuilder();

      // Raised sidewalk pad for the block (0.25m high)
      addSolidBox(
        chunk,
        bx === 0 && bz === 0 ? 'plazaStone' : 'sidewalk',
        blockCX,
        0.125,
        blockCZ,
        BLOCK_SIZE,
        0.25,
        BLOCK_SIZE,
        'concrete',
        5
      );

      // Corner street lamps
      const lampOff = BLOCK_SIZE * 0.5 - 2.2;
      pushStreetLamp(blockCX - lampOff, 0.25, blockCZ - lampOff);
      pushStreetLamp(blockCX + lampOff, 0.25, blockCZ + lampOff);

      if (bx === 0 && bz === 0) {
        // === CENTRAL TACTICAL PLAZA ===
        // Monument / tactical relay spire in exact center
        addSolidBox(chunk, 'concreteDark', 0, 1.1, 0, 10, 1.7, 10, 'concrete', 4);
        addSolidBox(chunk, 'plazaStone', 0, 2.35, 0, 6.2, 0.8, 6.2, 'concrete', 3);
        addSolidBox(chunk, 'steelDark', 0, 7.6, 0, 2.2, 9.8, 2.2, 'metal', 3);
        chunk.addBox('emissiveCyan', 0, 12.6, 0, 2.5, 0.45, 2.5, 1);

        // Tactical low cover walls & planters ringing the plaza
        const ringPositions: [number, number, number, number][] = [
          [-18, -18, 10, 1.4],
          [18, -18, 10, 1.4],
          [-18, 18, 10, 1.4],
          [18, 18, 10, 1.4],
          [0, -25, 12, 1.3],
          [0, 25, 12, 1.3],
          [-25, 0, 1.4, 12],
          [25, 0, 1.4, 12],
        ];
        for (const [px, pz, pw, pd] of ringPositions) {
          addSolidBox(chunk, 'barrierHazard', px, 0.25 + 0.65, pz, pw, 1.3, pd, 'concrete', 3);
        }

        // Plaza trees & tactical supply crate clusters
        pushTree(-28, 0.25, -28, 1.15);
        pushTree(28, 0.25, -28, 1.15);
        pushTree(-28, 0.25, 28, 1.15);
        pushTree(28, 0.25, 28, 1.15);

        addSolidBox(chunk, 'crateTactical', -13, 0.25 + 0.75, 11, 2.2, 1.5, 2.2, 'wood', 2);
        addSolidBox(chunk, 'crateTactical', 14, 0.25 + 0.75, -12, 2.2, 1.5, 2.2, 'wood', 2);

        // Plaza nav waypoints
        const pN = addNavNode(0, 0.35, -34, 'plaza');
        const pS = addNavNode(0, 0.35, 34, 'plaza');
        const pW = addNavNode(-34, 0.35, 0, 'plaza');
        const pE = addNavNode(34, 0.35, 0, 'plaza');
        const pNW = addNavNode(-16, 0.35, -16, 'plaza');
        const pSE = addNavNode(16, 0.35, 16, 'plaza');
        connectNav(pN, pNW);
        connectNav(pW, pNW);
        connectNav(pS, pSE);
        connectNav(pE, pSE);
        connectNav(pNW, pSE);

        // Connect plaza ring to surrounding street intersections
        const iNW = intersectionNodes.get('0,0');
        const iNE = intersectionNodes.get('1,0');
        const iSW = intersectionNodes.get('0,1');
        const iSE = intersectionNodes.get('1,1');
        if (iNW !== undefined) { connectNav(pN, iNW); connectNav(pW, iNW); }
        if (iNE !== undefined) { connectNav(pN, iNE); connectNav(pE, iNE); }
        if (iSW !== undefined) { connectNav(pS, iSW); connectNav(pW, iSW); }
        if (iSE !== undefined) { connectNav(pS, iSE); connectNav(pE, iSE); }

        // Spawn points & plaza power pickups (unshift so player always spawns overlooking Central Plaza first!)
        spawnPoints.unshift(
          new THREE.Vector3(0, 0.35, 34),
          new THREE.Vector3(-22, 0.35, 22),
          new THREE.Vector3(22, 0.35, -22),
          new THREE.Vector3(-22, 0.35, -22),
          new THREE.Vector3(22, 0.35, 22)
        );
        powerSpawns.push(
          { id: 'pwr_plaza_speed', powerId: 'speed', x: 0, y: 0.25, z: -15, locationLabel: 'CENTRAL PLAZA N' },
          { id: 'pwr_plaza_shield', powerId: 'shield', x: 0, y: 0.25, z: 15, locationLabel: 'CENTRAL PLAZA S' },
          { id: 'pwr_plaza_holo', powerId: 'holoclone', x: -15, y: 0.25, z: 0, locationLabel: 'CENTRAL PLAZA W' },
          { id: 'pwr_plaza_stealth', powerId: 'stealth', x: 15, y: 0.25, z: 0, locationLabel: 'CENTRAL PLAZA E' }
        );
      } else {
        const enterable = enterableByBlock.get(`${bx},${bz}`);
        if (enterable) {
          buildEnterableBuilding(enterable, chunk, interiorChunk, blockCX, blockCZ);

          // Add a secondary modern solid mid-rise / skyline tower in the opposite corner of the block
          // separated by a wide tactical alleyway!
          const sideX = enterable.offsetX >= 0 ? -24 : 24;
          const sideZ = enterable.offsetZ >= 0 ? -23 : 23;
          const tw = 22;
          const td = 22;
          const th = Math.round(rng.range(22, 42));
          const facade: MaterialKey = rng.next() > 0.5 ? 'officeFacadeBlue' : 'officeFacadeCharcoal';
          addSolidBox(chunk, facade, blockCX + sideX, 0.25 + th * 0.5, blockCZ + sideZ, tw, th, td, 'concrete', 8);
          // Rooftop edge trim + parapet on solid tower (accessible via Flight!)
          addSolidBox(chunk, 'concreteDark', blockCX + sideX, 0.25 + th + 0.4, blockCZ + sideZ, tw + 0.4, 0.8, td + 0.4, 'concrete', 4);
          minimapBuildings.push({
            x: blockCX + sideX,
            z: blockCZ + sideZ,
            w: tw,
            d: td,
            enterable: false,
          });
          hvacMatrices.push(new THREE.Matrix4().makeTranslation(blockCX + sideX, 0.25 + th + 1.4, blockCZ + sideZ));
        } else {
          // Outer tactical city blocks: 2–3 varied height urban towers separated by flanking alleyways!
          const layouts: [number, number, number, number, number][] = [
            [-21, -21, 28, 26, Math.round(rng.range(18, 46))],
            [21, -20, 26, 28, Math.round(rng.range(14, 38))],
            [-20, 21, 26, 26, Math.round(rng.range(16, 40))],
            [22, 22, 24, 24, Math.round(rng.range(12, 30))],
          ];
          for (const [ox, oz, w, d, h] of layouts) {
            const mat = rng.pick<MaterialKey>([
              'officeFacadeBlue',
              'officeFacadeCharcoal',
              'concreteLight',
              'brickUrban',
            ]);
            const tx = blockCX + ox;
            const tz = blockCZ + oz;
            addSolidBox(chunk, mat, tx, 0.25 + h * 0.5, tz, w, h, d, 'concrete', 8);
            addSolidBox(chunk, 'rooftopTar', tx, 0.25 + h + 0.2, tz, w + 0.3, 0.4, d + 0.3, 'concrete', 4);
            minimapBuildings.push({ x: tx, z: tz, w, d, enterable: false });
            hvacMatrices.push(new THREE.Matrix4().makeTranslation(tx + 3, 0.25 + h + 1.0, tz - 2));
          }

          // Central alleyway barricade & cover crates inside outer block
          addSolidBox(chunk, 'barrierHazard', blockCX, 0.25 + 0.65, blockCZ, 5.5, 1.3, 1.0, 'concrete', 3);
          addSolidBox(chunk, 'crateTactical', blockCX + 6, 0.25 + 0.7, blockCZ - 4, 2.0, 1.4, 2.0, 'wood', 2);

          // Alleyway nav node connected to nearest intersection
          const alleyNode = addNavNode(blockCX, 0.35, blockCZ, 'street');
          spawnPoints.push(new THREE.Vector3(blockCX - 2, 0.35, blockCZ + 4));
          for (const [, idx] of intersectionNodes.entries()) {
            const n = navNodes[idx];
            if (Math.hypot(n.x - blockCX, n.z - blockCZ) < 82) {
              connectNav(alleyNode, idx);
            }
          }
        }

        // Parked tactical vehicles & Jersey barriers along block curb edges for street firefight cover
        const vMat = rng.pick<MaterialKey>(['vehicleBodyNavy', 'vehicleBodySilver', 'vehicleBodyTan']);
        const curbOff = BLOCK_SIZE * 0.5 + 3.2;
        if (Math.abs(blockCZ + curbOff) < worldHalf - 10) {
          addVehicle(chunk, blockCX - 18, 0, blockCZ + curbOff, Math.PI / 2, vMat);
          addSolidBox(chunk, 'barrierHazard', blockCX + 22, 0.62, blockCZ + curbOff, 4.2, 1.24, 0.85, 'concrete', 3);
        }
        if (Math.abs(blockCX + curbOff) < worldHalf - 10 && rng.next() > 0.35) {
          addVehicle(chunk, blockCX + curbOff, 0, blockCZ - 16, 0, rng.pick<MaterialKey>(['vehicleBodySilver', 'vehicleBodyNavy']));
        }
      }

      chunk.finalize(`chunk_block_${bx}_${bz}`, materials, root, culler, false);
      interiorChunk.finalize(`chunk_interior_${bx}_${bz}`, materials, root, culler, true);
    }
  }

  // === ELEVATED HIGHWAY OVERPASS (Runs E-W along Northern Avenue z = -52, y = 7.4m!) ===
  const overpassZ = -52;
  const overpassY = 7.4;
  const overpassW = 11.6;
  const overpassChunk = new ChunkBuilder();

  // Main deck spans from x = -188 to +188
  const deckLen = 376;
  addSolidBox(overpassChunk, 'overpassDeck', 0, overpassY - 0.35, overpassZ, deckLen, 0.7, overpassW, 'asphalt', 6);
  // Waist-high Jersey guardrails along north & south edges of overpass (with openings for pedestrian access ramps)
  addSolidBox(overpassChunk, 'concreteDark', 0, overpassY + 0.55, overpassZ - overpassW * 0.5 + 0.3, deckLen, 1.1, 0.6, 'concrete', 4);
  const southRailZ = overpassZ + overpassW * 0.5 - 0.3;
  // Split south rail into 3 segments leaving openings at x=[-41,-36] and x=[36,41]
  addSolidBox(overpassChunk, 'concreteDark', -114.5, overpassY + 0.55, southRailZ, 147, 1.1, 0.6, 'concrete', 4);
  addSolidBox(overpassChunk, 'concreteDark', 0, overpassY + 0.55, southRailZ, 72, 1.1, 0.6, 'concrete', 4);
  addSolidBox(overpassChunk, 'concreteDark', 114.5, overpassY + 0.55, southRailZ, 147, 1.1, 0.6, 'concrete', 4);

  // Support concrete piers spaced every 48m (leaving avenues & plaza approaches wide open)
  for (let px = -168; px <= 168; px += 48) {
    addSolidBox(overpassChunk, 'concreteDark', px, overpassY * 0.5 - 0.35, overpassZ - 3.8, 1.8, overpassY - 0.7, 1.8, 'concrete', 4);
    addSolidBox(overpassChunk, 'concreteDark', px, overpassY * 0.5 - 0.35, overpassZ + 3.8, 1.8, overpassY - 0.7, 1.8, 'concrete', 4);
  }

  // Abandoned tactical vehicles & crates on top of the Overpass for bridge shootouts!
  addVehicle(overpassChunk, -58, overpassY, overpassZ - 1.8, Math.PI / 2, 'vehicleBodyNavy');
  addVehicle(overpassChunk, 48, overpassY, overpassZ + 1.8, Math.PI / 2, 'vehicleBodyTan');
  addSolidBox(overpassChunk, 'barrierHazard', 0, overpassY + 0.6, overpassZ, 1.0, 1.2, 5.2, 'concrete', 3);
  addSolidBox(overpassChunk, 'crateTactical', -18, overpassY + 0.7, overpassZ + 2.4, 2.4, 1.4, 1.8, 'wood', 2);

  // Walkable Access Ramps at West end (-216 -> -188) and East end (+188 -> +216)!
  // Plus mid-city pedestrian stair ramps at x = -104 and x = +104!
  overpassChunk.addSlopedRamp('overpassDeck', -216, -188, overpassZ - 4.4, overpassZ + 4.4, 0, overpassY, 'x+', 0.55);
  collision.addRamp(-216, -188, overpassZ - 4.4, overpassZ + 4.4, 0, overpassY, 'x+', 'asphalt');

  overpassChunk.addSlopedRamp('overpassDeck', 188, 216, overpassZ - 4.4, overpassZ + 4.4, 0, overpassY, 'x-', 0.55);
  collision.addRamp(188, 216, overpassZ - 4.4, overpassZ + 4.4, 0, overpassY, 'x-', 'asphalt');

  // Side ramps descending into central/flank avenues at x = -30..-8 and +8..+30 (south side of overpass)
  overpassChunk.addSlopedRamp('stairMetal', -36, -14, overpassZ + overpassW * 0.5, overpassZ + overpassW * 0.5 + 3.2, 0, overpassY, 'x-', 0.35);
  collision.addRamp(-36, -14, overpassZ + overpassW * 0.5, overpassZ + overpassW * 0.5 + 3.2, 0, overpassY, 'x-', 'metal');
  // Small bridge connection pad at x = -36
  addSolidBox(overpassChunk, 'stairMetal', -38.5, overpassY - 0.18, overpassZ + overpassW * 0.5 + 1.6, 5.0, 0.36, 3.2, 'metal', 2);

  overpassChunk.addSlopedRamp('stairMetal', 14, 36, overpassZ + overpassW * 0.5, overpassZ + overpassW * 0.5 + 3.2, 0, overpassY, 'x+', 0.35);
  collision.addRamp(14, 36, overpassZ + overpassW * 0.5, overpassZ + overpassW * 0.5 + 3.2, 0, overpassY, 'x+', 'metal');
  addSolidBox(overpassChunk, 'stairMetal', 38.5, overpassY - 0.18, overpassZ + overpassW * 0.5 + 1.6, 5.0, 0.36, 3.2, 'metal', 2);

  overpassChunk.finalize('chunk_overpass', materials, root, culler, false);

  // Overpass nav nodes & power spawns
  const ovW = addNavNode(-218, 0.2, overpassZ, 'overpass');
  const ovMidW = addNavNode(-104, overpassY + 0.15, overpassZ, 'overpass');
  const ovCenter = addNavNode(0, overpassY + 0.15, overpassZ, 'overpass');
  const ovMidE = addNavNode(104, overpassY + 0.15, overpassZ, 'overpass');
  const ovE = addNavNode(218, 0.2, overpassZ, 'overpass');
  connectNav(ovW, ovMidW);
  connectNav(ovMidW, ovCenter);
  connectNav(ovCenter, ovMidE);
  connectNav(ovMidE, ovE);

  // Connect overpass ends to nearby intersections
  for (const ovEnd of [ovW, ovE]) {
    const en = navNodes[ovEnd];
    for (const [, idx] of intersectionNodes.entries()) {
      const n = navNodes[idx];
      if (Math.hypot(n.x - en.x, n.z - en.z) < 75) {
        connectNav(ovEnd, idx);
      }
    }
  }

  powerSpawns.push(
    { id: 'pwr_overpass_flight', powerId: 'flight', x: 0, y: overpassY, z: overpassZ, locationLabel: 'OVERPASS CENTER' },
    { id: 'pwr_overpass_recon', powerId: 'recon', x: -110, y: overpassY, z: overpassZ, locationLabel: 'OVERPASS WEST' },
    { id: 'pwr_overpass_speed', powerId: 'speed', x: 110, y: overpassY, z: overpassZ, locationLabel: 'OVERPASS EAST' }
  );
  spawnPoints.push(
    new THREE.Vector3(-84, overpassY + 0.2, overpassZ),
    new THREE.Vector3(84, overpassY + 0.2, overpassZ)
  );

  // === PERIMETER BOUNDARY BARRIERS & DISTANT SKYLINE SILHOUETTES ===
  const skylineChunk = new ChunkBuilder();
  const wallDist = worldHalf + 2;
  // Tactical perimeter containment wall
  skylineChunk.addBox('barrierHazard', 0, 2.2, -wallDist, worldHalf * 2 + 8, 4.4, 2.0, 5);
  skylineChunk.addBox('barrierHazard', 0, 2.2, wallDist, worldHalf * 2 + 8, 4.4, 2.0, 5);
  skylineChunk.addBox('barrierHazard', -wallDist, 2.2, 0, 2.0, 4.4, worldHalf * 2 + 8, 5);
  skylineChunk.addBox('barrierHazard', wallDist, 2.2, 0, 2.0, 4.4, worldHalf * 2 + 8, 5);

  // Surrounding distant skyline towers (visual backdrop only, merged in 1 chunk)
  for (let i = 0; i < 48; i++) {
    const angle = (i / 48) * Math.PI * 2;
    const dist = worldHalf + 45 + (i % 3) * 32;
    const sx = Math.cos(angle) * dist;
    const sz = Math.sin(angle) * dist;
    const sw = 24 + (i % 4) * 8;
    const sd = 24 + ((i + 2) % 4) * 8;
    const sh = 42 + (i % 7) * 18;
    const mat: MaterialKey = i % 2 === 0 ? 'officeFacadeCharcoal' : 'officeFacadeBlue';
    skylineChunk.addBox(mat, sx, sh * 0.5, sz, sw, sh, sd, 12);
  }
  skylineChunk.finalize('chunk_skyline', materials, root, culler, false, false, false, true);

  // === INSTANCED STREET PROPS (1 draw call each!) ===
  if (lampMatrices.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.16, 6.8, 6);
    const poleInst = new THREE.InstancedMesh(poleGeo, materials.steelDark, lampMatrices.length);
    for (let i = 0; i < lampMatrices.length; i++) poleInst.setMatrixAt(i, lampMatrices[i]);
    poleInst.instanceMatrix.needsUpdate = true;
    root.add(poleInst);

    const headGeo = new THREE.BoxGeometry(0.9, 0.22, 0.45);
    const headInst = new THREE.InstancedMesh(headGeo, materials.emissiveWarm, lampHeadMatrices.length);
    for (let i = 0; i < lampHeadMatrices.length; i++) headInst.setMatrixAt(i, lampHeadMatrices[i]);
    headInst.instanceMatrix.needsUpdate = true;
    root.add(headInst);
  }

  if (treeTrunkMatrices.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.24, 0.34, 3.2, 6);
    const trunkInst = new THREE.InstancedMesh(trunkGeo, materials.brickUrban, treeTrunkMatrices.length);
    for (let i = 0; i < treeTrunkMatrices.length; i++) trunkInst.setMatrixAt(i, treeTrunkMatrices[i]);
    trunkInst.instanceMatrix.needsUpdate = true;
    trunkInst.castShadow = true;
    root.add(trunkInst);

    const canopyGeo = new THREE.DodecahedronGeometry(2.3, 1);
    const canopyInst = new THREE.InstancedMesh(canopyGeo, materials.foliage, treeCanopyMatrices.length);
    for (let i = 0; i < treeCanopyMatrices.length; i++) canopyInst.setMatrixAt(i, treeCanopyMatrices[i]);
    canopyInst.instanceMatrix.needsUpdate = true;
    canopyInst.castShadow = true;
    root.add(canopyInst);
  }

  if (hvacMatrices.length > 0) {
    const hvacGeo = new THREE.BoxGeometry(2.6, 1.5, 2.2);
    const hvacInst = new THREE.InstancedMesh(hvacGeo, materials.steelDark, hvacMatrices.length);
    for (let i = 0; i < hvacMatrices.length; i++) hvacInst.setMatrixAt(i, hvacMatrices[i]);
    hvacInst.instanceMatrix.needsUpdate = true;
    root.add(hvacInst);
  }

  return {
    root,
    spawnPoints,
    powerSpawns,
    navNodes,
    minimapBuildings,
    worldRadius: worldHalf,
  };
}
