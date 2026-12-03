import * as THREE from 'three';
import { SurfaceType } from '../types';
import { CollisionWorld } from '../world/CollisionWorld';

export interface TouchInputState {
  moveX: number; // -1..1
  moveY: number; // -1..1 (forward positive)
  sprint: boolean;
  fire: boolean;
  ads: boolean;
  jump: boolean;
  crouchToggle: boolean;
  reload: boolean;
  usePower: boolean;
  melee: boolean;
}

export class PlayerController {
  public readonly position = new THREE.Vector3(0, 0.35, 36); // feet position
  public readonly velocity = new THREE.Vector3();
  public yaw = 0; // radians (0 = -Z)
  public pitch = 0; // radians

  public readonly radius = 0.44;
  public readonly standHeight = 1.78;
  public readonly crouchHeight = 1.18;
  public currentEyeHeight = 1.64;

  public grounded = false;
  public crouching = false;
  public sprinting = false;
  public currentSurface: SurfaceType = 'asphalt';
  public currentZoneName = 'CENTRAL PLAZA';
  public indoors = false;

  // Vitals
  public health = 100;
  public readonly maxHealth = 100;
  public armor = 50;
  public readonly maxArmor = 50;
  public shield = 0;
  public readonly maxShield = 120;
  public alive = true;
  public respawnTimer = 0;
  public spawnProtection = 0;
  private outOfCombatTimer = 0;

  // Power modifiers controlled by PowerManager
  public speedMultiplier = 1.0;
  public flightEnabled = false;
  public isThrustingFlight = false;
  public stealthActive = false;

  // Input states
  private keys = new Set<string>();
  public mouseFireDown = false;
  public mouseAdsDown = false;
  public pointerLocked = false;
  public mouseSensitivity = 0.0021;
  public touchControlsVisible = false;

  public readonly touch: TouchInputState = {
    moveX: 0,
    moveY: 0,
    sprint: false,
    fire: false,
    ads: false,
    jump: false,
    crouchToggle: false,
    reload: false,
    usePower: false,
    melee: false,
  };

  /** Continuous inputs streamed from a USB-cable / LAN paired Phone Controller */
  public readonly phone: {
    active: boolean;
    moveX: number;
    moveY: number;
    sprint: boolean;
    fire: boolean;
    ads: boolean;
    jump: boolean;
  } = {
    active: false,
    moveX: 0,
    moveY: 0,
    sprint: false,
    fire: false,
    ads: false,
    jump: false,
  };

  private gpPrevButtons: boolean[] = [];

  // Callbacks
  public onLookDelta?: (dx: number, dy: number) => void;
  public onFootstep?: (surface: SurfaceType, sprinting: boolean) => void;
  public onWeaponSlot?: (slot: number) => void;
  public onWeaponCycle?: (dir: 1 | -1) => void;
  public onReloadRequest?: () => void;
  public onPowerActivate?: () => void;
  public onMeleeRequest?: () => void;
  public onToggleScoreboard?: (show: boolean) => void;
  public onPauseToggle?: () => void;
  public onTogglePerf?: () => void;
  public onShieldHit?: () => void;
  public onDamageTaken?: (fromDirAngle: number, amount: number, shieldAbsorbed: boolean) => void;
  public onDeath?: (killerName: string, weaponName: string) => void;

