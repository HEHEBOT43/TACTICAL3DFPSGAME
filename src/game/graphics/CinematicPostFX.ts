import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/**
 * Builds a Call of Duty: Modern Warfare / Warzone golden-hour atmospheric Rayleigh+Mie Sky
 * and bakes a PMREM Environment Map so gunmetal, glass skyscrapers & vehicles reflect the sky.
 */
export function buildAtmosphericSkyAndIBL(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene
): { sky: Sky; sunDirection: THREE.Vector3; envMap: THREE.Texture } {
  const sky = new Sky();
  sky.scale.setScalar(900);
  scene.add(sky);

  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = 8.5;
  uniforms['rayleigh'].value = 1.4;
  uniforms['mieCoefficient'].value = 0.0032;
  uniforms['mieDirectionalG'].value = 0.78;

  // Dramatic golden-hour low tactical sun (~18 deg elevation, warm directional key light without blowing out sky!)
  const elevation = 18;
  const azimuth = 135;
  const phi = THREE.MathUtils.degToRad(90 - elevation);
  const theta = THREE.MathUtils.degToRad(azimuth);

  const sunDirection = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
  uniforms['sunPosition'].value.copy(sunDirection);

  // Bake sky into PMREM IBL environment reflection map for photorealistic PBR materials!
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new Sky();
  envSky.scale.setScalar(200);
  envSky.material.uniforms['turbidity'].value = 8.5;
  envSky.material.uniforms['rayleigh'].value = 1.4;
  envSky.material.uniforms['mieCoefficient'].value = 0.0032;
  envSky.material.uniforms['mieDirectionalG'].value = 0.78;
  envSky.material.uniforms['sunPosition'].value.copy(sunDirection);
  envScene.add(envSky);

  const renderTarget = pmrem.fromScene(envScene, 0.04);
  const envMap = renderTarget.texture;
  scene.environment = envMap;
  scene.environmentIntensity = 0.58;
  pmrem.dispose();

  return { sky, sunDirection, envMap };
}

/**
 * Call of Duty-inspired Tactical Filmic Color Grading + Crisp Contrast + Subtle Lens Vignette
 * & Dynamic Hit Chromatic Aberration Post-Processing Pass.
 */
export const TacticalColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uContrast: { value: 1.09 },
    uSaturation: { value: 0.9 },
    uVignette: { value: 0.24 },
    uChromatic: { value: 0.0007 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    uniform float uChromatic;
    varying vec2 vUv;

    void main() {
      vec2 dir = vUv - vec2(0.5);
      float dist = length(dir);

      // Subtle tactical optical lens chromatic shift near screen edges (boosted when taking hits)
      vec2 offset = dir * uChromatic * (0.4 + dist * 2.2);
      float r = texture2D(tDiffuse, vUv + offset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - offset).b;
      vec3 col = vec3(r, g, b);

      // Modern Warfare / Warzone split-tone grade: cool steel shadows, warm golden highlights
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.93, 0.98, 1.06);
      vec3 highlightTint = vec3(1.06, 1.01, 0.94);
      col *= mix(shadowTint, highlightTint, smoothstep(0.18, 0.82, luma));

      // Crisp tactical contrast & slight military desaturation
      col = (col - 0.5) * uContrast + 0.5;
      luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Subtle cinematic edge vignette
      float vig = smoothstep(0.98, 0.35, dist * (1.0 + uVignette));
      col *= mix(1.0 - uVignette, 1.0, vig);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

export function createTacticalColorGradePass(): ShaderPass {
  return new ShaderPass(TacticalColorGradeShader);
}
