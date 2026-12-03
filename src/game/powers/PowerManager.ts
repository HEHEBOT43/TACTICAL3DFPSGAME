import * as THREE from 'three';
import { PowerConfig, PowerId, PowerSpawnPoint } from '../types';
import { CollisionWorld } from '../world/CollisionWorld';
import { CharacterMesh } from '../entities/CharacterMesh';
import { BasePower, PowerRuntimeContext } from './PowerBase';
import { PowerRegistry } from './Powers';

export interface WorldPowerPickup {
  spawn: PowerSpawnPoint;
  available: boolean;
  respawnTimer: number;
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  ringMesh: THREE.Mesh;
  beamMesh: THREE.Mesh;
}

export interface ActiveHoloClone {
  id: string;
  ownerId: string;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  dirX: number;
  dirZ: number;
  health: number;
  remaining: number;
  mesh: CharacterMesh;
}

export interface PowerHudSnapshot {
  equippedPower: PowerConfig | null;
  activePower: PowerConfig | null;
  activeRemaining: number;
  activeDuration: number;
  cooldownRemaining: number;
  cooldownTotal: number;
  reconActive: boolean;
}

export class PowerManager {
  public readonly pickups: WorldPowerPickup[] = [];
  public readonly holoClones: ActiveHoloClone[] = [];
  private scene: THREE.Scene;

  public equippedPowerId: PowerId | null = 'flight'; // Give starter Jet-Boost on match start for immediate verticality!
  private activePowerInstance: BasePower | null = null;
  public activePowerId: PowerId | null = null;
  private activeTimer = 0;
  private cooldownTimer = 0;
  private cooldownTotal = 3.0;

  // Recon sonar expanding 3D sphere wave
  public reconRemaining = 0;
  private reconWaveMesh: THREE.Mesh;
  private reconWaveMat: THREE.MeshBasicMaterial;
  private reconWaveRadius = 0;
  private reconWaveActive = false;

  public onPowerCollected?: (spawnId: string, power: PowerConfig) => void;
  public onPowerActivated?: (power: PowerConfig) => void;
  public onHoloDestroyed?: (pos: THREE.Vector3) => void;

