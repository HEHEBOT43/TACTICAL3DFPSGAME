import { ControllerTelemetry, HapticKind, PhoneControllerPacket } from '../game/net/PhoneControllerHost';
import { getWeaponIconSvg, TACTICAL_ICONS } from '../game/ui/TacticalIcons';

/**
 * Dedicated zero-overhead Phone-as-Controller Web App (?controller=CODE).
 * Uses PUBG Mobile / CoD Mobile pure-icon tactical controls (Bullet Fire, Scope ADS,
 * Sprint-Lock Stick, Jump/Crouch Soldier silhouettes, Reload Bullets, Power Core,
 * Knife Melee, and Weapon Silhouette selector cards) with Gyro Aim & Haptics.
 */
export class PhoneGamepadApp {
  private root: HTMLElement;
  private pairCode: string;
  private ws: WebSocket | null = null;
  private bc: BroadcastChannel | null = null;
  private reconnectTimer: number | null = null;

  private connected = false;
  private hostInMatch = false;
  private hostLoadoutOpen = false;
  private lastPrimaryId = 'm4a1';
  private lastSidearmId = 'p320';
  private hapticsEnabled = true;
  private gyroEnabled = false;
  private lastGyroAlpha: number | null = null;
  private lastGyroBeta: number | null = null;

  // Live continuous state
  private moveX = 0;
  private moveY = 0;
  private sprint = false;
  private fireLeft = false;
  private fireRight = false;
  private ads = false;
  private jump = false;
  private pendingLookDx = 0;
  private pendingLookDy = 0;
  private lastSentSig = '';
  private lastSendMs = 0;

  private joyTouchId: number | null = null;
  private aimTouchId: number | null = null;
  private lastAimX = 0;
  private lastAimY = 0;
  private mouseAimDown = false;
  private lastTouchTapMs = 0;

  // DOM refs
  private dotEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private telWeapEl!: HTMLElement;
  private telHpEl!: HTMLElement;
  private telPowerEl!: HTMLElement;
  private lobbyBannerEl!: HTMLElement;
  private sprintNodeEl!: HTMLElement;
  private gyroBtn!: HTMLButtonElement;
  private hapticBtn!: HTMLButtonElement;
  private weaponCards: HTMLElement[] = [];