  private footstepAccum = 0;
  private canvas: HTMLCanvasElement;
  public playing = false;
  public loadoutPickerOpen = false;
  public currentZoomScale = 1.0; // Scales look sensitivity smoothly when scoped (6x Sniper / 3.5x DMR)

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.playing) return;
      if (e.code === 'Tab') {
        e.preventDefault();
        this.onToggleScoreboard?.(true);
        return;
      }
      if (e.code === 'F3') {
        e.preventDefault();
        this.onTogglePerf?.();
        return;
      }
      if (e.code === 'Escape') {
        this.onPauseToggle?.();
        return;
      }

      if (e.repeat) return;
      if (this.loadoutPickerOpen) return;
      this.keys.add(e.code);

      if (e.code === 'Digit1') this.onWeaponSlot?.(1);
      else if (e.code === 'Digit2') this.onWeaponSlot?.(2);
      else if (e.code === 'KeyR') this.onReloadRequest?.();
      else if (e.code === 'KeyE' || e.code === 'KeyQ' || e.code === 'KeyF') this.onPowerActivate?.();
      else if (e.code === 'KeyV') this.onMeleeRequest?.();
      else if (e.code === 'KeyC') this.crouching = !this.crouching;
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') {
        this.onToggleScoreboard?.(false);
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked || !this.playing || !this.alive || this.loadoutPickerOpen) return;
      const sens = this.mouseSensitivity * this.currentZoomScale;
      this.yaw -= e.movementX * sens;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * sens, -1.48, 1.48);
      this.onLookDelta?.(e.movementX, e.movementY);
    });

    window.addEventListener('mousedown', (e) => {
      if (!this.playing || this.loadoutPickerOpen) return;
      if (!this.pointerLocked && !this.touchControlsVisible && e.target === this.canvas) {
        this.requestPointerLock();
      }
      if (!this.pointerLocked) return;
      if (e.button === 0) this.mouseFireDown = true;
      if (e.button === 2) this.mouseAdsDown = true;
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouseFireDown = false;
      if (e.button === 2) this.mouseAdsDown = false;
    });

    window.addEventListener('wheel', (e) => {
      if (!this.pointerLocked || !this.playing) return;
      if (Math.abs(e.deltaY) > 4) {
        this.onWeaponCycle?.(e.deltaY > 0 ? 1 : -1);
      }
    });

    window.addEventListener('contextmenu', (e) => {
      if (this.playing) e.preventDefault();
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) {
        this.mouseFireDown = false;
        this.mouseAdsDown = false;
        this.keys.clear();
      }
    });
  }

  public requestPointerLock(): void {
    if (this.touchControlsVisible) return;
    if (document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
      try {
        const res = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Gracefully ignore pointer lock rejection in embedded/sandboxed frames
          });
        }
      } catch {
        // ignore pointer lock rejections on unsupported browsers
      }
    }
  }

  public exitPointerLock(): void {
    if (document.pointerLockElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  public applyTouchLook(dx: number, dy: number): void {
    if (!this.playing || !this.alive || this.loadoutPickerOpen) return;
    const sens = this.mouseSensitivity * 1.45 * this.currentZoomScale;
    this.yaw -= dx * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * sens, -1.48, 1.48);
    this.onLookDelta?.(dx, dy);
  }

  public applyRecoil(pitchKick: number, yawKick: number): void {
    this.pitch = THREE.MathUtils.clamp(this.pitch + pitchKick, -1.48, 1.48);
    this.yaw += (Math.random() - 0.5) * 2 * yawKick;
  }

  public isFireHeld(): boolean {
    return this.alive && this.playing && !this.loadoutPickerOpen && (this.mouseFireDown || this.touch.fire || this.phone.fire);
  }

  public isAdsHeld(): boolean {
    return this.alive && this.playing && !this.loadoutPickerOpen && (this.mouseAdsDown || this.touch.ads || this.phone.ads);
  }

  /** Optional native USB/Bluetooth HID Gamepad API support alongside Phone USB Pad */
  private pollHardwareGamepad(dt: number): { mx: number; my: number; sprint: boolean; jump: boolean } {
    if (typeof navigator.getGamepads !== 'function') {
      return { mx: 0, my: 0, sprint: false, jump: false };
    }
    const pads = navigator.getGamepads();
    const gp = pads?.[0];
    if (!gp || !gp.connected) return { mx: 0, my: 0, sprint: false, jump: false };

    const dz = (v: number) => (Math.abs(v) > 0.16 ? v : 0);
    const mx = dz(gp.axes[0] || 0);
    const my = -dz(gp.axes[1] || 0);
    const rx = dz(gp.axes[2] || 0);
    const ry = dz(gp.axes[3] || 0);
    if (rx !== 0 || ry !== 0) {
      this.applyTouchLook(rx * dt * 760, ry * dt * 560);
    }

    const pressed = (idx: number) => Boolean(gp.buttons[idx]?.pressed);
    const edge = (idx: number) => {
      const now = pressed(idx);
      const prev = this.gpPrevButtons[idx] || false;
      this.gpPrevButtons[idx] = now;
      return now && !prev;
    };

    if (pressed(7)) this.mouseFireDown = true;
    else if (this.gpPrevButtons[7]) this.mouseFireDown = false;
    this.gpPrevButtons[7] = pressed(7);

    if (pressed(6)) this.mouseAdsDown = true;
    else if (this.gpPrevButtons[6]) this.mouseAdsDown = false;
    this.gpPrevButtons[6] = pressed(6);

    if (edge(2)) this.onReloadRequest?.();
    if (edge(3)) this.onWeaponCycle?.(1);
    if (edge(1)) this.crouching = !this.crouching;
    if (edge(4) || edge(5)) this.onPowerActivate?.();

    return {
      mx,
      my,
      sprint: pressed(10) || (my > 0.85),
      jump: pressed(0),
    };
  }

  public spawnAt(point: THREE.Vector3, lookAtCenter = true): void {
    this.position.copy(point);
    this.velocity.set(0, 0, 0);
    this.health = this.maxHealth;
    this.armor = this.maxArmor;
    this.shield = 0;
    this.alive = true;
    this.respawnTimer = 0;
    this.spawnProtection = 2.0;
    this.crouching = false;
    this.grounded = false;
    this.outOfCombatTimer = 0;
    if (lookAtCenter) {
      // Forward vector is (-sin(yaw), -cos(yaw)), so yaw = atan2(x, z) faces directly toward origin (0,0)
      this.yaw = Math.atan2(point.x, point.z);
      this.pitch = 0;
    }
  }

  public takeDamage(
    amount: number,
    sourcePos: THREE.Vector3 | null,
    killerName: string,
    weaponName: string
  ): boolean {
    if (!this.alive || this.spawnProtection > 0) return false;

    this.outOfCombatTimer = 0;
    let remaining = amount;
    let shieldAbsorbed = false;

    // Power Shield absorbs 100% of incoming gunfire first!
    if (this.shield > 0) {
      shieldAbsorbed = true;
      const absorbed = Math.min(this.shield, remaining);
      this.shield -= absorbed;
      remaining -= absorbed;
      this.onShieldHit?.();
    }

    // Tactical Armor absorbs 45% of remaining damage
    if (remaining > 0 && this.armor > 0) {
      const armorDmg = Math.min(this.armor, remaining * 0.45);
      this.armor -= armorDmg;
      remaining -= armorDmg;
    }

    if (remaining > 0) {
      this.health = Math.max(0, this.health - remaining);
    }

    // Compute relative direction angle for directional hit indicator HUD
    let relAngle = 0;
    if (sourcePos) {
      const dx = sourcePos.x - this.position.x;
      const dz = sourcePos.z - this.position.z;
      const worldAngle = Math.atan2(dx, dz);
      // Player forward is (-sin(yaw), -cos(yaw)) -> angle = yaw + PI
      relAngle = worldAngle - (this.yaw + Math.PI);
    }
    this.onDamageTaken?.(relAngle, amount, shieldAbsorbed);

    if (this.health <= 0) {
      this.alive = false;
      this.respawnTimer = 3.5;
      this.mouseFireDown = false;
      this.mouseAdsDown = false;
      this.isThrustingFlight = false;
      this.onDeath?.(killerName, weaponName);
      return true;
    }
    return false;
  }

  public getEyePosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.position.x, this.position.y + this.currentEyeHeight, this.position.z);
  }

  public getForwardVector(out = new THREE.Vector3()): THREE.Vector3 {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp).normalize();
  }

  public update(
    dt: number,
    collision: CollisionWorld,
    camera: THREE.PerspectiveCamera,
    weaponSpeedMult: number,
    adsAmount: number,
    adsFov: number
  ): { horizontalSpeed: number } {
    if (this.spawnProtection > 0) this.spawnProtection = Math.max(0, this.spawnProtection - dt);

    if (!this.alive) {
      this.respawnTimer = Math.max(0, this.respawnTimer - dt);
      // Slight death cam tilt
      camera.position.set(this.position.x, this.position.y + 0.45, this.position.z);
      camera.rotation.order = 'YXZ';
      camera.rotation.set(-0.35, this.yaw, 0.35);
      return { horizontalSpeed: 0 };
    }

    // Slow out-of-combat armor/health tactical recovery
    this.outOfCombatTimer += dt;
    if (this.outOfCombatTimer > 6.5) {
      if (this.health < this.maxHealth) {
        this.health = Math.min(this.maxHealth, this.health + 8 * dt);
      } else if (this.armor < this.maxArmor) {
        this.armor = Math.min(this.maxArmor, this.armor + 6 * dt);
      }
    }

    // Movement input (Keyboard + Mobile Touch + USB Phone Controller + Hardware Gamepad)
    const gp = this.pollHardwareGamepad(dt);
    let moveForward = 0;
    let moveRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveRight -= 1;

    moveForward += this.touch.moveY + this.phone.moveY + gp.my;
    moveRight += this.touch.moveX + this.phone.moveX + gp.mx;

    const inputLen = Math.hypot(moveForward, moveRight);
    if (inputLen > 1) {
      moveForward /= inputLen;
      moveRight /= inputLen;
    }

    const crouchHeld = this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.crouching;
    const wantSprint =
      (this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        this.touch.sprint ||
        this.phone.sprint ||
        gp.sprint) &&
      moveForward > 0.25 &&
      !crouchHeld &&
      adsAmount < 0.25;
    this.sprinting = wantSprint;

    const baseSpeed = crouchHeld
      ? 3.1
      : wantSprint
        ? 8.2
        : 5.5;
    const adsPenalty = THREE.MathUtils.lerp(1.0, 0.65, adsAmount);
    const targetSpeed = baseSpeed * weaponSpeedMult * this.speedMultiplier * adsPenalty;

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const wishX = (fwdX * moveForward + rightX * moveRight) * targetSpeed;
    const wishZ = (fwdZ * moveForward + rightZ * moveRight) * targetSpeed;

    const accel = this.grounded ? 14 : this.flightEnabled ? 9 : 4.2;
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishX, Math.min(1, dt * accel));
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishZ, Math.min(1, dt * accel));

    // Jump & Jet-Boost Flight
    const jumpHeld = this.keys.has('Space') || this.touch.jump || this.phone.jump || gp.jump;
    if (this.flightEnabled && jumpHeld) {
      // Smooth tactical jetpack vertical thrust (reaches 4-story rooftops easily!)
      this.velocity.y = THREE.MathUtils.lerp(this.velocity.y, 10.5, Math.min(1, dt * 8.5));
      this.grounded = false;
      this.isThrustingFlight = true;
    } else {
      this.isThrustingFlight = false;
      if (jumpHeld && this.grounded) {
        this.velocity.y = 7.4;
        this.grounded = false;
      }
      // Gravity (softer fall glide while flight power is active!)
      const gravity = this.flightEnabled && this.velocity.y < 0 ? 7.5 : 20.5;
      this.velocity.y = Math.max(-28, this.velocity.y - gravity * dt);
    }

    // Ceiling cap (so jet-boost doesn't fly out of skybox)
    if (this.position.y > 54 && this.velocity.y > 0) {
      this.velocity.y = 0;
    }

    const colHeight = crouchHeld ? this.crouchHeight : this.standHeight;
    const res = collision.resolveMovement(
      this.position,
      this.velocity,
      dt,
      this.radius,
      colHeight,
      this.grounded
    );
    this.grounded = res.grounded;
    this.currentSurface = res.surface;

    // Indoor acoustic / tactical zone lookup
    const zone = collision.getIndoorZoneAt(this.position.x, this.position.y + 1.0, this.position.z);
    this.indoors = zone !== null;
    if (zone) {
      this.currentZoneName = zone.name;
    } else if (this.position.y > 6.5 && Math.abs(this.position.z + 52) < 9.5) {
      this.currentZoneName = 'HIGHWAY OVERPASS';
    } else if (this.position.y > 7.5) {
      this.currentZoneName = 'METRO ROOFTOP';
    } else if (Math.abs(this.position.x) < 46 && Math.abs(this.position.z) < 46) {
      this.currentZoneName = 'CENTRAL PLAZA';
    } else {
      const ns = this.position.z < -46 ? 'NORTH' : this.position.z > 46 ? 'SOUTH' : '';
      const ew = this.position.x < -46 ? 'WEST' : this.position.x > 46 ? 'EAST' : '';
      this.currentZoneName = `${ns} ${ew} DISTRICT`.trim() || 'METRO AVENUE';
    }

    // Smooth crouch eye height & subtle head bob
    const targetEye = crouchHeld ? 1.08 : 1.64;
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, targetEye, Math.min(1, dt * 12));

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.grounded && horizSpeed > 1.2) {
      const stride = this.sprinting ? 2.55 : crouchHeld ? 1.7 : 2.1;
      this.footstepAccum += horizSpeed * dt;
      if (this.footstepAccum >= stride) {
        this.footstepAccum = 0;
        this.onFootstep?.(this.currentSurface, this.sprinting);
      }
    }

    // Update FPS camera transform & dynamic FOV (ADS zoom + Speed power FOV shift!)
    const speedFovBoost = this.speedMultiplier > 1.1 ? (this.sprinting ? 13 : 7) : this.sprinting ? 4 : 0;
    const baseFov = 75 + speedFovBoost;
    const targetFov = THREE.MathUtils.lerp(baseFov, adsFov, adsAmount);
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 12));
      camera.updateProjectionMatrix();
    }
    this.currentZoomScale = THREE.MathUtils.clamp(camera.fov / 75, 0.24, 1.0);

    camera.position.set(
      this.position.x,
      this.position.y + this.currentEyeHeight,
      this.position.z
    );
    camera.rotation.order = 'YXZ';
    camera.rotation.set(this.pitch, this.yaw, 0);

    return { horizontalSpeed: horizSpeed };
  }
}
