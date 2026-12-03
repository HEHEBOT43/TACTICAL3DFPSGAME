import * as THREE from 'three';
import { TEAM_CONFIGS, TeamId } from '../types';

export interface RenderableOperator {
  position: THREE.Vector3;
  yaw: number;
  pitch: number;
  team: TeamId;
  alive: boolean;
  crouching: boolean;
  animPhase: number;
  speed: number;
  muzzleFlashTimer: number;
  hasShield: boolean;
  stealthed: boolean;
}

const MAX_INSTANCES = 128;

/**
 * High-performance InstancedMesh batch renderer for 100+ tactical operators.
 * Renders up to 128 fully animated 3D soldiers (torso, helmet, team-colored visor/rig,
 * articulated legs, aimed rifle, muzzle flash, and Power Shield) in just 8 draw calls total!
 */
export class InstancedOperatorRenderer {
  private scene: THREE.Scene;

  private torsoInst: THREE.InstancedMesh;
  private headInst: THREE.InstancedMesh;
  private accentInst: THREE.InstancedMesh;
  private leftLegInst: THREE.InstancedMesh;
  private rightLegInst: THREE.InstancedMesh;
  private weaponInst: THREE.InstancedMesh;
  private flashInst: THREE.InstancedMesh;
  private shieldInst: THREE.InstancedMesh;

