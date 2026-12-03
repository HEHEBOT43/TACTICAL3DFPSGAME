import * as THREE from 'three';

export interface CharacterVisualOptions {
  accentColor: number;
  isHoloClone?: boolean;
}

/**
 * Articulated procedural 3D tactical operator model shared by AI bots,
 * remote multiplayer operators, and Holo-Clone decoys.
 */
export class CharacterMesh {
  public readonly root = new THREE.Group();
  private bodyGroup = new THREE.Group();
  private headGroup = new THREE.Group();
  private leftLeg = new THREE.Group();
  private rightLeg = new THREE.Group();
  private rightArm = new THREE.Group();
  private leftArm = new THREE.Group();
  private muzzleFlash: THREE.Mesh;
  private shieldSphere: THREE.Mesh;

  private materials: THREE.MeshStandardMaterial[] = [];
  private visorMat: THREE.MeshStandardMaterial;
  private shieldMat: THREE.MeshBasicMaterial;
  private animPhase = 0;
  private flashTimer = 0;
  private shieldRippleTimer = 0;
  public readonly isHoloClone: boolean;

  constructor(options: CharacterVisualOptions) {
    this.isHoloClone = Boolean(options.isHoloClone);
    this.root.add(this.bodyGroup);

    const makeMat = (color: number, roughness = 0.6, metalness = 0.25, emissive = 0x000000) => {
      const m = new THREE.MeshStandardMaterial({
        color: this.isHoloClone ? 0x38bdf8 : color,
        roughness: this.isHoloClone ? 0.2 : roughness,
        metalness: this.isHoloClone ? 0.1 : metalness,
        emissive: this.isHoloClone ? 0x22d3ee : emissive,
        emissiveIntensity: this.isHoloClone ? 1.4 : emissive ? 1.6 : 0,
        transparent: this.isHoloClone,
        opacity: this.isHoloClone ? 0.52 : 1.0,
        wireframe: false,
      });
      this.materials.push(m);
      return m;
    };

    const uniformMat = makeMat(0x28313b, 0.78, 0.12);
    const armorMat = makeMat(0x1b2028, 0.55, 0.45);
    const accentMat = makeMat(options.accentColor, 0.4, 0.3, options.accentColor);
    const gunMat = makeMat(0x14181f, 0.45, 0.7);
    this.visorMat = makeMat(options.accentColor, 0.15, 0.8, options.accentColor);

    // Legs (pivot at hip y = 0.85)
    this.leftLeg.position.set(-0.14, 0.84, 0);
    this.rightLeg.position.set(0.14, 0.84, 0);
    const legGeo = new THREE.BoxGeometry(0.17, 0.82, 0.19);
    const bootGeo = new THREE.BoxGeometry(0.18, 0.18, 0.26);

    const lLegM = new THREE.Mesh(legGeo, uniformMat);
    lLegM.position.y = -0.41;
    const lBoot = new THREE.Mesh(bootGeo, armorMat);
    lBoot.position.set(0, -0.76, -0.03);
    this.leftLeg.add(lLegM, lBoot);

    const rLegM = new THREE.Mesh(legGeo, uniformMat);
    rLegM.position.y = -0.41;
    const rBoot = new THREE.Mesh(bootGeo, armorMat);
    rBoot.position.set(0, -0.76, -0.03);
    this.rightLeg.add(rLegM, rBoot);
    this.bodyGroup.add(this.leftLeg, this.rightLeg);

    // Armored Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.58, 0.27), uniformMat);
    torso.position.y = 1.14;
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.44, 0.31), armorMat);
    vest.position.y = 1.16;
    const shoulderL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.24), armorMat);
    shoulderL.position.set(-0.3, 1.35, 0);
    const shoulderR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.24), armorMat);
    shoulderR.position.set(0.3, 1.35, 0);
    const chestBadge = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.33), accentMat);
    chestBadge.position.y = 1.27;
    this.bodyGroup.add(torso, vest, shoulderL, shoulderR, chestBadge);

    // Head + Tactical Helmet & Glowing Visor
    this.headGroup.position.set(0, 1.58, 0);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.28, 0.28), uniformMat);
    const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.17, 0.32), armorMat);
    helmet.position.y = 0.09;
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.09, 0.06), this.visorMat);
    visor.position.set(0, 0.02, -0.14);
    this.headGroup.add(head, helmet, visor);
    this.bodyGroup.add(this.headGroup);

    // Arms & Tactical Rifle
    this.leftArm.position.set(-0.31, 1.34, 0);
    const lArmM = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.46, 0.14), uniformMat);
    lArmM.position.set(0.06, -0.14, -0.18);
    lArmM.rotation.x = 0.85;
    this.leftArm.add(lArmM);

    this.rightArm.position.set(0.31, 1.34, 0);
    const rArmM = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.44, 0.14), uniformMat);
    rArmM.position.set(-0.04, -0.14, -0.16);
    rArmM.rotation.x = 0.95;

    const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.68), gunMat);
    rifle.position.set(-0.06, -0.18, -0.44);
    const rifleAccent = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.22), accentMat);
    rifleAccent.position.set(-0.06, -0.15, -0.42);
    this.rightArm.add(rArmM, rifle, rifleAccent);

    // Muzzle flash
    this.muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
      })
    );
    this.muzzleFlash.position.set(-0.06, -0.17, -0.82);
    this.muzzleFlash.visible = false;
    this.rightArm.add(this.muzzleFlash);

    this.bodyGroup.add(this.leftArm, this.rightArm);

    // Energy Power Shield Sphere (toggled when Power Shield is active)
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.24,
      wireframe: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shieldSphere = new THREE.Mesh(new THREE.IcosahedronGeometry(1.12, 1), this.shieldMat);
    this.shieldSphere.position.y = 0.95;
    this.shieldSphere.visible = false;
    this.root.add(this.shieldSphere);

    this.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && !this.isHoloClone) {
        obj.castShadow = true;
      }
    });
  }

  public triggerMuzzleFlash(): void {
    this.flashTimer = 0.055;
    this.muzzleFlash.visible = true;
    this.muzzleFlash.rotation.z = Math.random() * Math.PI;
  }

  public triggerShieldRipple(): void {
    this.shieldRippleTimer = 0.22;
  }

  public setShieldActive(active: boolean): void {
    this.shieldSphere.visible = active;
  }

  public setStealthOpacity(alpha: number): void {
    if (this.isHoloClone) return;
    const isTransparent = alpha < 0.99;
    for (const m of this.materials) {
      m.transparent = isTransparent;
      m.opacity = alpha;
    }
  }

  public setThermalHighlight(active: boolean): void {
    if (this.isHoloClone) return;
    for (const m of this.materials) {
      if (m === this.visorMat) continue;
      if (active) {
        m.emissive.setHex(0xff3b30);
        m.emissiveIntensity = 0.9;
      } else {
        m.emissive.setHex(0x000000);
        m.emissiveIntensity = 0;
      }
    }
  }

  public updateAnimation(
    dt: number,
    speed: number,
    crouching: boolean,
    pitch: number
  ): void {
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.muzzleFlash.visible = false;
    }

    // Leg walk/sprint cycle
    if (speed > 0.35) {
      this.animPhase += dt * (4.5 + speed * 1.15);
      const swing = Math.sin(this.animPhase) * Math.min(0.75, speed * 0.095);
      this.leftLeg.rotation.x = swing;
      this.rightLeg.rotation.x = -swing;
    } else {
      this.leftLeg.rotation.x = THREE.MathUtils.lerp(this.leftLeg.rotation.x, 0, Math.min(1, dt * 10));
      this.rightLeg.rotation.x = THREE.MathUtils.lerp(this.rightLeg.rotation.x, 0, Math.min(1, dt * 10));
    }

    // Crouch compress
    const targetBodyY = crouching ? -0.34 : 0;
    this.bodyGroup.position.y = THREE.MathUtils.lerp(this.bodyGroup.position.y, targetBodyY, Math.min(1, dt * 12));

    // Aim pitch
    this.headGroup.rotation.x = THREE.MathUtils.clamp(pitch * 0.65, -0.6, 0.6);
    this.rightArm.rotation.x = THREE.MathUtils.clamp(pitch * 0.75, -0.7, 0.7);

    // Energy shield spin + hit ripple
    if (this.shieldSphere.visible) {
      this.shieldSphere.rotation.y += dt * 1.2;
      this.shieldSphere.rotation.x += dt * 0.5;
      if (this.shieldRippleTimer > 0) {
        this.shieldRippleTimer = Math.max(0, this.shieldRippleTimer - dt);
        this.shieldMat.opacity = 0.24 + (this.shieldRippleTimer / 0.22) * 0.55;
        this.shieldMat.color.setHex(0x99f6ff);
      } else {
        this.shieldMat.opacity = 0.22;
        this.shieldMat.color.setHex(0x22d3ee);
      }
    }

    // Holo-clone subtle hologram flicker
    if (this.isHoloClone) {
      const flicker = 0.42 + Math.sin(performance.now() * 0.025) * 0.12;
      for (const m of this.materials) {
        m.opacity = flicker;
      }
    }
  }
}
