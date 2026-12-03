import * as THREE from 'three';
import { WeaponId, WeaponSpec } from '../types';
import { WEAPON_LIST, WEAPON_MAP } from './WeaponDefinitions';

export interface WeaponAmmoState {
  mag: number;
  reserve: number;
}

export interface FireShotInfo {
  weapon: WeaponSpec;
  muzzleWorldPos: THREE.Vector3;
  spread: number;
}

export class WeaponSystem {
  public readonly viewmodelRoot = new THREE.Group();
  private weaponMeshes = new Map<WeaponId, THREE.Group>();
  private muzzleTips = new Map<WeaponId, THREE.Object3D>();
  private muzzleFlashMesh: THREE.Mesh;
  private muzzleLight: THREE.PointLight;
  private allViewMaterials: THREE.MeshStandardMaterial[] = [];

  // Strict 2-weapon loadout: Slot 1 = Primary, Slot 2 = Sidearm
  public equippedPrimaryId: WeaponId = 'm4a1';
  public equippedSidearmId: WeaponId = 'p320';
  public activeSlot: 1 | 2 = 1;
  public currentWeaponId: WeaponId = 'm4a1';
  public ammo = new Map<WeaponId, WeaponAmmoState>();

  public isReloading = false;
  public reloadProgress = 0;
  private reloadTimer = 0;
  private fireCooldown = 0;
  private triggerWasDown = false;

  // ADS, Scope, Tac-Sprint & animation states
  public adsAmount = 0; // 0 = hip, 1 = full ADS
  private tacSprintAmount = 0;
  private recoilKickZ = 0;
  private recoilPitch = 0;
  private flashTimer = 0;
  private meleeTimer = 0;
  private bobPhase = 0;
  private swayX = 0;
  private swayY = 0;
  private dynamicSpreadBloom = 0;
  private stealthActive = false;

  // Exact ADS alignment: optic reticle sits at local y = +0.114, so adsPos.y = -0.114 centers it at (0, 0)!
  private readonly hipPos = new THREE.Vector3(0.24, -0.22, -0.44);
  private readonly adsPos = new THREE.Vector3(0.0, -0.114, -0.255);

  constructor(camera: THREE.PerspectiveCamera) {
    this.viewmodelRoot.name = 'WeaponViewmodelRoot';
    camera.add(this.viewmodelRoot);

    for (const spec of WEAPON_LIST) {
      this.ammo.set(spec.id, { mag: spec.magSize, reserve: spec.reserveMax });
      const { group, muzzle } = this.buildWeaponMesh(spec);
      group.visible = spec.id === this.currentWeaponId;
      this.viewmodelRoot.add(group);
      this.weaponMeshes.set(spec.id, group);
      this.muzzleTips.set(spec.id, muzzle);
    }

    const flashGeo = new THREE.OctahedronGeometry(0.095, 0);
    flashGeo.scale(1.1, 1.1, 2.5);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffdf80,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.muzzleFlashMesh = new THREE.Mesh(flashGeo, flashMat);
    this.muzzleFlashMesh.visible = false;
    this.viewmodelRoot.add(this.muzzleFlashMesh);

    this.muzzleLight = new THREE.PointLight(0xffb84d, 0, 12, 2);
    this.viewmodelRoot.add(this.muzzleLight);

    const vmFill = new THREE.PointLight(0xfff1dc, 1.0, 2.8, 1.4);
    vmFill.position.set(0.32, 0.28, 0.14);
    this.viewmodelRoot.add(vmFill);
  }

