import * as THREE from 'three';

export interface CullableChunk {
  id: string;
  object: THREE.Object3D;
  bounds: THREE.Box3;
  center: THREE.Vector3;
  radius: number;
  isInteriorDetail: boolean;
  alwaysVisible?: boolean;
}

export interface CullingStats {
  totalChunks: number;
  visibleChunks: number;
  culledChunks: number;
}

/**
 * Explicit Frustum + Distance Culling manager for merged static city chunks
 * and interior detail clusters to guarantee smooth 60 FPS across desktop & mobile.
 */
export class ChunkCuller {
  private chunks: CullableChunk[] = [];
  private frustum = new THREE.Frustum();
  private projScreenMatrix = new THREE.Matrix4();
  private maxChunkDistance = 320;
  private interiorCullDistance = 105;

  public stats: CullingStats = {
    totalChunks: 0,
    visibleChunks: 0,
    culledChunks: 0,
  };

  public setDistances(maxChunkDistance: number, interiorCullDistance: number): void {
    this.maxChunkDistance = maxChunkDistance;
    this.interiorCullDistance = interiorCullDistance;
  }

  public registerChunk(
    id: string,
    object: THREE.Object3D,
    bounds: THREE.Box3,
    isInteriorDetail = false,
    alwaysVisible = false
  ): void {
    const center = new THREE.Vector3();
    bounds.getCenter(center);
    const size = new THREE.Vector3();
    bounds.getSize(size);
    const radius = size.length() * 0.5;

    this.chunks.push({
      id,
      object,
      bounds,
      center,
      radius,
      isInteriorDetail,
      alwaysVisible,
    });
    this.stats.totalChunks = this.chunks.length;
  }

  public update(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    const camPos = camera.position;
    let visible = 0;
    let culled = 0;

    for (let i = 0; i < this.chunks.length; i++) {
      const chunk = this.chunks[i];
      if (chunk.alwaysVisible) {
        chunk.object.visible = true;
        visible++;
        continue;
      }

      const maxDist = chunk.isInteriorDetail
        ? this.interiorCullDistance
        : this.maxChunkDistance;

      const distToCenter = camPos.distanceTo(chunk.center);
      const effectiveDist = distToCenter - chunk.radius;

      let shouldShow = effectiveDist <= maxDist;
      if (shouldShow && effectiveDist > 4) {
        // Test camera view frustum intersection with chunk AABB
        shouldShow = this.frustum.intersectsBox(chunk.bounds);
      }

      chunk.object.visible = shouldShow;
      if (shouldShow) {
        visible++;
      } else {
        culled++;
      }
    }

    this.stats.totalChunks = this.chunks.length;
    this.stats.visibleChunks = visible;
    this.stats.culledChunks = culled;
  }
}
