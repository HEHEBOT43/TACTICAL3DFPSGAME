import * as THREE from 'three';
import { SurfaceType } from '../types';

interface TracerEntry {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  life: number;
  maxLife: number;
}

interface Particle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
  color: THREE.Color;
  gravity: number;
}

export class EffectsManager {
  private scene: THREE.Scene;
  private tracers: TracerEntry[] = [];
  private particles: Particle[] = [];
  private maxParticles = 240;

  // Instanced particle renderer (single draw call for sparks, smoke, glass shards, shells & holo cubes)
  private particleMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();

  // Persistent pooled Bullet-Hole Impact Decals (single draw call!)
  private decalMesh: THREE.InstancedMesh;
  private readonly maxDecals = 160;
  private decalCount = 0;
  private decalCursor = 0;
  private decalDummy = new THREE.Object3D();

  // Ambient sunlit golden-hour atmospheric dust motes
  private dustPoints: THREE.Points;
  private dustOffsets: Float32Array;
  private readonly dustCount = 140;

  constructor(scene: THREE.Scene, maxParticles = 240) {
    this.scene = scene;
    this.maxParticles = maxParticles;

    // 1. Pooled dynamic particles
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
    });
    this.particleMesh = new THREE.InstancedMesh(geo, mat, 380);
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particleMesh.count = 0;
    this.particleMesh.frustumCulled = false;
    this.scene.add(this.particleMesh);

    // 2. Persistent bullet-hole scorch decals on walls/barriers
    const decalGeo = new THREE.CircleGeometry(0.085, 8);
    const decalMat = new THREE.MeshBasicMaterial({
      color: 0x111317,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.decalMesh = new THREE.InstancedMesh(decalGeo, decalMat, this.maxDecals);
    this.decalMesh.count = 0;
    this.decalMesh.frustumCulled = false;
    this.scene.add(this.decalMesh);

    // 3. Ambient sunlit urban dust motes around the player
    const dustGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(this.dustCount * 3);
    this.dustOffsets = new Float32Array(this.dustCount * 3);
    for (let i = 0; i < this.dustCount; i++) {
      const rx = (Math.random() - 0.5) * 44;
      const ry = Math.random() * 14;
      const rz = (Math.random() - 0.5) * 44;
      this.dustOffsets[i * 3] = rx;
      this.dustOffsets[i * 3 + 1] = ry;
      this.dustOffsets[i * 3 + 2] = rz;
      positions[i * 3] = rx;
      positions[i * 3 + 1] = ry;
      positions[i * 3 + 2] = rz;
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xffe6ba,
      size: 0.14,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    this.dustPoints.frustumCulled = false;
    this.scene.add(this.dustPoints);
  }

  public setMaxParticles(max: number): void {
    this.maxParticles = Math.min(380, max);
  }

  public spawnTracer(start: THREE.Vector3, end: THREE.Vector3, colorHex = 0xffd27d): void {
    const geo = new THREE.BufferGeometry().setFromPoints([start.clone(), end.clone()]);
    const mat = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    this.scene.add(line);
    this.tracers.push({ line, mat, life: 0.085, maxLife: 0.085 });
  }

  private pushParticle(p: Particle): void {
    if (this.particles.length >= this.maxParticles) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  public spawnMuzzleSmoke(muzzlePos: THREE.Vector3, forwardDir: THREE.Vector3): void {
    for (let i = 0; i < 3; i++) {
      this.pushParticle({
        pos: muzzlePos.clone().addScaledVector(forwardDir, 0.12),
        vel: forwardDir
          .clone()
          .multiplyScalar(1.2 + Math.random() * 1.1)
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.7, 0.65 + Math.random() * 0.6, (Math.random() - 0.5) * 0.7)),
        life: 0.28 + Math.random() * 0.22,
        maxLife: 0.5,
        size: 0.08 + Math.random() * 0.06,
        color: new THREE.Color(0xcbd5e1),
        gravity: -1.4,
      });
    }
  }

  public spawnBulletDecal(point: THREE.Vector3, normal: THREE.Vector3): void {
    const pos = point.clone().addScaledVector(normal, 0.025);
    this.decalDummy.position.copy(pos);
    this.decalDummy.lookAt(pos.clone().add(normal));
    this.decalDummy.rotateZ(Math.random() * Math.PI * 2);
    const sc = 0.8 + Math.random() * 0.55;
    this.decalDummy.scale.set(sc, sc, 1);
    this.decalDummy.updateMatrix();

    this.decalMesh.setMatrixAt(this.decalCursor, this.decalDummy.matrix);
    this.decalCursor = (this.decalCursor + 1) % this.maxDecals;
    this.decalCount = Math.min(this.maxDecals, this.decalCount + 1);
    this.decalMesh.count = this.decalCount;
    this.decalMesh.instanceMatrix.needsUpdate = true;
  }

  public spawnImpact(point: THREE.Vector3, normal: THREE.Vector3, surface: SurfaceType): void {
    if (surface !== 'glass') {
      this.spawnBulletDecal(point, normal);
    }

    const count = surface === 'glass' ? 14 : surface === 'metal' ? 11 : 8;
    const baseColor =
      surface === 'glass'
        ? 0x93d5f5
        : surface === 'metal'
          ? 0xffcf5c
          : surface === 'wood'
            ? 0xa48058
            : 0xc2c8d0;

    for (let i = 0; i < count; i++) {
      const vel = new THREE.Vector3(
        normal.x * (2.6 + Math.random() * 4.8) + (Math.random() - 0.5) * 4.5,
        normal.y * (2.6 + Math.random() * 4.8) + Math.random() * 3.4,
        normal.z * (2.6 + Math.random() * 4.8) + (Math.random() - 0.5) * 4.5
      );
      this.pushParticle({
        pos: point.clone().addScaledVector(normal, 0.05),
        vel,
        life: 0.25 + Math.random() * 0.32,
        maxLife: 0.57,
        size: surface === 'glass' ? 0.08 + Math.random() * 0.09 : 0.045 + Math.random() * 0.045,
        color: new THREE.Color(baseColor),
        gravity: surface === 'metal' ? 12 : 16,
      });
    }
  }

  public spawnGlassShatter(center: THREE.Vector3, size: THREE.Vector3): void {
    for (let i = 0; i < 24; i++) {
      const p = new THREE.Vector3(
        center.x + (Math.random() - 0.5) * size.x,
        center.y + (Math.random() - 0.5) * size.y,
        center.z + (Math.random() - 0.5) * size.z
      );
      this.pushParticle({
        pos: p,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 7,
          Math.random() * 4,
          (Math.random() - 0.5) * 7
        ),
        life: 0.45 + Math.random() * 0.45,
        maxLife: 0.9,
        size: 0.09 + Math.random() * 0.12,
        color: new THREE.Color(0x9be0ff),
        gravity: 17,
      });
    }
  }

  public spawnShellCasing(origin: THREE.Vector3, rightDir: THREE.Vector3): void {
    this.pushParticle({
      pos: origin.clone(),
      vel: rightDir
        .clone()
        .multiplyScalar(2.4 + Math.random() * 1.2)
        .add(new THREE.Vector3(0, 1.4 + Math.random() * 0.8, 0)),
      life: 0.62,
      maxLife: 0.62,
      size: 0.032,
      color: new THREE.Color(0xeab308),
      gravity: 16,
    });
  }

  public spawnHoloBurst(center: THREE.Vector3): void {
    for (let i = 0; i < 22; i++) {
      this.pushParticle({
        pos: center.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.8)),
        vel: new THREE.Vector3((Math.random() - 0.5) * 6, 1 + Math.random() * 4, (Math.random() - 0.5) * 6),
        life: 0.4 + Math.random() * 0.35,
        maxLife: 0.75,
        size: 0.09 + Math.random() * 0.08,
        color: new THREE.Color(i % 2 === 0 ? 0x38bdf8 : 0xa855f7),
        gravity: 3,
      });
    }
  }

  public spawnJetExhaust(feetPos: THREE.Vector3): void {
    this.pushParticle({
      pos: feetPos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.35, 0.2, (Math.random() - 0.5) * 0.35)),
      vel: new THREE.Vector3((Math.random() - 0.5) * 1.2, -5.5 - Math.random() * 2.5, (Math.random() - 0.5) * 1.2),
      life: 0.2,
      maxLife: 0.2,
      size: 0.11,
      color: new THREE.Color(0x38bdf8),
      gravity: 0,
    });
  }

  public update(dt: number, focusPos?: THREE.Vector3): void {
    // Keep golden sunlit dust drifting gently around camera
    if (focusPos) {
      const time = performance.now() * 0.0004;
      const attr = this.dustPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < this.dustCount; i++) {
        const ox = this.dustOffsets[i * 3];
        const oy = this.dustOffsets[i * 3 + 1];
        const oz = this.dustOffsets[i * 3 + 2];
        attr.setXYZ(
          i,
          focusPos.x + ox + Math.sin(time + i) * 0.9,
          Math.max(0.5, focusPos.y + oy - 2 + Math.cos(time * 0.8 + i) * 0.5),
          focusPos.z + oz + Math.cos(time + i * 1.3) * 0.9
        );
      }
      attr.needsUpdate = true;
    }

    // Update bullet tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.scene.remove(tr.line);
        tr.line.geometry.dispose();
        tr.mat.dispose();
        this.tracers.splice(i, 1);
      } else {
        tr.mat.opacity = (tr.life / tr.maxLife) * 0.88;
      }
    }

    // Update pooled instanced particles
    let writeIdx = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.04) {
        p.pos.y = 0.04;
        p.vel.y *= -0.35;
        p.vel.x *= 0.7;
        p.vel.z *= 0.7;
      }
    }

    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const scale = p.size * Math.max(0.15, p.life / p.maxLife);
      this.dummy.position.copy(p.pos);
      this.dummy.scale.setScalar(scale);
      this.dummy.rotation.set(p.life * 8, p.life * 5, 0);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(writeIdx, this.dummy.matrix);
      this.particleMesh.setColorAt(writeIdx, p.color);
      writeIdx++;
    }

    this.particleMesh.count = writeIdx;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }
}
