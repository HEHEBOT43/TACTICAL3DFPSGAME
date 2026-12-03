import * as THREE from 'three';

export interface CityMaterialSet {
  asphalt: THREE.MeshStandardMaterial;
  asphaltCrosswalk: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  concreteLight: THREE.MeshStandardMaterial;
  concreteDark: THREE.MeshStandardMaterial;
  officeFacadeBlue: THREE.MeshStandardMaterial;
  officeFacadeCharcoal: THREE.MeshStandardMaterial;
  brickUrban: THREE.MeshStandardMaterial;
  rooftopTar: THREE.MeshStandardMaterial;
  interiorFloor: THREE.MeshStandardMaterial;
  interiorWall: THREE.MeshStandardMaterial;
  interiorCeiling: THREE.MeshStandardMaterial;
  stairMetal: THREE.MeshStandardMaterial;
  steelDark: THREE.MeshStandardMaterial;
  barrierHazard: THREE.MeshStandardMaterial;
  crateTactical: THREE.MeshStandardMaterial;
  glassReflective: THREE.MeshStandardMaterial;
  breakableGlass: THREE.MeshPhysicalMaterial;
  overpassDeck: THREE.MeshStandardMaterial;
  plazaStone: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  vehicleBodyNavy: THREE.MeshStandardMaterial;
  vehicleBodySilver: THREE.MeshStandardMaterial;
  vehicleBodyTan: THREE.MeshStandardMaterial;
  emissiveWarm: THREE.MeshStandardMaterial;
  emissiveCyan: THREE.MeshStandardMaterial;
  emissiveAmber: THREE.MeshStandardMaterial;
  emissiveRed: THREE.MeshStandardMaterial;
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function toTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a real tangent-space Normal Map directly from an albedo/height canvas
 * using Sobel luminance gradients so surfaces catch realistic directional sunlight & IBL.
 */
function buildNormalMapFromCanvas(srcCanvas: HTMLCanvasElement, strength = 2.4): THREE.CanvasTexture {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const srcCtx = srcCanvas.getContext('2d')!;
  const srcData = srcCtx.getImageData(0, 0, w, h).data;

  const [outCanvas, outCtx] = createCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const out = outImg.data;

  const lum = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    const i = (wy * w + wx) * 4;
    return (srcData[i] * 0.299 + srcData[i + 1] * 0.587 + srcData[i + 2] * 0.114) / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = lum(x - 1, y - 1);
      const t = lum(x, y - 1);
      const tr = lum(x + 1, y - 1);
      const l = lum(x - 1, y);
      const r = lum(x + 1, y);
      const bl = lum(x - 1, y + 1);
      const b = lum(x, y + 1);
      const br = lum(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      out[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return toTexture(outCanvas, 1, 1, false);
}

/**
 * Generates a realistic Roughness Map (e.g. subtle damp tire sheen on asphalt, worn concrete grit).
 */
function buildRoughnessMap(
  size: number,
  minRough: number,
  maxRough: number,
  seed: number,
  puddlePatches = false
): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(size, size);
  const mid = Math.round(((minRough + maxRough) * 0.5) * 255);
  ctx.fillStyle = `rgb(${mid},${mid},${mid})`;
  ctx.fillRect(0, 0, size, size);

  if (puddlePatches) {
    // Subtle specular damp patches on urban asphalt (classic Modern Warfare street look!)
    let s = seed;
    for (let i = 0; i < 14; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const px = (s % size);
      s = (s * 1664525 + 1013904223) >>> 0;
      const py = (s % size);
      const rad = 22 + (s % 54);
      const g = ctx.createRadialGradient(px, py, 2, px, py, rad);
      const low = Math.round(minRough * 255);
      g.addColorStop(0, `rgba(${low},${low},${low},0.75)`);
      g.addColorStop(1, `rgba(${mid},${mid},${mid},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  addNoise(ctx, size, size, Math.round((maxRough - minRough) * 140), seed + 77);
  return toTexture(c, 1, 1, false);
}

function addNoise(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  amount: number,
  seed = 1337
): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  let s = seed;
  for (let i = 0; i < d.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const n = ((s & 255) / 255 - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

function buildAsphaltCanvas(withCrosswalk: boolean): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = '#24272c';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle aggregate speckles + weathered tar cracks
  addNoise(ctx, 512, 512, 34, withCrosswalk ? 99 : 42);

  // Tar repair cracks
  ctx.strokeStyle = 'rgba(12, 14, 17, 0.58)';
  ctx.lineWidth = 2.5;
  for (let k = 0; k < 7; k++) {
    ctx.beginPath();
    let cx = (k * 83) % 512;
    let cy = (k * 137) % 512;
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 6; s++) {
      cx += ((k * 19 + s * 37) % 48) - 22;
      cy += 22 + ((k + s * 13) % 28);
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  // Dark rubber tire tracks
  ctx.fillStyle = 'rgba(10, 12, 16, 0.28)';
  ctx.fillRect(92, 0, 62, 512);
  ctx.fillRect(356, 0, 62, 512);

  if (withCrosswalk) {
    ctx.fillStyle = '#cfd3d8';
    for (let x = 36; x < 480; x += 72) {
      ctx.fillRect(x, 120, 44, 272);
    }
    addNoise(ctx, 512, 512, 22, 777);
  } else {
    // Weathered yellow tactical centerline + road shoulders
    ctx.fillStyle = '#c89b32';
    ctx.fillRect(247, 24, 18, 176);
    ctx.fillRect(247, 280, 18, 176);
    ctx.fillStyle = 'rgba(210, 214, 220, 0.65)';
    ctx.fillRect(14, 0, 10, 512);
    ctx.fillRect(488, 0, 10, 512);
    addNoise(ctx, 512, 512, 14, 515);
  }
  return c;
}

function buildConcreteCanvas(baseHex: string, panelGrid = true, seed = 101): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);
  addNoise(ctx, 512, 512, 28, seed);

  // Subtle grime & concrete water blotches
  for (let i = 0; i < 24; i++) {
    const gx = ((i * 97 + seed * 13) % 512);
    const gy = ((i * 131 + seed * 7) % 512);
    const rad = 28 + (i % 45);
    const grd = ctx.createRadialGradient(gx, gy, 2, gx, gy, rad);
    grd.addColorStop(0, 'rgba(18, 22, 27, 0.14)');
    grd.addColorStop(1, 'rgba(18, 22, 27, 0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(gx, gy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  if (panelGrid) {
    // Architectural precast concrete expansion seams + anchor tie holes
    ctx.strokeStyle = 'rgba(16, 19, 24, 0.42)';
    ctx.lineWidth = 3;
    for (let y = 0; y <= 512; y += 128) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.moveTo(0, y + 3);
      ctx.lineTo(512, y + 3);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(16, 19, 24, 0.42)';
    }
    for (let x = 0; x <= 512; x += 256) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }
    // Formwork tie bolt holes
    ctx.fillStyle = 'rgba(20, 23, 28, 0.48)';
    for (let y = 32; y < 512; y += 128) {
      for (let x = 42; x < 512; x += 128) {
        ctx.beginPath();
        ctx.arc(x, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y + 64, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Realistic vertical rain streaks below seams
    ctx.fillStyle = 'rgba(15, 18, 22, 0.14)';
    for (let i = 0; i < 36; i++) {
      const rx = ((i * 59 + seed) % 496) + 8;
      const ry = (i % 4) * 128;
      ctx.fillRect(rx, ry, 3, 28 + (i % 48));
    }
  }
  return c;
}

function buildOfficeFacadeCanvas(frameHex: string, glassHex: string, litHex: string): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = frameHex;
  ctx.fillRect(0, 0, 512, 512);
  addNoise(ctx, 512, 512, 16, 551);

  const cols = 4;
  const rows = 4;
  const padX = 12;
  const padY = 16;
  const cellW = 512 / cols;
  const cellH = 512 / rows;

  for (let r = 0; r < rows; r++) {
    // Recessed horizontal concrete floor spandrel band
    ctx.fillStyle = 'rgba(12, 16, 22, 0.45)';
    ctx.fillRect(0, r * cellH, 512, 10);

    for (let col = 0; col < cols; col++) {
      const x = col * cellW + padX;
      const y = r * cellH + padY;
      const w = cellW - padX * 2;
      const h = cellH - padY * 2;

      const isLit = ((r * 7 + col * 13) % 5) === 0;
      const grad = ctx.createLinearGradient(x, y, x + w, y + h);
      if (isLit) {
        grad.addColorStop(0, litHex);
        grad.addColorStop(0.55, '#596d7e');
        grad.addColorStop(1, glassHex);
      } else {
        grad.addColorStop(0, '#5a7389');
        grad.addColorStop(0.35, glassHex);
        grad.addColorStop(1, '#121922');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);

      // Subtle office blinds inside top third of glass
      ctx.fillStyle = 'rgba(15, 22, 30, 0.28)';
      for (let by = y + 4; by < y + h * 0.42; by += 7) {
        ctx.fillRect(x + 2, by, w - 4, 2);
      }

      // Metallic mullion crossbars + sky reflection streak
      ctx.fillStyle = 'rgba(255, 240, 215, 0.1)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.72, y);
      ctx.lineTo(x, y + h * 0.72);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(9, 12, 17, 0.8)';
      ctx.lineWidth = 4;
      ctx.strokeRect(x, y, w, h);
    }
  }
  return c;
}

function buildBrickCanvas(): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = '#4c4641';
  ctx.fillRect(0, 0, 512, 512);

  const brickH = 24;
  const brickW = 64;
  for (let row = 0; row < Math.ceil(512 / brickH); row++) {
    const offset = (row % 2) * (brickW / 2);
    for (let x = -brickW; x < 512 + brickW; x += brickW) {
      const shade = 92 + ((row * 17 + x * 5) % 34);
      ctx.fillStyle = `rgb(${shade + 28}, ${shade - 6}, ${shade - 16})`;
      ctx.fillRect(x + offset + 3, row * brickH + 3, brickW - 5, brickH - 5);
    }
  }
  addNoise(ctx, 512, 512, 26, 808);
  return c;
}

function buildInteriorTileCanvas(): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = '#737981';
  ctx.fillRect(0, 0, 512, 512);
  const step = 128;
  for (let y = 0; y < 512; y += step) {
    for (let x = 0; x < 512; x += step) {
      const alt = ((x / step + y / step) % 2) === 0;
      ctx.fillStyle = alt ? '#878d95' : '#7a818a';
      ctx.fillRect(x + 3, y + 3, step - 6, step - 6);
    }
  }
  addNoise(ctx, 512, 512, 18, 303);
  return c;
}

function buildHazardBarrierCanvas(): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 256);
  ctx.fillStyle = '#797e84';
  ctx.fillRect(0, 0, 512, 256);
  addNoise(ctx, 512, 256, 32, 404);

  // Scuffed yellow/black military chevron stripe
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 24, 512, 58);
  ctx.clip();
  ctx.fillStyle = '#d49d20';
  ctx.fillRect(0, 24, 512, 58);
  ctx.fillStyle = '#191c20';
  for (let x = -80; x < 600; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 24);
    ctx.lineTo(x + 32, 24);
    ctx.lineTo(x + 4, 82);
    ctx.lineTo(x - 28, 82);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  addNoise(ctx, 512, 256, 20, 409);
  return c;
}

function buildTacticalCrateCanvas(): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = '#404a3c';
  ctx.fillRect(0, 0, 512, 512);
  addNoise(ctx, 512, 512, 24, 612);

  // Heavy military steel reinforced frame & latches
  ctx.strokeStyle = '#20261e';
  ctx.lineWidth = 28;
  ctx.strokeRect(18, 18, 476, 476);
  ctx.lineWidth = 10;
  for (let y = 96; y < 440; y += 68) {
    ctx.beginPath();
    ctx.moveTo(46, y);
    ctx.lineTo(466, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#c89228';
  ctx.fillRect(72, 218, 368, 56);
  ctx.fillStyle = '#181e17';
  ctx.font = 'bold 34px monospace';
  ctx.fillText('TAC-OPS // 04', 112, 257);
  addNoise(ctx, 512, 512, 16, 619);
  return c;
}

function buildPlazaStoneCanvas(): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = '#8b9096';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 64) {
    for (let x = 0; x < 512; x += 128) {
      const off = ((y / 64) % 2) * 64;
      const v = 132 + ((x * 7 + y * 11) % 24);
      ctx.fillStyle = `rgb(${v}, ${v + 1}, ${v + 3})`;
      ctx.fillRect(((x + off) % 512) + 2, y + 2, 124, 60);
    }
  }
  addNoise(ctx, 512, 512, 22, 909);
  return c;
}

function buildStairMetalCanvas(): HTMLCanvasElement {
  const [c, ctx] = createCanvas(512, 512);
  ctx.fillStyle = '#3f464f';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 32) {
    ctx.fillStyle = '#565f6b';
    ctx.fillRect(0, y, 512, 12);
    ctx.fillStyle = '#252a31';
    ctx.fillRect(0, y + 24, 512, 8);
  }
  ctx.fillStyle = '#d19d26';
  ctx.fillRect(0, 0, 22, 512);
  ctx.fillRect(490, 0, 22, 512);
  addNoise(ctx, 512, 512, 24, 222);
  return c;
}

export function createCityMaterials(): CityMaterialSet {
  const asphaltCanvas = buildAsphaltCanvas(false);
  const crosswalkCanvas = buildAsphaltCanvas(true);
  const concreteLightCanvas = buildConcreteCanvas('#9da2a8', true, 11);
  const concreteDarkCanvas = buildConcreteCanvas('#50565f', true, 22);
  const sidewalkCanvas = buildConcreteCanvas('#898f96', true, 33);
  const facadeBlueCanvas = buildOfficeFacadeCanvas('#323e4b', '#1c2f40', '#b89f78');
  const facadeCharcoalCanvas = buildOfficeFacadeCanvas('#252a32', '#17202b', '#c7a974');
  const brickCanvas = buildBrickCanvas();
  const roofCanvas = buildConcreteCanvas('#373b41', false, 44);
  const interiorFloorCanvas = buildInteriorTileCanvas();
  const interiorWallCanvas = buildConcreteCanvas('#c2c7cd', false, 55);
  const barrierCanvas = buildHazardBarrierCanvas();
  const crateCanvas = buildTacticalCrateCanvas();
  const plazaCanvas = buildPlazaStoneCanvas();
  const stairCanvas = buildStairMetalCanvas();

  // Normal maps & roughness maps for genuine CoD-grade PBR depth & specular glare!
  const asphaltNormal = buildNormalMapFromCanvas(asphaltCanvas, 2.2);
  const asphaltRough = buildRoughnessMap(256, 0.34, 0.92, 701, true);
  const concreteNormal = buildNormalMapFromCanvas(concreteLightCanvas, 2.6);
  const concreteRough = buildRoughnessMap(256, 0.65, 0.94, 702, false);
  const facadeNormal = buildNormalMapFromCanvas(facadeBlueCanvas, 3.0);
  const brickNormal = buildNormalMapFromCanvas(brickCanvas, 3.2);
  const plazaNormal = buildNormalMapFromCanvas(plazaCanvas, 2.4);
  const stairNormal = buildNormalMapFromCanvas(stairCanvas, 3.4);
  const crateNormal = buildNormalMapFromCanvas(crateCanvas, 2.8);

  return {
    asphalt: new THREE.MeshStandardMaterial({
      map: toTexture(asphaltCanvas),
      normalMap: asphaltNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: asphaltRough,
      roughness: 0.92,
      metalness: 0.08,
    }),
    asphaltCrosswalk: new THREE.MeshStandardMaterial({
      map: toTexture(crosswalkCanvas),
      normalMap: asphaltNormal,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: asphaltRough,
      roughness: 0.88,
      metalness: 0.08,
    }),
    sidewalk: new THREE.MeshStandardMaterial({
      map: toTexture(sidewalkCanvas),
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: concreteRough,
      roughness: 0.9,
      metalness: 0.05,
    }),
    concreteLight: new THREE.MeshStandardMaterial({
      map: toTexture(concreteLightCanvas),
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: concreteRough,
      roughness: 0.88,
      metalness: 0.06,
    }),
    concreteDark: new THREE.MeshStandardMaterial({
      map: toTexture(concreteDarkCanvas),
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: concreteRough,
      roughness: 0.82,
      metalness: 0.14,
    }),
    officeFacadeBlue: new THREE.MeshStandardMaterial({
      map: toTexture(facadeBlueCanvas),
      normalMap: facadeNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.24,
      metalness: 0.68,
    }),
    officeFacadeCharcoal: new THREE.MeshStandardMaterial({
      map: toTexture(facadeCharcoalCanvas),
      normalMap: facadeNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.26,
      metalness: 0.64,
    }),
    brickUrban: new THREE.MeshStandardMaterial({
      map: toTexture(brickCanvas),
      normalMap: brickNormal,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: concreteRough,
      roughness: 0.9,
      metalness: 0.04,
    }),
    rooftopTar: new THREE.MeshStandardMaterial({
      map: toTexture(roofCanvas),
      normalMap: asphaltNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 0.92,
      metalness: 0.08,
    }),
    interiorFloor: new THREE.MeshStandardMaterial({
      map: toTexture(interiorFloorCanvas),
      normalMap: plazaNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.52,
      metalness: 0.14,
    }),
    interiorWall: new THREE.MeshStandardMaterial({
      map: toTexture(interiorWallCanvas),
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.88,
      metalness: 0.03,
    }),
    interiorCeiling: new THREE.MeshStandardMaterial({
      color: 0xb2b8c0,
      roughness: 0.92,
      metalness: 0.02,
    }),
    stairMetal: new THREE.MeshStandardMaterial({
      map: toTexture(stairCanvas),
      normalMap: stairNormal,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughness: 0.38,
      metalness: 0.72,
    }),
    steelDark: new THREE.MeshStandardMaterial({
      color: 0x262c34,
      roughness: 0.32,
      metalness: 0.82,
    }),
    barrierHazard: new THREE.MeshStandardMaterial({
      map: toTexture(barrierCanvas),
      normalMap: concreteNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 0.84,
      metalness: 0.1,
    }),
    crateTactical: new THREE.MeshStandardMaterial({
      map: toTexture(crateCanvas),
      normalMap: crateNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.64,
      metalness: 0.28,
    }),
    glassReflective: new THREE.MeshStandardMaterial({
      color: 0x243b4e,
      roughness: 0.08,
      metalness: 0.92,
    }),
    breakableGlass: new THREE.MeshPhysicalMaterial({
      color: 0x8cc6e0,
      transparent: true,
      opacity: 0.36,
      roughness: 0.06,
      metalness: 0.25,
      reflectivity: 0.9,
      side: THREE.DoubleSide,
    }),
    overpassDeck: new THREE.MeshStandardMaterial({
      map: toTexture(asphaltCanvas),
      color: 0xb0b5bc,
      normalMap: asphaltNormal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: asphaltRough,
      roughness: 0.88,
      metalness: 0.08,
    }),
    plazaStone: new THREE.MeshStandardMaterial({
      map: toTexture(plazaCanvas),
      normalMap: plazaNormal,
      normalScale: new THREE.Vector2(0.32, 0.32),
      roughnessMap: concreteRough,
      roughness: 0.78,
      metalness: 0.06,
    }),
    foliage: new THREE.MeshStandardMaterial({
      color: 0x3a5a3a,
      roughness: 0.88,
      metalness: 0.02,
    }),
    vehicleBodyNavy: new THREE.MeshStandardMaterial({
      color: 0x1d2e42,
      roughness: 0.2,
      metalness: 0.78,
    }),
    vehicleBodySilver: new THREE.MeshStandardMaterial({
      color: 0x8d97a3,
      roughness: 0.18,
      metalness: 0.86,
    }),
    vehicleBodyTan: new THREE.MeshStandardMaterial({
      color: 0x736953,
      roughness: 0.38,
      metalness: 0.42,
    }),
    emissiveWarm: new THREE.MeshStandardMaterial({
      color: 0xfff0d4,
      emissive: 0xffc875,
      emissiveIntensity: 1.9,
      roughness: 0.25,
    }),
    emissiveCyan: new THREE.MeshStandardMaterial({
      color: 0x9bf4ff,
      emissive: 0x22d3ee,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    }),
    emissiveAmber: new THREE.MeshStandardMaterial({
      color: 0xffdf99,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.9,
      roughness: 0.25,
    }),
    emissiveRed: new THREE.MeshStandardMaterial({
      color: 0xff7070,
      emissive: 0xef4444,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    }),
  };
}
