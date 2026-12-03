import * as THREE from 'three';
import { getActiveTeams, TEAM_CONFIGS, TeamCount, TeamId } from '../types';

export type FlagState = 'home' | 'carried' | 'dropped';

export interface TeamFlag {
  team: TeamId;
  basePos: THREE.Vector3;
  pos: THREE.Vector3;
  state: FlagState;
  carrierId: string | null;
  carrierTeam: TeamId | null;
  carrierName: string | null;
  dropReturnTimer: number;
  baseGroup: THREE.Group;
  flagGroup: THREE.Group;
  clothMesh: THREE.Mesh;
}

export interface FlagHudSnapshot {
  team: TeamId;
  state: FlagState;
  carrierName: string | null;
  x: number;
  z: number;
  baseX: number;
  baseZ: number;
}

export interface FlagCarrierActor {
  id: string;
  name: string;
  team: TeamId;
  position: THREE.Vector3;
  alive: boolean;
  isLocalPlayer?: boolean;
}

export class CaptureTheFlagManager {
  private scene: THREE.Scene;
  public readonly flags = new Map<TeamId, TeamFlag>();
  public active = false;
  public activeTeams: TeamId[] = ['alpha', 'bravo'];

  public onFlagEvent?: (
    kind: 'pickup' | 'capture' | 'return' | 'drop',
    flagTeam: TeamId,
    actorName: string,
    actorTeam: TeamId,
    isLocalPlayer: boolean
  ) => void;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public static getTeamBasePos(team: TeamId, teamCount: TeamCount): THREE.Vector3 {
    if (teamCount === 2) {
      // Wide open North (Vanguard HQ Courtyard) vs South (Metro Bank Courtyard)
      if (team === 'alpha') return new THREE.Vector3(0, 0.25, -70);
      return new THREE.Vector3(0, 0.25, 70);
    }
    // 3-Team Tactical Triangle on wide open courtyards / grand intersections around Central Plaza
    if (team === 'alpha') return new THREE.Vector3(0, 0.25, -70);
    if (team === 'bravo') return new THREE.Vector3(-52, 0.05, 52);
    return new THREE.Vector3(52, 0.05, 52);
  }

