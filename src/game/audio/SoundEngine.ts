import * as THREE from 'three';
import { SurfaceType, WeaponId } from '../types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private indoorDelay: DelayNode | null = null;
  private indoorFeedback: GainNode | null = null;
  private indoorSend: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private volume = 0.72;
  private muted = false;
  private listenerPos = new THREE.Vector3();
  private listenerRight = new THREE.Vector3(1, 0, 0);
  private listenerIndoors = false;

  // Continuous jetpack thruster nodes
  private jetOsc: OscillatorNode | null = null;
  private jetNoise: AudioBufferSourceNode | null = null;
  private jetGain: GainNode | null = null;
  private jetActive = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);

      // Subtle indoor acoustic slapback reverb bus
      this.indoorDelay = this.ctx.createDelay(0.5);
      this.indoorDelay.delayTime.value = 0.068;
      this.indoorFeedback = this.ctx.createGain();
      this.indoorFeedback.gain.value = 0.34;
      const indoorFilter = this.ctx.createBiquadFilter();
      indoorFilter.type = 'lowpass';
      indoorFilter.frequency.value = 1900;
      this.indoorSend = this.ctx.createGain();
      this.indoorSend.gain.value = 0.28;

      this.indoorSend.connect(this.indoorDelay);
      this.indoorDelay.connect(indoorFilter);
      indoorFilter.connect(this.indoorFeedback);
      this.indoorFeedback.connect(this.indoorDelay);
      indoorFilter.connect(this.masterGain);

      this.createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private createNoiseBuffer(): void {
    if (!this.ctx) return;
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateListener(pos: THREE.Vector3, forward: THREE.Vector3, indoors: boolean): void {
    this.listenerPos.copy(pos);
    this.listenerRight.set(-forward.z, 0, forward.x).normalize();
    this.listenerIndoors = indoors;
  }

  private spatialParams(sourcePos?: THREE.Vector3, maxDist = 115): { gain: number; pan: number } {
    if (!sourcePos) return { gain: 1, pan: 0 };
    const dx = sourcePos.x - this.listenerPos.x;
    const dy = sourcePos.y - this.listenerPos.y;
    const dz = sourcePos.z - this.listenerPos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= maxDist) return { gain: 0, pan: 0 };
    const atten = Math.pow(1 - dist / maxDist, 1.85);
    const invD = dist > 0.01 ? 1 / dist : 0;
    const pan = Math.max(-1, Math.min(1, (dx * this.listenerRight.x + dz * this.listenerRight.z) * invD));
    return { gain: atten, pan };
  }

  private createOutputChain(pan: number, gainVal: number, useIndoorEcho: boolean): GainNode | null {
    if (!this.ctx || !this.masterGain || gainVal <= 0.004) return null;
    const g = this.ctx.createGain();
    g.gain.value = gainVal;

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = pan;
      g.connect(panner);
      panner.connect(this.masterGain);
      if (useIndoorEcho && this.indoorSend) {
        panner.connect(this.indoorSend);
      }
    } else {
      g.connect(this.masterGain);
      if (useIndoorEcho && this.indoorSend) {
        g.connect(this.indoorSend);
      }
    }
    return g;
  }

  public playGunshot(weaponId: WeaponId, sourcePos?: THREE.Vector3, shooterIndoors = false): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const { gain, pan } = this.spatialParams(sourcePos, weaponId === 'p320' ? 58 : 130);
    if (gain <= 0.005) return;

    const now = this.ctx.currentTime;
    const isIndoor = this.listenerIndoors || shooterIndoors;
    const out = this.createOutputChain(pan, gain, isIndoor);
    if (!out) return;

    // Noise burst (muzzle blast)
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();

    // Low thump oscillator
    const osc = this.ctx.createOscillator();
    const oscEnv = this.ctx.createGain();

    if (weaponId === 'ax50') {
      // Thunderous .50 Cal Sniper crack + deep sub-bass tail
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + 0.42);

      env.gain.setValueAtTime(0.95, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.46);

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(30, now + 0.24);
      oscEnv.gain.setValueAtTime(0.9, now);
      oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    } else if (weaponId === 'mk14' || weaponId === 'ak74') {
      // Heavy punchy rifle / DMR bark
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(weaponId === 'mk14' ? 1650 : 1280, now);
      filter.frequency.exponentialRampToValueAtTime(260, now + 0.19);
      filter.Q.value = 0.65;

      env.gain.setValueAtTime(0.72, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(145, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + 0.11);
      oscEnv.gain.setValueAtTime(0.68, now);
      oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    } else if (weaponId === 'm4a1') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1450, now);
      filter.frequency.exponentialRampToValueAtTime(340, now + 0.14);
      filter.Q.value = 0.7;

      env.gain.setValueAtTime(0.62, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(170, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.085);
      oscEnv.gain.setValueAtTime(0.55, now);
      oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    } else if (weaponId === 'mp7' || weaponId === 'g18') {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.frequency.exponentialRampToValueAtTime(540, now + 0.085);
      filter.Q.value = 1.0;

      env.gain.setValueAtTime(0.45, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(250, now);
      osc.frequency.exponentialRampToValueAtTime(78, now + 0.055);
      oscEnv.gain.setValueAtTime(0.32, now);
      oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    } else if (weaponId === 'm870' || weaponId === 'deagle') {
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(weaponId === 'deagle' ? 1850 : 1250, now);
      filter.frequency.exponentialRampToValueAtTime(190, now + 0.28);

      env.gain.setValueAtTime(0.88, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.31);

      osc.type = 'sine';
      osc.frequency.setValueAtTime(weaponId === 'deagle' ? 155 : 125, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.16);
      oscEnv.gain.setValueAtTime(0.82, now);
      oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    } else {
      // P320 suppressed tactical crisp "thwip"
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2800, now);
      filter.frequency.exponentialRampToValueAtTime(900, now + 0.06);
      filter.Q.value = 1.8;

      env.gain.setValueAtTime(0.28, now);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

      osc.type = 'sine';
      osc.frequency.setValueAtTime(310, now);
      osc.frequency.exponentialRampToValueAtTime(110, now + 0.045);
      oscEnv.gain.setValueAtTime(0.22, now);
      oscEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    }

    noise.connect(filter);
    filter.connect(env);
    env.connect(out);
    osc.connect(oscEnv);
    oscEnv.connect(out);

    noise.start(now);
    noise.stop(now + 0.48);
    osc.start(now);
    osc.stop(now + 0.28);
  }

  public playMelee(): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const out = this.createOutputChain(0, 0.45, this.listenerIndoors);
    if (!out) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(500, now);
    bp.frequency.exponentialRampToValueAtTime(1600, now + 0.08);
    bp.frequency.exponentialRampToValueAtTime(300, now + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.55, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    src.connect(bp);
    bp.connect(g);
    g.connect(out);
    src.start(now);
    src.stop(now + 0.2);
  }

  public playReload(stage: 'start' | 'end'): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const out = this.createOutputChain(0.15, 0.32, this.listenerIndoors);
    if (!out) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    if (stage === 'start') {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(210, now + 0.07);
    } else {
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.setValueAtTime(640, now + 0.05);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.11);
    }
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playFootstep(surface: SurfaceType, sprinting: boolean, stealthed: boolean, pos?: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const { gain, pan } = this.spatialParams(pos, 32);
    const baseGain = (sprinting ? 0.24 : 0.14) * (stealthed ? 0.22 : 1.0) * gain;
    const out = this.createOutputChain(pan, baseGain, this.listenerIndoors);
    if (!out) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = surface === 'metal' ? 'bandpass' : 'lowpass';
    f.frequency.value = surface === 'metal' ? 1150 : surface === 'interior' ? 680 : 420;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.85, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(now);
    src.stop(now + 0.085);
  }

  public playImpact(surface: SurfaceType, pos: THREE.Vector3): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const { gain, pan } = this.spatialParams(pos, 75);
    if (gain <= 0.01) return;
    const out = this.createOutputChain(pan, gain * 0.45, this.listenerIndoors);
    if (!out) return;
    const now = this.ctx.currentTime;

    if (surface === 'glass') {
      // Shimmering high-frequency glass shatter burst
      for (let i = 0; i < 4; i++) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(2200 + i * 740 + Math.random() * 450, now + i * 0.018);
        osc.frequency.exponentialRampToValueAtTime(900, now + 0.16 + i * 0.02);
        g.gain.setValueAtTime(0.28, now + i * 0.018);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.18 + i * 0.02);
        osc.connect(g);
        g.connect(out);
        osc.start(now + i * 0.018);
        osc.stop(now + 0.22 + i * 0.02);
      }
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3400;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.55, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      n.connect(hp);
      hp.connect(ng);
      ng.connect(out);
      n.start(now);
      n.stop(now + 0.24);
      return;
    }

    if (surface === 'metal') {
      // Metallic ricochet ping
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1600 + Math.random() * 700, now);
      osc.frequency.exponentialRampToValueAtTime(720, now + 0.14);
      g.gain.setValueAtTime(0.35, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.16);
      return;
    }

    // Concrete/asphalt thud
    const n = this.ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 880;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    n.connect(lp);
    lp.connect(g);
    g.connect(out);
    n.start(now);
    n.stop(now + 0.09);
  }

  public playHitMarker(type: 'body' | 'headshot' | 'shield' | 'kill'): void {
    if (!this.ctx) return;
    const out = this.createOutputChain(0, 0.42, false);
    if (!out) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();

    if (type === 'body') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1400, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.045);
      g.gain.setValueAtTime(0.45, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    } else if (type === 'headshot') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2150, now);
      osc.frequency.exponentialRampToValueAtTime(1450, now + 0.09);
      g.gain.setValueAtTime(0.65, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    } else if (type === 'shield') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(1680, now + 0.09);
      g.gain.setValueAtTime(0.4, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    } else {
      // Kill confirm harmonic double chime
      osc.type = 'sine';
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.setValueAtTime(1020, now + 0.06);
      g.gain.setValueAtTime(0.55, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    }

    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playPowerPickup(): void {
    if (!this.ctx) return;
    const out = this.createOutputChain(0, 0.36, false);
    if (!out) return;
    const now = this.ctx.currentTime;
    const freqs = [523.25, 659.25, 1046.5];
    freqs.forEach((f, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.055);
      g.gain.setValueAtTime(0.32, now + idx * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.055 + 0.2);
      osc.connect(g);
      g.connect(out);
      osc.start(now + idx * 0.055);
      osc.stop(now + idx * 0.055 + 0.22);
    });
  }

  public playPowerActivate(
    powerId: 'flight' | 'speed' | 'shield' | 'holoclone' | 'recon' | 'stealth'
  ): void {
    if (!this.ctx) return;
    const out = this.createOutputChain(0, 0.45, false);
    if (!out) return;
    const now = this.ctx.currentTime;

    if (powerId === 'recon') {
      // Deep sonar tactical scan sweep
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1280, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.65);
      g.gain.setValueAtTime(0.5, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.75);
      return;
    }

    if (powerId === 'stealth') {
      // Shimmering optical phase-out sweep
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc1.type = 'sine';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(980, now);
      osc1.frequency.exponentialRampToValueAtTime(260, now + 0.42);
      osc2.frequency.setValueAtTime(1010, now);
      osc2.frequency.exponentialRampToValueAtTime(275, now + 0.42);
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc1.connect(g);
      osc2.connect(g);
      g.connect(out);
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.48);
      osc2.stop(now + 0.48);
      return;
    }

    if (powerId === 'shield') {
      // Energy dome power-up hum
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(300, now);
      lp.frequency.exponentialRampToValueAtTime(1800, now + 0.3);
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.35);
      g.gain.setValueAtTime(0.36, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      osc.connect(lp);
      lp.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.45);
      return;
    }

    if (powerId === 'holoclone') {
      // Digital holographic projection deploy glitch
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.setValueAtTime(1240, now + 0.05);
      osc.frequency.setValueAtTime(860, now + 0.1);
      osc.frequency.exponentialRampToValueAtTime(1600, now + 0.22);
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.28);
      return;
    }

    // Speed or Flight ignition whoosh
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.3);
    g.gain.setValueAtTime(0.3, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + 0.38);
  }

  public setJetpackThrust(active: boolean): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    if (active === this.jetActive) return;
    this.jetActive = active;
    const now = this.ctx.currentTime;

    if (active) {
      this.jetGain = this.ctx.createGain();
      this.jetGain.gain.setValueAtTime(0.001, now);
      this.jetGain.gain.linearRampToValueAtTime(0.22, now + 0.1);
      this.jetGain.connect(this.masterGain);

      this.jetOsc = this.ctx.createOscillator();
      this.jetOsc.type = 'sawtooth';
      this.jetOsc.frequency.value = 105;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 340;
      this.jetOsc.connect(lp);
      lp.connect(this.jetGain);
      this.jetOsc.start(now);

      this.jetNoise = this.ctx.createBufferSource();
      this.jetNoise.buffer = this.noiseBuffer;
      this.jetNoise.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 620;
      bp.Q.value = 0.8;
      this.jetNoise.connect(bp);
      bp.connect(this.jetGain);
      this.jetNoise.start(now);
    } else {
      const g = this.jetGain;
      const o = this.jetOsc;
      const n = this.jetNoise;
      this.jetGain = null;
      this.jetOsc = null;
      this.jetNoise = null;
      if (g) {
        g.gain.setTargetAtTime(0.0001, now, 0.04);
      }
      setTimeout(() => {
        try {
          o?.stop();
          n?.stop();
          g?.disconnect();
        } catch {
          // ignore already stopped
        }
      }, 180);
    }
  }
}