  constructor(root: HTMLElement, pairCode: string) {
    this.root = root;
    this.root.style.pointerEvents = 'auto';
    this.pairCode = pairCode.trim().toUpperCase() || 'PAD1';
    this.renderUI();
    this.bindInputs();
    this.connectTransport();

    window.setInterval(() => this.sendTick(), 16);
    window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping', t: performance.now() }));
      }
    }, 20000);
  }

  private renderUI(): void {
    this.root.innerHTML = `
      <div class="pad-root">
        <div class="pad-topbar">
          <div class="pad-brand">
            <span class="pad-status-dot" id="pad-dot"></span>
            <div>
              <div>VANGUARD PAD <span style="color:#38bdf8">#${this.pairCode}</span></div>
              <div id="pad-status" style="font-size:10px;color:#94a3b8;font-weight:700">CONNECTING...</div>
            </div>
          </div>

          <div class="pad-telemetry">
            <span class="pad-tel-pill" id="tel-weap">M4A1-T 30/180</span>
            <span class="pad-tel-pill" id="tel-hp" style="color:#86efac">HP 100</span>
            <span class="pad-tel-pill" id="tel-pwr" style="color:#7dd3fc">JET-BOOST</span>
          </div>

          <div class="pad-top-actions">
            <button class="pad-icon-mini" id="btn-gyro" title="Toggle Gyroscope Aim" aria-label="Gyroscope Aim">${TACTICAL_ICONS.gyroIcon}</button>
            <button class="pad-icon-mini active" id="btn-haptic" title="Toggle Vibration Haptics" aria-label="Vibration">${TACTICAL_ICONS.vibrateIcon}</button>
            <button class="pad-icon-mini" id="btn-fs" title="Fullscreen" aria-label="Fullscreen">${TACTICAL_ICONS.fullscreenIcon}</button>
          </div>
        </div>

        <div class="pad-lobby-banner" id="pad-lobby-banner">
          <span id="pad-banner-text">LAPTOP IN LOBBY</span>
          <button class="pad-deploy-btn" id="btn-pad-deploy">DEPLOY SOLO OPS</button>
        </div>

        <div class="pad-surface">
          <div class="pad-aim-zone" id="pad-aim-pad">
            <div class="pad-aim-hint">DRAG TO AIM</div>
          </div>

          <!-- Top-Left 4-Finger Claw Bullet Fire Trigger -->
          <button class="pad-sym-btn pb-fire-left" id="pb-fire-left" title="Fire" aria-label="Fire">${TACTICAL_ICONS.bulletFire}</button>

          <!-- Top-Right Scope Crosshair ADS Trigger -->
          <button class="pad-sym-btn pb-ads" id="pb-ads" title="Aim Down Sights" aria-label="ADS">${TACTICAL_ICONS.scopeAds}</button>

          <!-- Left Analog Joystick + Upward Sprint Runner Indicator -->
          <div class="pad-stick-wrap">
            <div class="pad-sprint-rail"></div>
            <div class="pad-sprint-node" id="pad-sprint-node">${TACTICAL_ICONS.sprintRunner}</div>
            <div class="pad-stick-base" id="pad-stick-base">
              <div class="pad-stick-ring"></div>
              <div class="pad-stick-knob" id="pad-stick-knob"></div>
            </div>
          </div>

          <!-- Right-Side Iconic Tactical Action Cluster -->
          <button class="pad-sym-btn pb-melee" id="pb-melee" title="Melee" aria-label="Melee">${TACTICAL_ICONS.meleeKnife}</button>
          <button class="pad-sym-btn pb-jump" id="pb-jump" title="Jump / Jet-Boost" aria-label="Jump">${TACTICAL_ICONS.jumpSoldier}</button>
          <button class="pad-sym-btn pb-crouch" id="pb-crouch" title="Crouch" aria-label="Crouch">${TACTICAL_ICONS.crouchSoldier}</button>
          <button class="pad-sym-btn pb-power" id="pb-power" title="Activate Power" aria-label="Power">${TACTICAL_ICONS.powerAbility}</button>
          <button class="pad-sym-btn pb-reload" id="pb-reload" title="Reload" aria-label="Reload">${TACTICAL_ICONS.reloadBullets}</button>
          <button class="pad-sym-btn pb-fire-right" id="pb-fire" title="Fire" aria-label="Fire">${TACTICAL_ICONS.bulletFire}</button>

          <!-- Bottom-Center Strict 2-Weapon Loadout Tray (Slot 1 Primary + Slot 2 Sidearm) -->
          <div class="pad-weapon-tray">
            <button class="pad-w-card active" data-slot="1" id="pad-slot-1" title="Primary Weapon" aria-label="Slot 1 Primary">${TACTICAL_ICONS.weaponRifle}</button>
            <button class="pad-w-card" data-slot="2" id="pad-slot-2" title="Sidearm" aria-label="Slot 2 Sidearm">${TACTICAL_ICONS.weaponPistol}</button>
          </div>
        </div>
      </div>
    `;

    this.dotEl = this.root.querySelector('#pad-dot')!;
    this.statusEl = this.root.querySelector('#pad-status')!;
    this.telWeapEl = this.root.querySelector('#tel-weap')!;
    this.telHpEl = this.root.querySelector('#tel-hp')!;
    this.telPowerEl = this.root.querySelector('#tel-pwr')!;
    this.lobbyBannerEl = this.root.querySelector('#pad-lobby-banner')!;
    this.sprintNodeEl = this.root.querySelector('#pad-sprint-node')!;
    this.gyroBtn = this.root.querySelector('#btn-gyro') as HTMLButtonElement;
    this.hapticBtn = this.root.querySelector('#btn-haptic') as HTMLButtonElement;
    this.weaponCards = Array.from(this.root.querySelectorAll('.pad-w-card'));
  }

  private getDeviceLabel(): string {
    return /Android/i.test(navigator.userAgent)
      ? 'Android Phone Pad'
      : /iPhone|iPad/i.test(navigator.userAgent)
        ? 'iPhone / iPad Pad'
        : 'Web Phone Pad';
  }

  private connectTransport(): void {
    const deviceLabel = this.getDeviceLabel();
    if (!this.bc && typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`vanguard_ctrl_${this.pairCode}`);
      this.bc.onmessage = (ev) => this.handleHostMessage(ev.data, 'LOCAL TAB');
      this.bc.postMessage({ type: 'ctrl_pad_join', code: this.pairCode, device: deviceLabel });
    }
    this.connectWs(deviceLabel);
  }

  private connectWs(deviceLabel: string): void {
    const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const baseWs = envUrl || `${proto}//${window.location.host}/ws`;
    const sep = baseWs.includes('?') ? '&' : '?';
    const wsUrl = `${baseWs}${sep}ctrl=${encodeURIComponent(this.pairCode)}`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'ctrl_pad_join', code: this.pairCode, device: deviceLabel }));
      };
      ws.onmessage = (ev) => {
        try {
          this.handleHostMessage(JSON.parse(String(ev.data)), 'LIVE LINK');
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        this.setStatus(false, 'RECONNECTING...');
        if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = window.setTimeout(() => this.connectWs(deviceLabel), 2000);
      };
      ws.onerror = () => {
        // reconnect handled in onclose
      };
    } catch {
      // ignore
    }
  }

  private handleHostMessage(msg: Record<string, unknown>, modeLabel: string): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ctrl_paired') {
      const online = msg.hostOnline !== false;
      this.setStatus(online, online ? `PAIRED • ${modeLabel}` : 'WAITING FOR LAPTOP...');
      this.lobbyBannerEl.classList.toggle('visible', online && !this.hostInMatch);
    } else if (msg.type === 'ctrl_host_disconnected') {
      this.setStatus(false, 'LAPTOP DISCONNECTED');
      this.lobbyBannerEl.classList.remove('visible');
    } else if (msg.type === 'ctrl_haptic') {
      this.triggerHaptic(msg.kind as HapticKind);
    } else if (msg.type === 'ctrl_telemetry' && msg.data) {
      if (!this.connected) this.setStatus(true, `PAIRED • ${modeLabel}`);
      this.updateTelemetry(msg.data as ControllerTelemetry);
    }
  }

  private setStatus(connected: boolean, text: string): void {
    this.connected = connected;
    this.dotEl.classList.toggle('connected', connected);
    this.statusEl.textContent = text;
  }

  private updateTelemetry(t: ControllerTelemetry): void {
    this.hostInMatch = t.inMatch !== false;
    this.hostLoadoutOpen = Boolean(t.loadoutOpen);
    const showBanner = this.connected && (!this.hostInMatch || this.hostLoadoutOpen);
    this.lobbyBannerEl.classList.toggle('visible', showBanner);
    const bannerTxt = this.root.querySelector('#pad-banner-text');
    const bannerBtn = this.root.querySelector('#btn-pad-deploy');
    if (bannerTxt && bannerBtn) {
      if (!this.hostInMatch) {
        bannerTxt.textContent = 'LAPTOP IN LOBBY';
        bannerBtn.textContent = 'DEPLOY SOLO OPS';
      } else if (this.hostLoadoutOpen) {
        bannerTxt.textContent = 'CHOOSE WEAPONS ON LAPTOP';
        bannerBtn.textContent = 'CONFIRM LOADOUT';
      }
    }

    this.telWeapEl.textContent = `${t.weaponName} ${t.mag}/${t.reserve}`;
    this.telHpEl.textContent =
      t.shield > 0
        ? `HP ${Math.ceil(t.hp)} • SHD ${Math.ceil(t.shield)}`
        : `HP ${Math.ceil(t.hp)} • ARM ${Math.ceil(t.armor)}`;
    this.telPowerEl.textContent = t.powerName || 'NO MODULE';

    // Sync equipped Primary (Slot 1) and Sidearm (Slot 2) silhouettes dynamically!
    if (t.primaryId && t.primaryId !== this.lastPrimaryId) {
      this.lastPrimaryId = t.primaryId;
      const c1 = this.root.querySelector('#pad-slot-1');
      if (c1) c1.innerHTML = getWeaponIconSvg(t.primaryId);
    }
    if (t.sidearmId && t.sidearmId !== this.lastSidearmId) {
      this.lastSidearmId = t.sidearmId;
      const c2 = this.root.querySelector('#pad-slot-2');
      if (c2) c2.innerHTML = getWeaponIconSvg(t.sidearmId);
    }
    for (const card of this.weaponCards) {
      const slotNum = Number(card.dataset.slot);
      card.classList.toggle('active', slotNum === (t.activeSlot || 1));
    }
  }

  private triggerHaptic(kind: HapticKind): void {
    if (!this.hapticsEnabled || typeof navigator.vibrate !== 'function') return;
    if (kind === 'shot') navigator.vibrate(14);
    else if (kind === 'hit') navigator.vibrate(28);
    else if (kind === 'kill') navigator.vibrate([35, 25, 55]);
    else if (kind === 'damage') navigator.vibrate(65);
    else if (kind === 'power') navigator.vibrate([22, 18, 22]);
  }

  private isFiring(): boolean {
    return this.fireLeft || this.fireRight;
  }

  private sendPacket(packet: PhoneControllerPacket): void {
    const msg = { type: 'ctrl_input', input: packet };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
    if (this.bc) {
      this.bc.postMessage(msg);
    }
  }

  private sendTick(): void {
    const dx = Math.round(this.pendingLookDx * 100) / 100;
    const dy = Math.round(this.pendingLookDy * 100) / 100;
    this.pendingLookDx = 0;
    this.pendingLookDy = 0;

    const mx = Math.round(this.moveX * 100) / 100;
    const my = Math.round(this.moveY * 100) / 100;
    const fire = this.isFiring();
    const sig = `${mx},${my},${this.sprint ? 1 : 0},${fire ? 1 : 0},${this.ads ? 1 : 0},${this.jump ? 1 : 0}`;
    const now = performance.now();

    if (dx === 0 && dy === 0 && sig === this.lastSentSig && now - this.lastSendMs < 250) {
      return;
    }
    this.lastSentSig = sig;
    this.lastSendMs = now;

    this.sendPacket({
      moveX: mx,
      moveY: my,
      sprint: this.sprint,
      lookDx: dx,
      lookDy: dy,
      fire,
      ads: this.ads,
      jump: this.jump,
    });
  }

  private sendDiscreteAction(action: NonNullable<PhoneControllerPacket['action']>): void {
    this.triggerHaptic('power');
    this.sendPacket({
      moveX: this.moveX,
      moveY: this.moveY,
      sprint: this.sprint,
      lookDx: 0,
      lookDy: 0,
      fire: this.isFiring(),
      ads: this.ads,
      jump: this.jump,
      action,
    });
  }

  private bindInputs(): void {
    const stickBase = this.root.querySelector('#pad-stick-base') as HTMLElement;
    const stickKnob = this.root.querySelector('#pad-stick-knob') as HTMLElement;
    const aimPad = this.root.querySelector('#pad-aim-pad') as HTMLElement;

    const updateStick = (clientX: number, clientY: number) => {
      const rect = stickBase.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.42;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > maxR) {
        dx = (dx / d) * maxR;
        dy = (dy / d) * maxR;
      }
      stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.moveX = dx / maxR;
      this.moveY = -dy / maxR;
      this.sprint = d / maxR > 0.78 && this.moveY > 0.45;
      this.sprintNodeEl.classList.toggle('sprinting', this.sprint);
    };

    const resetStick = () => {
      this.joyTouchId = null;
      stickKnob.style.transform = 'translate(0px, 0px)';
      this.moveX = 0;
      this.moveY = 0;
      this.sprint = false;
      this.sprintNodeEl.classList.remove('sprinting');
    };

    stickBase.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.joyTouchId !== null) return;
      const t = e.changedTouches[0];
      this.joyTouchId = t.identifier;
      updateStick(t.clientX, t.clientY);
    }, { passive: false });

    stickBase.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) {
          updateStick(e.changedTouches[i].clientX, e.changedTouches[i].clientY);
        }
      }
    }, { passive: false });

    stickBase.addEventListener('touchend', (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) resetStick();
      }
    });
    stickBase.addEventListener('touchcancel', resetStick);

    let stickMouse = false;
    stickBase.addEventListener('mousedown', (e) => { stickMouse = true; updateStick(e.clientX, e.clientY); });
    window.addEventListener('mousemove', (e) => { if (stickMouse) updateStick(e.clientX, e.clientY); });
    window.addEventListener('mouseup', () => { if (stickMouse) { stickMouse = false; resetStick(); } });

    // Full-surface Aim Trackpad (open area behind buttons)
    aimPad.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.aimTouchId !== null) return;
      const t = e.changedTouches[0];
      this.aimTouchId = t.identifier;
      this.lastAimX = t.clientX;
      this.lastAimY = t.clientY;
    }, { passive: false });

    aimPad.addEventListener('touchmove', (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.aimTouchId) {
          e.preventDefault();
          this.pendingLookDx += (t.clientX - this.lastAimX) * 1.65;
          this.pendingLookDy += (t.clientY - this.lastAimY) * 1.5;
          this.lastAimX = t.clientX;
          this.lastAimY = t.clientY;
        }
      }
    }, { passive: false });

    const endAim = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.aimTouchId) this.aimTouchId = null;
      }
    };
    aimPad.addEventListener('touchend', endAim);
    aimPad.addEventListener('touchcancel', endAim);

    aimPad.addEventListener('mousedown', (e) => {
      this.mouseAimDown = true;
      this.lastAimX = e.clientX;
      this.lastAimY = e.clientY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.mouseAimDown) return;
      this.pendingLookDx += (e.clientX - this.lastAimX) * 1.4;
      this.pendingLookDy += (e.clientY - this.lastAimY) * 1.4;
      this.lastAimX = e.clientX;
      this.lastAimY = e.clientY;
    });
    window.addEventListener('mouseup', () => { this.mouseAimDown = false; });

    // Hold buttons: Left Claw Fire, Right Fire, Jump/Jet
    const bindHold = (sel: string, setter: (v: boolean) => void) => {
      const el = this.root.querySelector(sel) as HTMLElement;
      const set = (on: boolean) => {
        setter(on);
        el.classList.toggle('active', on);
      };
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.lastTouchTapMs = performance.now();
        set(true);
      }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); set(false); }, { passive: false });
      el.addEventListener('touchcancel', () => set(false));
      el.addEventListener('mousedown', (e) => {
        if (performance.now() - this.lastTouchTapMs < 500) return;
        e.preventDefault();
        set(true);
      });
      el.addEventListener('mouseup', () => set(false));
      el.addEventListener('mouseleave', () => set(false));
    };
    bindHold('#pb-fire-left', (v) => { this.fireLeft = v; });
    bindHold('#pb-fire', (v) => { this.fireRight = v; });
    bindHold('#pb-jump', (v) => { this.jump = v; });

    // ADS Scope button (toggle on tap for smooth mobile aiming!)
    const adsEl = this.root.querySelector('#pb-ads') as HTMLElement;
    const toggleAds = () => {
      this.ads = !this.ads;
      adsEl.classList.toggle('active', this.ads);
      this.triggerHaptic('power');
    };
    adsEl.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.lastTouchTapMs = performance.now();
      toggleAds();
    }, { passive: false });
    adsEl.addEventListener('click', (e) => {
      if (performance.now() - this.lastTouchTapMs < 500) return;
      e.preventDefault();
      toggleAds();
    });

    // Discrete action icon buttons
    const bindTap = (sel: string, action: NonNullable<PhoneControllerPacket['action']>) => {
      const el = this.root.querySelector(sel) as HTMLElement;
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.lastTouchTapMs = performance.now();
        this.sendDiscreteAction(action);
      }, { passive: false });
      el.addEventListener('click', (e) => {
        if (performance.now() - this.lastTouchTapMs < 500) return;
        e.preventDefault();
        this.sendDiscreteAction(action);
      });
    };
    bindTap('#pb-power', 'power');
    bindTap('#pb-reload', 'reload');
    bindTap('#pb-crouch', 'crouch');
    bindTap('#pb-melee', 'melee');

    const deployBtn = this.root.querySelector('#btn-pad-deploy') as HTMLElement;
    const handleBannerAction = () => {
      this.sendDiscreteAction(this.hostLoadoutOpen ? 'confirm_loadout' : 'deploy_solo');
    };
    deployBtn.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this.lastTouchTapMs = performance.now();
      handleBannerAction();
    }, { passive: false });
    deployBtn.addEventListener('click', (e) => {
      if (performance.now() - this.lastTouchTapMs < 500) return;
      e.preventDefault();
      handleBannerAction();
    });

    // Bottom-center Weapon Silhouette Selector Cards
    for (const card of this.weaponCards) {
      const slot = card.dataset.slot;
      const act = `weapon_${slot}` as NonNullable<PhoneControllerPacket['action']>;
      card.addEventListener('touchstart', (e) => {
        e.preventDefault();
        this.lastTouchTapMs = performance.now();
        this.sendDiscreteAction(act);
      }, { passive: false });
      card.addEventListener('click', (e) => {
        if (performance.now() - this.lastTouchTapMs < 500) return;
        e.preventDefault();
        this.sendDiscreteAction(act);
      });
    }

    // Gyroscope Aim toggle
    this.gyroBtn.addEventListener('click', async () => {
      if (!this.gyroEnabled) {
        const DevOrient = DeviceOrientationEvent as unknown as {
          requestPermission?: () => Promise<string>;
        };
        if (typeof DevOrient?.requestPermission === 'function') {
          try {
            const res = await DevOrient.requestPermission();
            if (res !== 'granted') return;
          } catch {
            return;
          }
        }
        this.gyroEnabled = true;
        this.lastGyroAlpha = null;
        this.lastGyroBeta = null;
      } else {
        this.gyroEnabled = false;
      }
      this.gyroBtn.classList.toggle('active', this.gyroEnabled);
    });

    window.addEventListener('deviceorientation', (e) => {
      if (!this.gyroEnabled || e.alpha === null || e.beta === null) return;
      if (this.lastGyroAlpha !== null && this.lastGyroBeta !== null) {
        let dAlpha = e.alpha - this.lastGyroAlpha;
        if (dAlpha > 180) dAlpha -= 360;
        if (dAlpha < -180) dAlpha += 360;
        const dBeta = e.beta - this.lastGyroBeta;
        this.pendingLookDx += -dAlpha * 5.2;
        this.pendingLookDy += -dBeta * 4.5;
      }
      this.lastGyroAlpha = e.alpha;
      this.lastGyroBeta = e.beta;
    });

    this.hapticBtn.addEventListener('click', () => {
      this.hapticsEnabled = !this.hapticsEnabled;
      this.hapticBtn.classList.toggle('active', this.hapticsEnabled);
    });

    this.root.querySelector('#btn-fs')!.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.();
      } else {
        void document.exitFullscreen?.();
      }
    });
  }
}