  private createMat(
    color: number,
    roughness = 0.35,
    metalness = 0.78,
    emissive = 0x000000
  ): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      emissive,
      emissiveIntensity: emissive ? 2.0 : 0,
    });
    this.allViewMaterials.push(mat);
    return mat;
  }

  private buildTacticalArms(
    parent: THREE.Group,
    leftHandZ: number,
    rightHandZ: number,
    isPistol: boolean
  ): void {
    const sleeveMat = this.createMat(0x2d352e, 0.85, 0.08);
    const gloveMat = this.createMat(0x1b1f24, 0.75, 0.18);
    const knuckleMat = this.createMat(0x363d46, 0.45, 0.55);
    const watchFaceMat = this.createMat(0x22d3ee, 0.2, 0.5, 0x0ea5e9);

    const rGlove = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.078, 0.092), gloveMat);
    rGlove.position.set(0.015, -0.075, rightHandZ);
    const rKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.022, 0.042), knuckleMat);
    rKnuckle.position.set(0.015, -0.055, rightHandZ - 0.015);
    const rArm = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.086, 0.34), sleeveMat);
    rArm.position.set(0.075, -0.175, rightHandZ + 0.16);
    rArm.rotation.set(0.46, -0.22, -0.12);
    parent.add(rGlove, rKnuckle, rArm);

    const lGlove = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.068, 0.095), gloveMat);
    lGlove.position.set(isPistol ? -0.01 : -0.015, -0.032, leftHandZ);
    const lKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.02, 0.045), knuckleMat);
    lKnuckle.position.set(isPistol ? -0.01 : -0.02, -0.025, leftHandZ - 0.01);
    const lArm = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.084, 0.38), sleeveMat);
    lArm.position.set(-0.14, -0.16, leftHandZ + 0.19);
    lArm.rotation.set(0.36, 0.52, 0.18);
    const watchBand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.026, 0.036), gloveMat);
    watchBand.position.set(-0.068, -0.082, leftHandZ + 0.075);
    watchBand.rotation.set(0.36, 0.52, 0.18);
    const watchDial = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.008, 0.024), watchFaceMat);
    watchDial.position.set(-0.062, -0.068, leftHandZ + 0.072);
    watchDial.rotation.set(0.36, 0.52, 0.18);
    parent.add(lGlove, lKnuckle, lArm, watchBand, watchDial);
  }

  private buildWeaponMesh(spec: WeaponSpec): { group: THREE.Group; muzzle: THREE.Object3D } {
    const g = new THREE.Group();
    const gunmetalMat = this.createMat(spec.viewmodelColor, 0.28, 0.86);
    const polymerMat = this.createMat(0x1b2027, 0.62, 0.25);
    const steelMat = this.createMat(0x4b5563, 0.22, 0.92);
    const tanAccMat = this.createMat(0x6e624c, 0.55, 0.22);
    const woodMat = this.createMat(0x6c462b, 0.72, 0.12);
    const accentMat = this.createMat(spec.accentColor, 0.25, 0.4, spec.accentColor);
    const redDotMat = new THREE.MeshBasicMaterial({ color: 0xff2b4a });
    const opticGlassMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.09,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const addPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      g.add(m);
      return m;
    };

    let muzzleZ = -0.58;

    if (spec.id === 'm4a1') {
      addPart(new THREE.BoxGeometry(0.056, 0.074, 0.34), gunmetalMat, 0, 0.018, -0.02);
      addPart(new THREE.BoxGeometry(0.052, 0.016, 0.58), steelMat, 0, 0.058, -0.18);
      addPart(new THREE.BoxGeometry(0.052, 0.058, 0.3), tanAccMat, 0, 0.022, -0.34);
      addPart(new THREE.CylinderGeometry(0.011, 0.011, 0.28, 10), steelMat, 0, 0.028, -0.54, Math.PI / 2);
      addPart(new THREE.CylinderGeometry(0.018, 0.016, 0.065, 10), gunmetalMat, 0, 0.028, -0.68, Math.PI / 2);
      addPart(new THREE.BoxGeometry(0.038, 0.155, 0.068), polymerMat, 0, -0.088, -0.1, 0.18);
      addPart(new THREE.BoxGeometry(0.036, 0.115, 0.048), polymerMat, 0, -0.065, 0.08, -0.25);
      addPart(new THREE.BoxGeometry(0.032, 0.072, 0.036), tanAccMat, 0, -0.028, -0.32, 0.24);
      addPart(new THREE.BoxGeometry(0.024, 0.024, 0.095), tanAccMat, 0.036, 0.034, -0.38);
      const laserMat = new THREE.MeshBasicMaterial({
        color: 0x22c55e,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      addPart(new THREE.CylinderGeometry(0.0014, 0.0014, 14, 4), laserMat, 0.038, 0.034, -7.43, Math.PI / 2);
      this.buildTacticalArms(g, -0.32, 0.08, false);
      muzzleZ = -0.71;
    } else if (spec.id === 'ak74') {
      addPart(new THREE.BoxGeometry(0.056, 0.076, 0.36), gunmetalMat, 0, 0.016, -0.02);
      addPart(new THREE.BoxGeometry(0.052, 0.056, 0.28), woodMat, 0, 0.02, -0.34);
      addPart(new THREE.CylinderGeometry(0.011, 0.011, 0.3, 10), steelMat, 0, 0.032, -0.56, Math.PI / 2);
      addPart(new THREE.CylinderGeometry(0.014, 0.014, 0.22, 8), polymerMat, 0, 0.052, -0.42, Math.PI / 2);
      // Iconic curved AK banana mag
      addPart(new THREE.BoxGeometry(0.036, 0.17, 0.068), woodMat, 0, -0.095, -0.14, 0.32);
      addPart(new THREE.BoxGeometry(0.036, 0.115, 0.048), polymerMat, 0, -0.065, 0.08, -0.25);
      this.buildTacticalArms(g, -0.32, 0.08, false);
      muzzleZ = -0.72;
    } else if (spec.id === 'mp7') {
      addPart(new THREE.BoxGeometry(0.054, 0.08, 0.34), gunmetalMat, 0, 0.018, -0.09);
      addPart(new THREE.BoxGeometry(0.052, 0.014, 0.34), steelMat, 0, 0.06, -0.09);
      addPart(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 10), steelMat, 0, 0.028, -0.31, Math.PI / 2);
      addPart(new THREE.BoxGeometry(0.036, 0.17, 0.044), polymerMat, 0, -0.09, 0.02, -0.08);
      addPart(new THREE.BoxGeometry(0.028, 0.1, 0.032), polymerMat, 0, -0.055, -0.2, 0.12);
      addPart(new THREE.BoxGeometry(0.018, 0.018, 0.11), accentMat, -0.032, 0.028, -0.15);
      this.buildTacticalArms(g, -0.2, 0.02, false);
      muzzleZ = -0.39;
    } else if (spec.id === 'm870') {
      addPart(new THREE.BoxGeometry(0.064, 0.08, 0.35), gunmetalMat, 0, 0.014, -0.03);
      addPart(new THREE.BoxGeometry(0.052, 0.012, 0.36), steelMat, 0, 0.058, -0.05);
      addPart(new THREE.CylinderGeometry(0.016, 0.016, 0.46, 10), steelMat, 0, 0.038, -0.41, Math.PI / 2);
      addPart(new THREE.CylinderGeometry(0.014, 0.014, 0.4, 10), gunmetalMat, 0, 0.008, -0.38, Math.PI / 2);
      addPart(new THREE.BoxGeometry(0.06, 0.056, 0.19), tanAccMat, 0, 0.002, -0.34);
      const shellMat = this.createMat(0xb91c1c, 0.45, 0.25);
      for (let s = 0; s < 4; s++) {
        addPart(new THREE.CylinderGeometry(0.007, 0.007, 0.052, 6), shellMat, -0.036, 0.02, -0.1 + s * 0.024);
      }
      this.buildTacticalArms(g, -0.34, 0.09, false);
      muzzleZ = -0.66;
    } else if (spec.id === 'ax50') {
      // AX-50 .50 Cal Bolt-Action Sniper Rifle
      addPart(new THREE.BoxGeometry(0.06, 0.084, 0.44), gunmetalMat, 0, 0.016, -0.06);
      addPart(new THREE.BoxGeometry(0.056, 0.054, 0.36), tanAccMat, 0, 0.016, -0.42); // Chassis shroud
      // Long heavy fluted sniper barrel + rectangular .50 cal muzzle brake
      addPart(new THREE.CylinderGeometry(0.014, 0.016, 0.56, 12), steelMat, 0, 0.028, -0.68, Math.PI / 2);
      addPart(new THREE.BoxGeometry(0.044, 0.032, 0.095), polymerMat, 0, 0.028, -0.97);
      // Folded tactical bipod legs + bolt handle + heavy box mag
      addPart(new THREE.CylinderGeometry(0.007, 0.007, 0.18, 6), steelMat, -0.038, -0.02, -0.5, Math.PI / 2);
      addPart(new THREE.CylinderGeometry(0.007, 0.007, 0.18, 6), steelMat, 0.038, -0.02, -0.5, Math.PI / 2);
      addPart(new THREE.CylinderGeometry(0.006, 0.006, 0.07, 8), steelMat, 0.045, 0.036, 0.02, 0, 0, Math.PI / 2);
      addPart(new THREE.SphereGeometry(0.013, 8, 8), polymerMat, 0.078, 0.036, 0.02);
      addPart(new THREE.BoxGeometry(0.042, 0.13, 0.09), polymerMat, 0, -0.072, -0.14);
      addPart(new THREE.BoxGeometry(0.038, 0.115, 0.048), polymerMat, 0, -0.065, 0.1, -0.22);
      // High-magnification Cylindrical Sniper Scope Tube (mounted at y = +0.114!)
      addPart(new THREE.BoxGeometry(0.028, 0.042, 0.022), steelMat, 0, 0.075, -0.02);
      addPart(new THREE.BoxGeometry(0.028, 0.042, 0.022), steelMat, 0, 0.075, -0.18);
      addPart(new THREE.CylinderGeometry(0.022, 0.022, 0.28, 16), polymerMat, 0, 0.114, -0.11, Math.PI / 2);
      addPart(new THREE.CylinderGeometry(0.032, 0.022, 0.1, 16), gunmetalMat, 0, 0.114, -0.29, Math.PI / 2);
      addPart(new THREE.CylinderGeometry(0.011, 0.011, 0.025, 10), steelMat, 0, 0.142, -0.11); // Elevation turret
      this.buildTacticalArms(g, -0.36, 0.1, false);
      muzzleZ = -1.03;
    } else if (spec.id === 'mk14') {
      // MK14-EBR Tactical Marksman Rifle
      addPart(new THREE.BoxGeometry(0.058, 0.078, 0.42), gunmetalMat, 0, 0.016, -0.05);
      addPart(new THREE.BoxGeometry(0.054, 0.054, 0.34), steelMat, 0, 0.02, -0.38);
      addPart(new THREE.CylinderGeometry(0.012, 0.013, 0.36, 10), steelMat, 0, 0.028, -0.64, Math.PI / 2);
      addPart(new THREE.BoxGeometry(0.038, 0.125, 0.078), polymerMat, 0, -0.072, -0.12);
      addPart(new THREE.BoxGeometry(0.036, 0.115, 0.048), polymerMat, 0, -0.065, 0.09, -0.24);
      // 3.5x ACOG Tactical Scope Tube
      addPart(new THREE.BoxGeometry(0.034, 0.034, 0.12), polymerMat, 0, 0.078, -0.08);
      addPart(new THREE.CylinderGeometry(0.024, 0.02, 0.2, 14), polymerMat, 0, 0.114, -0.1, Math.PI / 2);
      addPart(new THREE.BoxGeometry(0.008, 0.01, 0.08), accentMat, 0, 0.138, -0.08);
      this.buildTacticalArms(g, -0.34, 0.09, false);
      muzzleZ = -0.84;
    } else if (spec.id === 'deagle') {
      // .50 AE Desert Eagle Chrome/Steel Hand Cannon
      const chromeMat = this.createMat(0x9ca3af, 0.18, 0.94);
      addPart(new THREE.BoxGeometry(0.048, 0.064, 0.28), chromeMat, 0, 0.028, -0.1);
      addPart(new THREE.BoxGeometry(0.04, 0.022, 0.26), polymerMat, 0, 0.062, -0.1);
      addPart(new THREE.BoxGeometry(0.04, 0.12, 0.054), polymerMat, 0, -0.052, 0.01, -0.22);
      this.buildTacticalArms(g, -0.02, 0.02, true);
      muzzleZ = -0.26;
    } else if (spec.id === 'g18') {
      // G18-AUTO Machine Pistol with extended 24-rd mag
      addPart(new THREE.BoxGeometry(0.04, 0.056, 0.22), polymerMat, 0, 0.028, -0.07);
      addPart(new THREE.BoxGeometry(0.042, 0.026, 0.22), steelMat, 0, 0.048, -0.07);
      addPart(new THREE.BoxGeometry(0.032, 0.18, 0.044), polymerMat, 0, -0.085, 0.02, -0.24); // Extended stick mag
      addPart(new THREE.BoxGeometry(0.044, 0.008, 0.06), accentMat, 0, 0.058, -0.04);
      this.buildTacticalArms(g, -0.02, 0.02, true);
      muzzleZ = -0.2;
    } else {
      // P320 suppressed sidearm
      addPart(new THREE.BoxGeometry(0.042, 0.054, 0.23), gunmetalMat, 0, 0.026, -0.06);
      addPart(new THREE.BoxGeometry(0.044, 0.024, 0.22), steelMat, 0, 0.044, -0.06);
      addPart(new THREE.CylinderGeometry(0.017, 0.017, 0.2, 12), polymerMat, 0, 0.032, -0.27, Math.PI / 2);
      addPart(new THREE.BoxGeometry(0.036, 0.115, 0.048), tanAccMat, 0, -0.048, 0.01, -0.24);
      addPart(new THREE.BoxGeometry(0.044, 0.008, 0.08), accentMat, 0, 0.058, -0.04);
      this.buildTacticalArms(g, -0.02, 0.02, true);
      muzzleZ = -0.38;
    }

    // Precision Holographic Red-Dot Sight for all non-magnified weapons:
    // Reticle center sits at EXACT y = +0.114 so adsPos.y = -0.114 aligns dead-center on screen (0,0)!
    if (spec.scopeType === 'reddot') {
      const reticleY = 0.114;
      const opticZ = spec.slotType === 'sidearm' ? -0.03 : -0.01;
      const frameW = 0.062;
      const frameH = 0.044;
      const bar = 0.0042;
      // Sleek raised picatinny riser + thin open sight hood (clear unobstructed view!)
      addPart(new THREE.BoxGeometry(0.042, 0.02, 0.058), polymerMat, 0, reticleY - frameH * 0.5 - 0.012, opticZ);
      addPart(new THREE.BoxGeometry(bar, frameH, 0.032), gunmetalMat, -frameW * 0.5, reticleY, opticZ);
      addPart(new THREE.BoxGeometry(bar, frameH, 0.032), gunmetalMat, frameW * 0.5, reticleY, opticZ);
      addPart(new THREE.BoxGeometry(frameW + bar, bar, 0.032), gunmetalMat, 0, reticleY + frameH * 0.5, opticZ);
      addPart(new THREE.BoxGeometry(frameW + bar, bar, 0.032), gunmetalMat, 0, reticleY - frameH * 0.5, opticZ);
      addPart(new THREE.PlaneGeometry(frameW - bar, frameH - bar), opticGlassMat, 0, reticleY, opticZ);
      // Crisp glowing holographic ring + center red dot at EXACT (0, 0.114, opticZ)
      addPart(new THREE.RingGeometry(0.0065, 0.0082, 20), redDotMat, 0, reticleY, opticZ);
      addPart(new THREE.SphereGeometry(0.0018, 8, 8), redDotMat, 0, reticleY, opticZ);
    }

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.03, muzzleZ);
    g.add(muzzle);

    return { group: g, muzzle };
  }

  public getCurrentSpec(): WeaponSpec {
    return WEAPON_MAP[this.currentWeaponId];
  }

  public getEquippedSpecs(): [WeaponSpec, WeaponSpec] {
    return [WEAPON_MAP[this.equippedPrimaryId], WEAPON_MAP[this.equippedSidearmId]];
  }

  public getAmmoState(id: WeaponId = this.currentWeaponId): WeaponAmmoState {
    return this.ammo.get(id)!;
  }

  /** Sets the player's 2-weapon loadout (1 Primary + 1 Sidearm) on spawn/respawn */
  public setLoadout(primaryId: WeaponId, sidearmId: WeaponId): void {
    this.equippedPrimaryId = WEAPON_MAP[primaryId]?.slotType === 'primary' ? primaryId : 'm4a1';
    this.equippedSidearmId = WEAPON_MAP[sidearmId]?.slotType === 'sidearm' ? sidearmId : 'p320';
    this.resetAllAmmo();
    this.activeSlot = 1;
    this.activateWeaponId(this.equippedPrimaryId);
  }

  public resetAllAmmo(): void {
    for (const spec of WEAPON_LIST) {
      this.ammo.set(spec.id, { mag: spec.magSize, reserve: spec.reserveMax });
    }
    this.isReloading = false;
    this.reloadTimer = 0;
    this.reloadProgress = 0;
    this.fireCooldown = 0;
  }

  private activateWeaponId(id: WeaponId): boolean {
    if (!this.weaponMeshes.has(id)) return false;
    const changed = id !== this.currentWeaponId;
    this.isReloading = false;
    this.reloadTimer = 0;
    this.reloadProgress = 0;
    this.currentWeaponId = id;
    for (const [wid, mesh] of this.weaponMeshes.entries()) {
      mesh.visible = wid === id;
    }
    if (changed) this.recoilKickZ = 0.08;
    return changed;
  }

  /** Strict 2-slot weapon switching: Slot 1 = Primary, Slot 2 = Sidearm */
  public switchBySlot(slot: number): boolean {
    if (slot === 1) {
      this.activeSlot = 1;
      return this.activateWeaponId(this.equippedPrimaryId);
    }
    if (slot === 2) {
      this.activeSlot = 2;
      return this.activateWeaponId(this.equippedSidearmId);
    }
    return false;
  }

  public cycleWeapon(_dir: 1 | -1 = 1): boolean {
    return this.switchBySlot(this.activeSlot === 1 ? 2 : 1);
  }

  public startReload(): boolean {
    if (this.isReloading) return false;
    const spec = this.getCurrentSpec();
    const st = this.getAmmoState();
    if (st.mag >= spec.magSize || st.reserve <= 0) return false;
    this.isReloading = true;
    this.reloadTimer = spec.reloadTime;
    this.reloadProgress = 0;
    return true;
  }

  public triggerMelee(): boolean {
    if (this.meleeTimer > 0) return false;
    this.meleeTimer = 0.42;
    this.isReloading = false;
    this.reloadTimer = 0;
    return true;
  }

  public setStealthVisual(active: boolean): void {
    if (active === this.stealthActive) return;
    this.stealthActive = active;
    for (const mat of this.allViewMaterials) {
      mat.transparent = active;
      mat.opacity = active ? 0.24 : 1.0;
      mat.needsUpdate = true;
    }
  }

  public addLookSway(dx: number, dy: number): void {
    this.swayX = THREE.MathUtils.clamp(this.swayX - dx * 0.00018, -0.03, 0.03);
    this.swayY = THREE.MathUtils.clamp(this.swayY + dy * 0.00018, -0.025, 0.025);
  }

  /** True when looking directly through a magnified Sniper (6x) or Marksman (3.5x) full-screen scope overlay */
  public isMagnifiedScopeActive(): boolean {
    const spec = this.getCurrentSpec();
    return (spec.scopeType === 'sniper' || spec.scopeType === 'acog') && this.adsAmount > 0.72;
  }

  public getCurrentSpread(movingSpeed: number, crouching: boolean, grounded: boolean): number {
    const spec = this.getCurrentSpec();
    let spread = THREE.MathUtils.lerp(spec.hipSpread, spec.adsSpread, this.adsAmount);
    if (crouching) spread *= 0.72;
    if (!grounded) spread *= 1.85;
    spread += Math.min(movingSpeed, 10) * 0.0014 * (1 - this.adsAmount * 0.85);
    spread += this.dynamicSpreadBloom;
    return spread;
  }

  public update(
    dt: number,
    wantFire: boolean,
    wantAds: boolean,
    moveSpeed: number,
    crouching: boolean,
    grounded: boolean,
    sprinting = false,
    onReloadComplete?: () => void
  ): { fired: FireShotInfo | null; needReloadClick: boolean } {
    const spec = this.getCurrentSpec();
    const st = this.getAmmoState();

    if (this.isReloading) {
      this.reloadTimer -= dt;
      this.reloadProgress = Math.max(0, Math.min(1, 1 - this.reloadTimer / spec.reloadTime));
      if (this.reloadTimer <= 0) {
        const needed = spec.magSize - st.mag;
        const take = Math.min(needed, st.reserve);
        st.mag += take;
        st.reserve -= take;
        this.isReloading = false;
        this.reloadProgress = 0;
        onReloadComplete?.();
      }
    }

    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    if (this.meleeTimer > 0) this.meleeTimer = Math.max(0, this.meleeTimer - dt);

    const targetAds = wantAds && !this.isReloading && this.meleeTimer <= 0 ? 1 : 0;
    this.adsAmount = THREE.MathUtils.lerp(this.adsAmount, targetAds, Math.min(1, dt * spec.adsSpeed));

    const wantTacSprint =
      sprinting && grounded && moveSpeed > 5.5 && !wantFire && targetAds < 0.1 && !this.isReloading && this.meleeTimer <= 0;
    this.tacSprintAmount = THREE.MathUtils.lerp(
      this.tacSprintAmount,
      wantTacSprint ? 1 : 0,
      Math.min(1, dt * 9)
    );

    this.recoilKickZ = THREE.MathUtils.lerp(this.recoilKickZ, 0, Math.min(1, dt * 13));
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, Math.min(1, dt * 13));
    this.dynamicSpreadBloom = Math.max(0, this.dynamicSpreadBloom - dt * 0.045);
    this.swayX = THREE.MathUtils.lerp(this.swayX, 0, Math.min(1, dt * 10));
    this.swayY = THREE.MathUtils.lerp(this.swayY, 0, Math.min(1, dt * 10));

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlashMesh.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    let fired: FireShotInfo | null = null;
    let needReloadClick = false;
    const canPull = spec.fireMode === 'auto' ? wantFire : wantFire && !this.triggerWasDown;
    this.triggerWasDown = wantFire;

    if (canPull && !this.isReloading && this.meleeTimer <= 0 && this.fireCooldown <= 0) {
      if (st.mag > 0) {
        st.mag--;
        this.fireCooldown = 60 / spec.rpm;
        const heavyKick = spec.category === 'shotgun' || spec.category === 'sniper' || spec.id === 'deagle';
        this.recoilKickZ = Math.min(0.12, this.recoilKickZ + (heavyKick ? 0.09 : 0.028));
        this.recoilPitch = Math.min(0.24, this.recoilPitch + (heavyKick ? 0.14 : 0.036));
        this.dynamicSpreadBloom = Math.min(0.035, this.dynamicSpreadBloom + 0.005);

        const muzzleObj = this.muzzleTips.get(spec.id)!;
        const muzzleWorldPos = new THREE.Vector3();
        muzzleObj.getWorldPosition(muzzleWorldPos);

        if (!spec.suppressed && !this.isMagnifiedScopeActive()) {
          this.muzzleFlashMesh.position.copy(muzzleObj.position);
          this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
          const sc = heavyKick ? 1.65 : 1.0;
          this.muzzleFlashMesh.scale.set(sc, sc, sc);
          this.muzzleFlashMesh.visible = true;
          this.muzzleLight.position.copy(muzzleObj.position);
          this.muzzleLight.intensity = heavyKick ? 6.4 : 3.5;
          this.flashTimer = 0.045;
        }

        fired = {
          weapon: spec,
          muzzleWorldPos,
          spread: this.getCurrentSpread(moveSpeed, crouching, grounded),
        };
      } else {
        needReloadClick = true;
      }
    }

    if (grounded && moveSpeed > 0.4) {
      this.bobPhase += dt * (4.6 + moveSpeed * 0.95);
    }
    // Nearly zero bob & sway when fully ADS so the optic stays rock-solid dead-center!
    const adsStability = 1 - this.adsAmount * 0.96;
    const bobAmp = grounded && moveSpeed > 0.4 ? adsStability * (0.011 + this.tacSprintAmount * 0.01) : 0.0012 * adsStability;
    const bobX = Math.cos(this.bobPhase) * bobAmp;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * bobAmp;

    const targetX = THREE.MathUtils.lerp(this.hipPos.x, this.adsPos.x, this.adsAmount) - this.tacSprintAmount * 0.08;
    const targetY = THREE.MathUtils.lerp(this.hipPos.y, this.adsPos.y, this.adsAmount) + this.tacSprintAmount * 0.05;
    const targetZ = THREE.MathUtils.lerp(this.hipPos.z, this.adsPos.z, this.adsAmount) + this.tacSprintAmount * 0.04;

    const reloadWave = this.isReloading ? Math.sin(this.reloadProgress * Math.PI) : 0;
    const meleeWave = this.meleeTimer > 0 ? Math.sin((this.meleeTimer / 0.42) * Math.PI) : 0;
    const adsRecoilPitch = this.recoilPitch * (1 - this.adsAmount * 0.72);

    this.viewmodelRoot.position.set(
      targetX + bobX + this.swayX * adsStability - meleeWave * 0.14,
      targetY - bobY + this.swayY * adsStability - reloadWave * 0.14,
      targetZ + this.recoilKickZ * (1 - this.adsAmount * 0.35) - meleeWave * 0.22
    );

    this.viewmodelRoot.rotation.set(
      adsRecoilPitch - reloadWave * 0.45 + meleeWave * 0.25 + this.tacSprintAmount * 0.34,
      this.swayX * 1.2 * adsStability + meleeWave * 0.5 + this.tacSprintAmount * 0.46,
      -reloadWave * 0.65 - this.swayX * 0.7 * adsStability + this.tacSprintAmount * 0.26
    );

    return { fired, needReloadClick };
  }
}
