import * as THREE from 'three';
import { PowerConfig, PowerId } from '../types';
import { BasePower, PowerRuntimeContext } from './PowerBase';

export class FlightPower extends BasePower {
  public readonly config: PowerConfig = {
    id: 'flight',
    name: 'Jet-Boost Flight',
    shortName: 'JET-BOOST',
    description: 'Hold [SPACE] for vertical jetpack thrust to scale rooftops & flank over buildings.',
    color: 0x38bdf8,
    hexColor: '#38bdf8',
    duration: 9.5,
    cooldown: 3.5,
    respawnTime: 22,
  };

  public onActivate(ctx: PowerRuntimeContext): void {
    ctx.player.flightEnabled = true;
    // Give initial boost hop off the ground
    if (ctx.player.grounded) {
      ctx.player.velocity.y = 7.5;
      ctx.player.grounded = false;
    }
    ctx.onStatusEffectChange('flight', true);
  }

  public onUpdate(_dt: number, _remaining: number, ctx: PowerRuntimeContext): void {
    ctx.sound.setJetpackThrust(ctx.player.isThrustingFlight);
  }

  public onDeactivate(ctx: PowerRuntimeContext): void {
    ctx.player.flightEnabled = false;
    ctx.player.isThrustingFlight = false;
    ctx.sound.setJetpackThrust(false);
    ctx.onStatusEffectChange('flight', false);
  }
}

export class SpeedPower extends BasePower {
  public readonly config: PowerConfig = {
    id: 'speed',
    name: 'Enhanced Speed',
    shortName: 'OVERDRIVE',
    description: 'Tactical sprint overdrive (+65% speed) with dynamic FOV boost for rapid flanks.',
    color: 0xf59e0b,
    hexColor: '#f59e0b',
    duration: 10.0,
    cooldown: 3.0,
    respawnTime: 20,
  };

  public onActivate(ctx: PowerRuntimeContext): void {
    ctx.player.speedMultiplier = 1.65;
    ctx.onStatusEffectChange('speed', true);
  }

  public onDeactivate(ctx: PowerRuntimeContext): void {
    ctx.player.speedMultiplier = 1.0;
    ctx.onStatusEffectChange('speed', false);
  }
}

export class ShieldPower extends BasePower {
  public readonly config: PowerConfig = {
    id: 'shield',
    name: 'Power Shield',
    shortName: 'AEGIS SHIELD',
    description: 'Deploys +120 energy overshield that deflects incoming gunfire with hit ripples.',
    color: 0x22d3ee,
    hexColor: '#22d3ee',
    duration: 12.0,
    cooldown: 4.0,
    respawnTime: 24,
  };

  public onActivate(ctx: PowerRuntimeContext): void {
    ctx.player.shield = ctx.player.maxShield;
    ctx.onStatusEffectChange('shield', true);
  }

  public onUpdate(_dt: number, _remaining: number, ctx: PowerRuntimeContext): void {
    // Keep HUD glow synced while shield remains > 0
    if (ctx.player.shield <= 0) {
      ctx.onStatusEffectChange('shield', false);
    }
  }

  public onDeactivate(ctx: PowerRuntimeContext): void {
    ctx.player.shield = 0;
    ctx.onStatusEffectChange('shield', false);
  }
}

export class HoloClonePower extends BasePower {
  public readonly config: PowerConfig = {
    id: 'holoclone',
    name: 'Holo-Clone Decoy',
    shortName: 'HOLO-CLONE',
    description: 'Deploys a moving holographic decoy that advances forward to bait enemy fire.',
    color: 0xa855f7,
    hexColor: '#a855f7',
    duration: 11.0,
    cooldown: 3.0,
    respawnTime: 20,
  };

  public onActivate(ctx: PowerRuntimeContext): void {
    const fwd = new THREE.Vector3(-Math.sin(ctx.player.yaw), 0, -Math.cos(ctx.player.yaw)).normalize();
    const spawnPos = ctx.player.position.clone().addScaledVector(fwd, 1.35);
    ctx.spawnHoloClone(spawnPos, ctx.player.yaw, fwd, this.config.duration);
    ctx.onStatusEffectChange('holoclone', true);
  }

  public onDeactivate(ctx: PowerRuntimeContext): void {
    ctx.onStatusEffectChange('holoclone', false);
  }
}

export class ReconScanPower extends BasePower {
  public readonly config: PowerConfig = {
    id: 'recon',
    name: 'Tactical Recon Pulse',
    shortName: 'RECON SCAN',
    description: 'Emits a thermal sonar wave highlighting enemy positions through building walls.',
    color: 0xef4444,
    hexColor: '#ef4444',
    duration: 9.0,
    cooldown: 4.0,
    respawnTime: 22,
  };

  public onActivate(ctx: PowerRuntimeContext): void {
    const origin = ctx.player.getEyePosition();
    ctx.triggerReconPulse(origin, this.config.duration);
    ctx.onStatusEffectChange('recon', true);
  }

  public onDeactivate(ctx: PowerRuntimeContext): void {
    ctx.onStatusEffectChange('recon', false);
  }
}

export class StealthPower extends BasePower {
  public readonly config: PowerConfig = {
    id: 'stealth',
    name: 'Active Camo Stealth',
    shortName: 'OPTICAL CAMO',
    description: 'Renders you semi-transparent with dampened footsteps for stealth breaches.',
    color: 0x10b981,
    hexColor: '#10b981',
    duration: 10.5,
    cooldown: 3.5,
    respawnTime: 22,
  };

  public onActivate(ctx: PowerRuntimeContext): void {
    ctx.player.stealthActive = true;
    ctx.weapons.setStealthVisual(true);
    ctx.onStatusEffectChange('stealth', true);
  }

  public onDeactivate(ctx: PowerRuntimeContext): void {
    ctx.player.stealthActive = false;
    ctx.weapons.setStealthVisual(false);
    ctx.onStatusEffectChange('stealth', false);
  }
}

/**
 * Extensible modular Power Registry — add new abilities here to plug them into the entire game.
 */
export class PowerRegistry {
  private static instances = new Map<PowerId, BasePower>([
    ['flight', new FlightPower()],
    ['speed', new SpeedPower()],
    ['shield', new ShieldPower()],
    ['holoclone', new HoloClonePower()],
    ['recon', new ReconScanPower()],
    ['stealth', new StealthPower()],
  ]);

  public static register(power: BasePower): void {
    this.instances.set(power.config.id, power);
  }

  public static get(id: PowerId): BasePower {
    const p = this.instances.get(id);
    if (!p) throw new Error(`Unknown power id: ${id}`);
    return p;
  }

  public static getConfig(id: PowerId): PowerConfig {
    return this.get(id).config;
  }

  public static allConfigs(): PowerConfig[] {
    return Array.from(this.instances.values()).map((p) => p.config);
  }
}