  constructor(scene: THREE.Scene, spawns: PowerSpawnPoint[]) {
    this.scene = scene;

    // Build glowing 3D power pedestals across rooftops, interiors, plaza & overpass
    for (const sp of spawns) {
      this.pickups.push(this.createPickupPedestal(sp));
    }

    // Expanding 3D sonar pulse wave sphere for Enemy Detection / Recon Scan
    this.reconWaveMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.3,
      wireframe: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.reconWaveMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), this.reconWaveMat);
    this.reconWaveMesh.visible = false;
    this.scene.add(this.reconWaveMesh);
  }

  private createPickupPedestal(spawn: PowerSpawnPoint): WorldPowerPickup {
    const cfg = PowerRegistry.getConfig(spawn.powerId);
    const group = new THREE.Group();
    group.position.set(spawn.x, spawn.y + 0.04, spawn.z);

    // Tactical base pad
    const pad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.92, 1.05, 0.12, 8),
      new THREE.MeshStandardMaterial({ color: 0x1e252e, roughness: 0.5, metalness: 0.7 })
    );
    group.add(pad);

    // Glowing ring around pad
    const ringMat = new THREE.MeshBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.96, 16), ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.08;
    group.add(ringMesh);

    // Distinct floating geometric core per power
    let coreGeo: THREE.BufferGeometry;
    switch (spawn.powerId) {
      case 'flight':
        coreGeo = new THREE.ConeGeometry(0.36, 0.72, 6);
        break;
      case 'speed':
        coreGeo = new THREE.OctahedronGeometry(0.4, 0);
        break;
      case 'shield':
        coreGeo = new THREE.IcosahedronGeometry(0.4, 0);
        break;
      case 'holoclone':
        coreGeo = new THREE.TorusGeometry(0.32, 0.11, 8, 16);
        break;
      case 'recon':
        coreGeo = new THREE.DodecahedronGeometry(0.38, 0);
        break;
      case 'stealth':
      default:
        coreGeo = new THREE.BoxGeometry(0.48, 0.48, 0.48);
        break;
    }

    const coreMat = new THREE.MeshStandardMaterial({
      color: cfg.color,
      emissive: cfg.color,
      emissiveIntensity: 1.8,
      roughness: 0.2,
      metalness: 0.3,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.y = 1.15;
    group.add(coreMesh);

    // Vertical holographic light beacon so powers stand out on rooftops & hallways
    const beamMat = new THREE.MeshBasicMaterial({
      color: cfg.color,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beamMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.65, 5.2, 8, 1, true), beamMat);
    beamMesh.position.y = 2.6;
    group.add(beamMesh);

    this.scene.add(group);
    return {
      spawn,
      available: true,
      respawnTimer: 0,
      group,
      coreMesh,
      ringMesh,
      beamMesh,
    };
  }

  public tryActivateEquipped(ctx: PowerRuntimeContext): PowerId | null {
    if (!ctx.player.alive) return null;
    if (!this.equippedPowerId) return null;
    if (this.activePowerInstance || this.cooldownTimer > 0) return null;

    const power = PowerRegistry.get(this.equippedPowerId);
    this.activePowerInstance = power;
    this.activePowerId = power.config.id;
    this.activeTimer = power.config.duration;
    this.cooldownTotal = power.config.cooldown;
    // Keep equipped slot empty after activating (collect another module from the city!)
    this.equippedPowerId = null;

    power.onActivate(ctx);
    ctx.sound.playPowerActivate(power.config.id);
    this.onPowerActivated?.(power.config);
    return power.config.id;
  }

  public forceClearActive(ctx: PowerRuntimeContext): void {
    if (this.activePowerInstance) {
      this.activePowerInstance.onDeactivate(ctx);
      this.activePowerInstance = null;
      this.activePowerId = null;
      this.activeTimer = 0;
    }
    this.reconRemaining = 0;
  }

  public markPickupConsumed(spawnId: string): void {
    const p = this.pickups.find((x) => x.spawn.id === spawnId);
    if (!p || !p.available) return;
    const cfg = PowerRegistry.getConfig(p.spawn.powerId);
    p.available = false;
    p.respawnTimer = cfg.respawnTime;
    p.coreMesh.visible = false;
    p.beamMesh.visible = false;
    (p.ringMesh.material as THREE.MeshBasicMaterial).opacity = 0.2;
  }

  public spawnHoloCloneEntity(
    cloneId: string,
    ownerId: string,
    origin: THREE.Vector3,
    yaw: number,
    dirX: number,
    dirZ: number,
    duration: number
  ): ActiveHoloClone {
    const mesh = new CharacterMesh({ accentColor: 0x38bdf8, isHoloClone: true });
    mesh.root.position.copy(origin);
    mesh.root.rotation.y = yaw;
    this.scene.add(mesh.root);

    const clone: ActiveHoloClone = {
      id: cloneId,
      ownerId,
      position: origin.clone(),
      velocity: new THREE.Vector3(dirX * 5.2, 0, dirZ * 5.2),
      yaw,
      dirX,
      dirZ,
      health: 55,
      remaining: duration,
      mesh,
    };
    this.holoClones.push(clone);
    return clone;
  }

  public damageHoloClone(cloneId: string, amount: number): boolean {
    const idx = this.holoClones.findIndex((c) => c.id === cloneId);
    if (idx < 0) return false;
    const c = this.holoClones[idx];
    c.health -= amount;
    if (c.health <= 0) {
      this.destroyHoloCloneAt(idx);
      return true;
    }
    return false;
  }

  private destroyHoloCloneAt(idx: number): void {
    const c = this.holoClones[idx];
    this.scene.remove(c.mesh.root);
    this.onHoloDestroyed?.(c.position.clone().add(new THREE.Vector3(0, 1.0, 0)));
    this.holoClones.splice(idx, 1);
  }

  public triggerReconWave(origin: THREE.Vector3, duration: number): void {
    this.reconRemaining = Math.max(this.reconRemaining, duration);
    this.reconWaveActive = true;
    this.reconWaveRadius = 1.5;
    this.reconWaveMesh.position.copy(origin);
    this.reconWaveMesh.scale.setScalar(1.5);
    this.reconWaveMesh.visible = true;
    this.reconWaveMat.opacity = 0.36;
  }

  public update(dt: number, ctx: PowerRuntimeContext, collision: CollisionWorld): void {
    const time = performance.now() * 0.001;

    // 1. Update world pickups (distance culling, bob/rotate, respawn timers, local player collection)
    const px = ctx.player.position.x;
    const py = ctx.player.position.y;
    const pz = ctx.player.position.z;
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      const dx = px - p.spawn.x;
      const dy = py - p.spawn.y;
      const dz = pz - p.spawn.z;
      const distSq = dx * dx + dz * dz;

      // Distance cull far power pedestals to keep draw calls minimal across the 532m city
      p.group.visible = distSq < 155 * 155;

      if (!p.available) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.available = true;
          p.coreMesh.visible = true;
          p.beamMesh.visible = true;
          (p.ringMesh.material as THREE.MeshBasicMaterial).opacity = 0.85;
        }
        continue;
      }

      if (p.group.visible) {
        p.coreMesh.rotation.y = time * 1.9 + i;
        p.coreMesh.rotation.x = Math.sin(time * 1.3 + i) * 0.35;
        p.coreMesh.position.y = 1.15 + Math.sin(time * 2.8 + i) * 0.16;
      }

      // Check local player collection
      if (ctx.player.alive) {
        if (distSq < 2.2 * 2.2 && Math.abs(dy) < 2.2) {
          // Only collect if not already carrying this exact same power
          if (this.equippedPowerId !== p.spawn.powerId) {
            const cfg = PowerRegistry.getConfig(p.spawn.powerId);
            this.equippedPowerId = p.spawn.powerId;
            this.markPickupConsumed(p.spawn.id);
            ctx.sound.playPowerPickup();
            this.onPowerCollected?.(p.spawn.id, cfg);
          }
        }
      }
    }

    // 2. Active power duration & cooldown
    if (this.activePowerInstance) {
      this.activeTimer -= dt;
      this.activePowerInstance.onUpdate(dt, this.activeTimer, ctx);
      // Early end shield if completely depleted
      const shieldDepleted =
        this.activePowerId === 'shield' && ctx.player.shield <= 0;
      if (this.activeTimer <= 0 || !ctx.player.alive || shieldDepleted) {
        this.activePowerInstance.onDeactivate(ctx);
        this.activePowerInstance = null;
        this.activePowerId = null;
        this.activeTimer = 0;
        this.cooldownTimer = this.cooldownTotal;
      }
    } else if (this.cooldownTimer > 0) {
      this.cooldownTimer = Math.max(0, this.cooldownTimer - dt);
    }

    // 3. Recon scan sonar wave & highlight timer
    if (this.reconRemaining > 0) {
      this.reconRemaining = Math.max(0, this.reconRemaining - dt);
    }
    if (this.reconWaveActive) {
      this.reconWaveRadius += dt * 78;
      this.reconWaveMesh.scale.setScalar(this.reconWaveRadius);
      this.reconWaveMat.opacity = Math.max(0, 0.36 * (1 - this.reconWaveRadius / 135));
      if (this.reconWaveRadius >= 135) {
        this.reconWaveActive = false;
        this.reconWaveMesh.visible = false;
      }
    }

    // 4. Update active Holo-Clones (advance forward along corridors/streets, stop & hold stance on wall)
    for (let i = this.holoClones.length - 1; i >= 0; i--) {
      const c = this.holoClones[i];
      c.remaining -= dt;
      if (c.remaining <= 0) {
        this.destroyHoloCloneAt(i);
        continue;
      }

      const speed = Math.hypot(c.velocity.x, c.velocity.z);
      c.velocity.y = Math.max(-22, c.velocity.y - 20 * dt);
      const res = collision.resolveMovement(c.position, c.velocity, dt, 0.42, 1.75, true);
      if (res.hitWall) {
        // Hold tactical cover stance once reaching a wall/corner
        c.velocity.x = 0;
        c.velocity.z = 0;
      } else if (speed > 0.1) {
        c.velocity.x = c.dirX * 4.9;
        c.velocity.z = c.dirZ * 4.9;
      }

      c.mesh.root.position.copy(c.position);
      c.mesh.root.rotation.y = c.yaw;
      c.mesh.updateAnimation(dt, Math.hypot(c.velocity.x, c.velocity.z), false, 0);
    }
  }

  public getHudSnapshot(): PowerHudSnapshot {
    return {
      equippedPower: this.equippedPowerId ? PowerRegistry.getConfig(this.equippedPowerId) : null,
      activePower: this.activePowerId ? PowerRegistry.getConfig(this.activePowerId) : null,
      activeRemaining: this.activeTimer,
      activeDuration: this.activePowerInstance ? this.activePowerInstance.config.duration : 1,
      cooldownRemaining: this.cooldownTimer,
      cooldownTotal: this.cooldownTotal,
      reconActive: this.reconRemaining > 0,
    };
  }
}
