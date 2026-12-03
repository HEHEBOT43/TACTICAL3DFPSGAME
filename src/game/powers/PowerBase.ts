import * as THREE from 'three';
import { PowerConfig, PowerId } from '../types';
import { PlayerController } from '../player/PlayerController';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { SoundEngine } from '../audio/SoundEngine';

export interface PowerRuntimeContext {
  player: PlayerController;
  weapons: WeaponSystem;
  sound: SoundEngine;
  spawnHoloClone: (origin: THREE.Vector3, yaw: number, dir: THREE.Vector3, duration: number) => void;
  triggerReconPulse: (origin: THREE.Vector3, duration: number) => void;
  onStatusEffectChange: (effect: PowerId, active: boolean) => void;
}

/**
 * Extensible abstract base class for all Collectible Powers / Tactical Abilities.
 * New powers can be plugged in simply by extending BasePower and registering in PowerRegistry.
 */
export abstract class BasePower {
  public abstract readonly config: PowerConfig;

  public onActivate(_ctx: PowerRuntimeContext): void {
    // Override in concrete powers
  }

  public onUpdate(_dt: number, _remaining: number, _ctx: PowerRuntimeContext): void {
    // Override for continuous effects (e.g. jetpack thrust, shield expiry check)
  }

  public onDeactivate(_ctx: PowerRuntimeContext): void {
    // Cleanup when power expires or player dies
  }
}
