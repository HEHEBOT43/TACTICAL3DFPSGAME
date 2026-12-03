import * as THREE from 'three';

export type SurfaceType = 'asphalt' | 'concrete' | 'metal' | 'glass' | 'interior' | 'wood';

export type QualityPreset = 'low' | 'medium' | 'high';

export type GameMode = 'solo' | 'multiplayer';

export type MatchType = 'tdm' | 'ctf';

export type TeamCount = 2 | 3;

export type TeamId = 'alpha' | 'bravo' | 'charlie';

export interface TeamInfo {
  id: TeamId;
  name: string;
  shortName: string;
  color: number;
  hexColor: string;
}

export const TEAM_CONFIGS: Record<TeamId, TeamInfo> = {
  alpha: {
    id: 'alpha',
    name: 'TEAM ALPHA',
    shortName: 'ALPHA',
    color: 0x38bdf8,
    hexColor: '#38bdf8',
  },
  bravo: {
    id: 'bravo',
    name: 'TEAM BRAVO',
    shortName: 'BRAVO',
    color: 0xef4444,
    hexColor: '#ef4444',
  },
  charlie: {
    id: 'charlie',
    name: 'TEAM CHARLIE',
    shortName: 'CHARLIE',
    color: 0x22c55e,
    hexColor: '#22c55e',
  },
};

export const MATCH_DURATION_SECONDS = 8 * 60; // 8:00 minutes

export function getActiveTeams(teamCount: TeamCount): TeamId[] {
  return teamCount === 3 ? ['alpha', 'bravo', 'charlie'] : ['alpha', 'bravo'];
}

export type WeaponId =
  | 'm4a1'
  | 'ak74'
  | 'mp7'
  | 'm870'
  | 'ax50'
  | 'mk14'
  | 'p320'
  | 'deagle'
  | 'g18';

export type WeaponSlotType = 'primary' | 'sidearm';

export type PowerId = 'flight' | 'speed' | 'shield' | 'holoclone' | 'recon' | 'stealth';

export interface QualityConfig {
  id: QualityPreset;
  label: string;
  pixelRatioCap: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  bloomEnabled: boolean;
  maxChunkDistance: number;
  interiorCullDistance: number;
  maxParticles: number;
  antialias: boolean;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  low: {
    id: 'low',
    label: 'Performance (Mobile / 60 FPS)',
    pixelRatioCap: 1.0,
    shadowMapSize: 512,
    shadowsEnabled: false,
    bloomEnabled: false,
    maxChunkDistance: 210,
    interiorCullDistance: 72,
    maxParticles: 110,
    antialias: false,
  },
  medium: {
    id: 'medium',
    label: 'Balanced HD',
    pixelRatioCap: 1.5,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    bloomEnabled: false,
    maxChunkDistance: 320,
    interiorCullDistance: 105,
    maxParticles: 200,
    antialias: true,
  },
  high: {
    id: 'high',
    label: 'Tactical Ultra HD',
    pixelRatioCap: 2.0,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    bloomEnabled: true,
    maxChunkDistance: 440,
    interiorCullDistance: 140,
    maxParticles: 320,
    antialias: true,
  },
};

export interface SolidBox {
  id: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  surface: SurfaceType;
  blocksBullets: boolean;
  blocksMovement: boolean;
  breakableWindowId?: number;
}

export interface RampCollider {
  id: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yStart: number;
  yEnd: number;
  /** Direction along which elevation rises from yStart to yEnd */
  axis: 'x+' | 'x-' | 'z+' | 'z-';
  surface: SurfaceType;
}

export interface IndoorZone {
  name: string;
  buildingId: string;
  floor: number;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface BreakableWindow {
  id: number;
  boxId: number;
  mesh: THREE.Mesh;
  center: THREE.Vector3;
  size: THREE.Vector3;
  broken: boolean;
  chunkId: string;
}

export interface NavNode {
  id: number;
  x: number;
  y: number;
  z: number;
  neighbors: number[];
  tag: 'street' | 'plaza' | 'entrance' | 'interior' | 'stairs' | 'roof' | 'overpass';
  buildingId?: string;
}

export interface PowerSpawnPoint {
  id: string;
  powerId: PowerId;
  x: number;
  y: number;
  z: number;
  locationLabel: string;
}

export interface MinimapBuildingFootprint {
  x: number;
  z: number;
  w: number;
  d: number;
  enterable: boolean;
  label?: string;
}

export interface RaycastHit {
  distance: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  surface: SurfaceType;
  boxId?: number;
  breakableWindowId?: number;
}

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  shortName: string;
  slotType: WeaponSlotType;
  category: 'rifle' | 'smg' | 'shotgun' | 'sniper' | 'dmr' | 'sidearm';
  scopeType: 'reddot' | 'acog' | 'sniper';
  fireMode: 'auto' | 'semi';
  damage: number;
  headshotMultiplier: number;
  rpm: number;
  magSize: number;
  reserveMax: number;
  reloadTime: number;
  pellets: number;
  hipSpread: number;
  adsSpread: number;
  adsFov: number;
  adsSpeed: number;
  recoilPitch: number;
  recoilYaw: number;
  range: number;
  suppressed: boolean;
  moveSpeedMultiplier: number;
  tracerColor: number;
  viewmodelColor: number;
  accentColor: number;
  tagline: string;
}

export interface PowerConfig {
  id: PowerId;
  name: string;
  shortName: string;
  description: string;
  color: number;
  hexColor: string;
  duration: number;
  cooldown: number;
  respawnTime: number;
}

export interface KillFeedEntry {
  id: number;
  killer: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  timestamp: number;
}

export interface ScoreboardEntry {
  id: string;
  name: string;
  team: TeamId;
  kills: number;
  deaths: number;
  captures?: number;
  isBot: boolean;
  isLocal: boolean;
  ping?: number;
  activePower?: PowerId | null;
}

export interface PerformanceStats {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  visibleChunks: number;
  totalChunks: number;
  culledChunks: number;
}

export interface RemotePlayerState {
  id: string;
  name: string;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  weaponId: WeaponId;
  health: number;
  armor: number;
  shield: number;
  alive: boolean;
  activePower: PowerId | null;
  stealthAlpha: number;
  indoors: boolean;
  kills: number;
  deaths: number;
  lastUpdate: number;
}

export type NetTransportMode = 'offline' | 'broadcast' | 'websocket';

export interface NetFireEvent {
  shooterId: string;
  origin: [number, number, number];
  direction: [number, number, number];
  weaponId: WeaponId;
  hitPoint?: [number, number, number];
}

export interface NetDamageEvent {
  attackerId: string;
  attackerName: string;
  targetId: string;
  amount: number;
  headshot: boolean;
  weaponName: string;
}

export interface NetHoloCloneEvent {
  ownerId: string;
  cloneId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  dirX: number;
  dirZ: number;
  duration: number;
}