  public setup(enabled: boolean, teamCount: TeamCount): void {
    this.clear();
    this.active = enabled;
    this.activeTeams = getActiveTeams(teamCount);
    if (!enabled) return;

    for (const team of this.activeTeams) {
      const cfg = TEAM_CONFIGS[team];
      const basePos = CaptureTheFlagManager.getTeamBasePos(team, teamCount);

      // 1. Base Capture Pad + Vertical Team Beacon
      const baseGroup = new THREE.Group();
      baseGroup.position.copy(basePos);

      const pad = new THREE.Mesh(
        new THREE.CylinderGeometry(3.0, 3.3, 0.14, 16),
        new THREE.MeshStandardMaterial({ color: 0x1a202c, roughness: 0.5, metalness: 0.7 })
      );
      baseGroup.add(pad);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(2.7, 3.15, 24),
        new THREE.MeshBasicMaterial({ color: cfg.color, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.09;
      baseGroup.add(ring);

      const beacon = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 1.2, 34, 10, 1, true),
        new THREE.MeshBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      beacon.position.y = 17;
      baseGroup.add(beacon);

      this.scene.add(baseGroup);

      // 2. Movable 3D Tactical Flagpole + Waving Banner
      const flagGroup = new THREE.Group();
      flagGroup.position.copy(basePos);

      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.075, 4.4, 8),
        new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.3, metalness: 0.85 })
      );
      pole.position.y = 2.2;
      flagGroup.add(pole);

      const orb = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.24, 0),
        new THREE.MeshBasicMaterial({ color: cfg.color })
      );
      orb.position.y = 4.55;
      flagGroup.add(orb);

      const clothMesh = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 1.05, 0.07),
        new THREE.MeshStandardMaterial({
          color: cfg.color,
          emissive: cfg.color,
          emissiveIntensity: 0.75,
          roughness: 0.4,
        })
      );
      clothMesh.position.set(1.0, 3.65, 0);
      flagGroup.add(clothMesh);

      this.scene.add(flagGroup);

      this.flags.set(team, {
        team,
        basePos: basePos.clone(),
        pos: basePos.clone(),
        state: 'home',
        carrierId: null,
        carrierTeam: null,
        carrierName: null,
        dropReturnTimer: 0,
        baseGroup,
        flagGroup,
        clothMesh,
      });
    }
  }

  public clear(): void {
    for (const f of this.flags.values()) {
      this.scene.remove(f.baseGroup);
      this.scene.remove(f.flagGroup);
    }
    this.flags.clear();
    this.active = false;
  }

  public getCarriedFlagBy(actorId: string): TeamFlag | null {
    for (const f of this.flags.values()) {
      if (f.state === 'carried' && f.carrierId === actorId) return f;
    }
    return null;
  }

  public dropFlagForCarrier(actorId: string): void {
    if (!this.active) return;
    for (const f of this.flags.values()) {
      if (f.state === 'carried' && f.carrierId === actorId) {
        const prevName = f.carrierName || 'OPERATOR';
        const prevTeam = f.carrierTeam || 'alpha';
        f.state = 'dropped';
        f.carrierId = null;
        f.carrierTeam = null;
        f.carrierName = null;
        f.dropReturnTimer = 20.0;
        f.flagGroup.position.copy(f.pos);
        f.flagGroup.scale.setScalar(1);
        this.onFlagEvent?.('drop', f.team, prevName, prevTeam, false);
      }
    }
  }

  public update(dt: number, actors: FlagCarrierActor[]): void {
    if (!this.active) return;
    const t = performance.now() * 0.004;

    // Index alive actors by id for fast carrier position updates
    const actorById = new Map<string, FlagCarrierActor>();
    for (let i = 0; i < actors.length; i++) {
      actorById.set(actors[i].id, actors[i]);
    }

    for (const f of this.flags.values()) {
      // Gentle waving animation
      f.clothMesh.rotation.y = Math.sin(t + f.basePos.x) * 0.22;

      if (f.state === 'carried') {
        const carrier = f.carrierId ? actorById.get(f.carrierId) : null;
        if (!carrier || !carrier.alive) {
          this.dropFlagForCarrier(f.carrierId || '');
          continue;
        }
        // Attach flag visibly above carrier (slightly raised if carried by local player so it never blocks aim!)
        f.pos.copy(carrier.position);
        f.flagGroup.position.set(
          carrier.position.x,
          carrier.position.y + (carrier.isLocalPlayer ? 2.45 : 1.05),
          carrier.position.z
        );
        f.flagGroup.scale.setScalar(carrier.isLocalPlayer ? 0.45 : 0.72);

        // Check Capture at carrier's OWN team base!
        const carrierBase = this.flags.get(carrier.team)?.basePos;
        if (carrierBase) {
          const dx = carrier.position.x - carrierBase.x;
          const dz = carrier.position.z - carrierBase.z;
          if (dx * dx + dz * dz <= 3.8 * 3.8 && Math.abs(carrier.position.y - carrierBase.y) < 3.0) {
            const capName = carrier.name;
            const capTeam = carrier.team;
            const isLocal = Boolean(carrier.isLocalPlayer);
            // Reset flag home and score capture!
            f.state = 'home';
            f.carrierId = null;
            f.carrierTeam = null;
            f.carrierName = null;
            f.pos.copy(f.basePos);
            f.flagGroup.position.copy(f.basePos);
            f.flagGroup.scale.setScalar(1);
            this.onFlagEvent?.('capture', f.team, capName, capTeam, isLocal);
          }
        }
        continue;
      }

      if (f.state === 'dropped') {
        f.dropReturnTimer -= dt;
        if (f.dropReturnTimer <= 0) {
          f.state = 'home';
          f.pos.copy(f.basePos);
          f.flagGroup.position.copy(f.basePos);
          f.flagGroup.scale.setScalar(1);
          this.onFlagEvent?.('return', f.team, 'AUTO-RETURN', f.team, false);
          continue;
        }
      }

      // Check pickup (enemy) or instant return (friendly touching dropped flag)
      for (let i = 0; i < actors.length; i++) {
        const a = actors[i];
        if (!a.alive) continue;
        const dx = a.position.x - f.pos.x;
        const dz = a.position.z - f.pos.z;
        if (dx * dx + dz * dz > 2.9 * 2.9 || Math.abs(a.position.y - f.pos.y) > 2.6) continue;

        if (a.team === f.team && f.state === 'dropped') {
          // Friendly returns dropped flag immediately!
          f.state = 'home';
          f.pos.copy(f.basePos);
          f.flagGroup.position.copy(f.basePos);
          f.flagGroup.scale.setScalar(1);
          this.onFlagEvent?.('return', f.team, a.name, a.team, Boolean(a.isLocalPlayer));
          break;
        } else if (a.team !== f.team && !this.getCarriedFlagBy(a.id)) {
          // Enemy steals flag!
          f.state = 'carried';
          f.carrierId = a.id;
          f.carrierTeam = a.team;
          f.carrierName = a.name;
          this.onFlagEvent?.('pickup', f.team, a.name, a.team, Boolean(a.isLocalPlayer));
          break;
        }
      }
    }
  }

  public getHudSnapshots(): FlagHudSnapshot[] {
    const out: FlagHudSnapshot[] = [];
    for (const f of this.flags.values()) {
      out.push({
        team: f.team,
        state: f.state,
        carrierName: f.carrierName,
        x: f.pos.x,
        z: f.pos.z,
        baseX: f.basePos.x,
        baseZ: f.basePos.z,
      });
    }
    return out;
  }
}