  // Reusable math scratchpad (zero per-frame allocations)
  private dummy = new THREE.Object3D();
  private partPos = new THREE.Vector3();
  private partQuat = new THREE.Quaternion();
  private baseQuat = new THREE.Quaternion();
  private localQuat = new THREE.Quaternion();
  private partScale = new THREE.Vector3(1, 1, 1);
  private mat4 = new THREE.Matrix4();
  private col = new THREE.Color();
  private upAxis = new THREE.Vector3(0, 1, 0);
  private rightAxis = new THREE.Vector3(1, 0, 0);

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    const uniformMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.22,
    });
    const helmetMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.45,
      metalness: 0.48,
    });
    const accentMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });
    const gunMat = new THREE.MeshStandardMaterial({
      color: 0x161b22,
      roughness: 0.4,
      metalness: 0.78,
    });
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const shieldMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.25,
      wireframe: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.torsoInst = this.makeInst(new THREE.BoxGeometry(0.48, 0.56, 0.3), uniformMat);
    this.headInst = this.makeInst(new THREE.BoxGeometry(0.3, 0.32, 0.32), helmetMat);
    // Glowing team-colored visor + chest identifier band
    this.accentInst = this.makeInst(new THREE.BoxGeometry(0.34, 0.14, 0.34), accentMat);
    this.leftLegInst = this.makeInst(new THREE.BoxGeometry(0.18, 0.82, 0.2), uniformMat);
    this.rightLegInst = this.makeInst(new THREE.BoxGeometry(0.18, 0.82, 0.2), uniformMat);
    this.weaponInst = this.makeInst(new THREE.BoxGeometry(0.08, 0.12, 0.72), gunMat);
    this.flashInst = this.makeInst(new THREE.OctahedronGeometry(0.14, 0), flashMat);
    this.shieldInst = this.makeInst(new THREE.IcosahedronGeometry(1.12, 1), shieldMat);

    // Enable subtle shadow casting on torso only to preserve crisp grounding at 60+ FPS
    this.torsoInst.castShadow = true;
    this.headInst.castShadow = true;
  }

  private makeInst(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh {
    const inst = new THREE.InstancedMesh(geo, mat, MAX_INSTANCES);
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.count = 0;
    inst.frustumCulled = false;
    this.scene.add(inst);
    return inst;
  }

  public sync(
    operators: RenderableOperator[],
    cameraPos: THREE.Vector3,
    localTeam: TeamId,
    reconActive: boolean,
    maxRenderDist = 230
  ): void {
    const maxDistSq = maxRenderDist * maxRenderDist;
    let bodyCount = 0;
    let flashCount = 0;
    let shieldCount = 0;

    for (let i = 0; i < operators.length && bodyCount < MAX_INSTANCES; i++) {
      const op = operators[i];
      if (!op.alive) continue;

      const dx = op.position.x - cameraPos.x;
      const dz = op.position.z - cameraPos.z;
      const distSq = dx * dx + dz * dz;
      // Always render enemies during Recon Scan, otherwise distance cull far beyond fog
      if (distSq > maxDistSq && !(reconActive && op.team !== localTeam)) continue;
      // If stealthed enemy is > 18m away and recon is off, hide them optically!
      if (op.stealthed && op.team !== localTeam && !reconActive && distSq > 18 * 18) continue;

      const isEnemy = op.team !== localTeam;
      const teamColorHex = TEAM_CONFIGS[op.team].color;
      const crouchOff = op.crouching ? -0.34 : 0;
      const px = op.position.x;
      const py = op.position.y;
      const pz = op.position.z;

      this.baseQuat.setFromAxisAngle(this.upAxis, op.yaw);

      // Uniform color (dark tactical slate tinted slightly by team, or bright crimson during Recon Scan)
      if (reconActive && isEnemy) {
        this.col.setHex(0xff3b30);
      } else if (op.team === 'alpha') {
        this.col.setHex(0x27364a);
      } else if (op.team === 'bravo') {
        this.col.setHex(0x3f2629);
      } else {
        this.col.setHex(0x233c2e);
      }

      // 1. Torso
      this.partPos.set(px, py + 1.14 + crouchOff, pz);
      this.partScale.set(1, 1, 1);
      this.mat4.compose(this.partPos, this.baseQuat, this.partScale);
      this.torsoInst.setMatrixAt(bodyCount, this.mat4);
      this.torsoInst.setColorAt(bodyCount, this.col);

      // 2. Head + Helmet
      this.partPos.set(px, py + 1.58 + crouchOff, pz);
      this.mat4.compose(this.partPos, this.baseQuat, this.partScale);
      this.headInst.setMatrixAt(bodyCount, this.mat4);
      this.headInst.setColorAt(bodyCount, this.col);

      // 3. Glowing Team Visor / Chest ID Badge (instant team readability across 100 players!)
      const sinY = Math.sin(op.yaw);
      const cosY = Math.cos(op.yaw);
      this.partPos.set(px - sinY * 0.04, py + 1.54 + crouchOff, pz - cosY * 0.04);
      this.mat4.compose(this.partPos, this.baseQuat, this.partScale);
      this.accentInst.setMatrixAt(bodyCount, this.mat4);
      this.col.setHex(reconActive && isEnemy ? 0xff2b4a : teamColorHex);
      this.accentInst.setColorAt(bodyCount, this.col);

      // 4 & 5. Animated Legs
      const swing = op.speed > 0.35 ? Math.sin(op.animPhase) * Math.min(0.7, op.speed * 0.095) : 0;
      const rightX = cosY;
      const rightZ = -sinY;

      // Left leg
      this.localQuat.setFromAxisAngle(this.rightAxis, swing);
      this.partQuat.multiplyQuaternions(this.baseQuat, this.localQuat);
      this.partPos.set(px - rightX * 0.14, py + 0.42 + crouchOff * 0.4, pz - rightZ * 0.14);
      this.mat4.compose(this.partPos, this.partQuat, this.partScale);
      this.leftLegInst.setMatrixAt(bodyCount, this.mat4);
      this.col.setHex(0x1f252d);
      this.leftLegInst.setColorAt(bodyCount, this.col);

      // Right leg
      this.localQuat.setFromAxisAngle(this.rightAxis, -swing);
      this.partQuat.multiplyQuaternions(this.baseQuat, this.localQuat);
      this.partPos.set(px + rightX * 0.14, py + 0.42 + crouchOff * 0.4, pz + rightZ * 0.14);
      this.mat4.compose(this.partPos, this.partQuat, this.partScale);
      this.rightLegInst.setMatrixAt(bodyCount, this.mat4);
      this.rightLegInst.setColorAt(bodyCount, this.col);

      // 6. Aimed Tactical Rifle
      this.localQuat.setFromAxisAngle(this.rightAxis, THREE.MathUtils.clamp(op.pitch * 0.7, -0.7, 0.7));
      this.partQuat.multiplyQuaternions(this.baseQuat, this.localQuat);
      this.partPos.set(
        px + rightX * 0.26 - sinY * 0.42,
        py + 1.18 + crouchOff,
        pz + rightZ * 0.26 - cosY * 0.42
      );
      this.mat4.compose(this.partPos, this.partQuat, this.partScale);
      this.weaponInst.setMatrixAt(bodyCount, this.mat4);

      // 7. Muzzle Flash (only when firing!)
      if (op.muzzleFlashTimer > 0 && flashCount < MAX_INSTANCES) {
        this.dummy.position.set(
          px + rightX * 0.26 - sinY * 0.82,
          py + 1.2 + crouchOff,
          pz + rightZ * 0.26 - cosY * 0.82
        );
        this.dummy.rotation.set(0, op.yaw, Math.random() * Math.PI);
        this.dummy.scale.setScalar(1.0);
        this.dummy.updateMatrix();
        this.flashInst.setMatrixAt(flashCount++, this.dummy.matrix);
      }

      // 8. Energy Shield Sphere (only when shield active!)
      if (op.hasShield && shieldCount < MAX_INSTANCES) {
        this.dummy.position.set(px, py + 0.95 + crouchOff * 0.5, pz);
        this.dummy.rotation.set(0, performance.now() * 0.001 + i, 0);
        this.dummy.scale.setScalar(1.0);
        this.dummy.updateMatrix();
        this.shieldInst.setMatrixAt(shieldCount++, this.dummy.matrix);
      }

      bodyCount++;
    }

    this.setCounts(bodyCount, flashCount, shieldCount);
  }

  private setCounts(body: number, flash: number, shield: number): void {
    const bodyMeshes = [
      this.torsoInst,
      this.headInst,
      this.accentInst,
      this.leftLegInst,
      this.rightLegInst,
      this.weaponInst,
    ];
    for (const m of bodyMeshes) {
      m.count = body;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.flashInst.count = flash;
    this.flashInst.instanceMatrix.needsUpdate = true;
    this.shieldInst.count = shield;
    this.shieldInst.instanceMatrix.needsUpdate = true;
  }

  public clear(): void {
    this.setCounts(0, 0, 0);
  }
}
