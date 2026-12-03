import * as THREE from 'three';
import QRCode from 'qrcode';
import { getWeaponIconSvg, TACTICAL_ICONS } from './TacticalIcons';
import {
  GameMode,
  getActiveTeams,
  KillFeedEntry,
  MatchType,
  MinimapBuildingFootprint,
  NetTransportMode,
  PerformanceStats,
  QualityPreset,
  ScoreboardEntry,
  TEAM_CONFIGS,
  TeamCount,
  TeamId,
  WeaponId,
  WeaponSpec,
} from '../types';
import { PRIMARY_WEAPONS, SIDEARM_WEAPONS } from '../weapons/WeaponDefinitions';
import { PowerHudSnapshot, WorldPowerPickup } from '../powers/PowerManager';
import { FlagHudSnapshot } from '../modes/CaptureTheFlagManager';
import { TouchInputState } from '../player/PlayerController';

export interface StartGameConfig {
  mode: GameMode;
  matchType: MatchType;
  teamCount: TeamCount;
  totalCombatants: number;
  playerName: string;
  roomCode: string;
  starterPrimary: WeaponId;
  starterSidearm: WeaponId;
  quality: QualityPreset;
  touchEnabled: boolean;
}

export interface MatchEndSummary {
  matchType: MatchType;
  teamCount: TeamCount;
  localTeam: TeamId;
  winnerTeam: TeamId | 'draw';
  teamScores: Record<TeamId, number>;
  localKills: number;
  localDeaths: number;
  localCaptures: number;
  topPlayers: ScoreboardEntry[];
}

export interface ReconTargetMarker {
  id: string;
  name: string;
  worldPos: THREE.Vector3;
}

export interface PhoneControllerInfo {
  pairCode: string;
  usbUrl: string;
  lanUrl: string;
  connected: boolean;
  deviceName: string;
}

export interface HUDCallbacks {
  onStartGame: (cfg: StartGameConfig) => void;
  onRematch: () => void;
  onConfirmSpawnLoadout: (primaryId: WeaponId, sidearmId: WeaponId) => void;
  onResumeGame: () => void;
  onReturnToLobby: () => void;
  onQualityChange: (preset: QualityPreset) => void;
  onVolumeChange: (vol: number) => void;
  onMuteToggle: () => boolean;
  onSensitivityChange: (sens: number) => void;
  onTouchToggle: (enabled: boolean) => void;
  onCopyInviteLink: () => string;
  onGetPhoneControllerInfo: () => PhoneControllerInfo;
  onTouchLookDelta: (dx: number, dy: number) => void;
  onTouchWeaponCycle: () => void;
  onTouchPowerActivate: () => void;
  onTouchReload: () => void;
  onTouchCrouchToggle: () => void;
  onRequestPointerLock: () => void;
}

export class HUDManager {
  private root: HTMLElement;
  private cb: HUDCallbacks;
  private minimapBuildings: MinimapBuildingFootprint[] = [];

  // Cached DOM references
  private hudLayer!: HTMLElement;
  private lobbyModal!: HTMLElement;
  private pauseModal!: HTMLElement;
  private loadoutModal!: HTMLElement;
  private matchEndModal!: HTMLElement;
  private scoreboardEl!: HTMLElement;
  private pointerPrompt!: HTMLElement;
  private deathOverlay!: HTMLElement;
  private touchLayer!: HTMLElement;
  private scopeOverlay!: HTMLElement;
  private scopeZoomBadge!: HTMLElement;

  private teamScoresWrap!: HTMLElement;
  private matchTimerEl!: HTMLElement;
  private ctfStripEl!: HTMLElement;
  private ctfCarryEl!: HTMLElement;

  private selectedLoadoutPrimary: WeaponId = 'm4a1';
  private selectedLoadoutSidearm: WeaponId = 'p320';

  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;

  private zoneText!: HTMLElement;
  private indoorBadge!: HTMLElement;
  private kdKills!: HTMLElement;
  private kdDeaths!: HTMLElement;
  private roomBadge!: HTMLElement;
  private toastEl!: HTMLElement;
  private perfBox!: HTMLElement;
  private killFeedEl!: HTMLElement;
  private muteBtn!: HTMLButtonElement;

  private chTop!: HTMLElement;
  private chBot!: HTMLElement;
  private chLeft!: HTMLElement;
  private chRight!: HTMLElement;
  private reticleEl!: HTMLElement;
  private hitmarkerEl!: HTMLElement;
  private damageArrowEl!: HTMLElement;
  private reconContainer!: HTMLElement;

  private hpBar!: HTMLElement;
  private hpVal!: HTMLElement;
  private armorBar!: HTMLElement;
  private armorVal!: HTMLElement;
  private shieldRow!: HTMLElement;
  private shieldBar!: HTMLElement;
  private shieldVal!: HTMLElement;

  private powerTitle!: HTMLElement;
  private powerKey!: HTMLElement;
  private powerBar!: HTMLElement;
  private powerSub!: HTMLElement;

  private weaponNameEl!: HTMLElement;
  private ammoMagEl!: HTMLElement;
  private ammoResEl!: HTMLElement;
  private reloadTrack!: HTMLElement;
  private reloadFill!: HTMLElement;
  private weaponSlotEls: HTMLElement[] = [];

  private fxShield!: HTMLElement;
  private fxSpeed!: HTMLElement;
  private fxStealth!: HTMLElement;
  private fxDamage!: HTMLElement;
  private fxAds!: HTMLElement;

  private deathInfoEl!: HTMLElement;
  private deathTimerEl!: HTMLElement;
  private sbBody!: HTMLElement;
  private netStatusLobby!: HTMLElement;
  private pauseRoomLabel!: HTMLElement;
  private hudPadBadge!: HTMLElement;
  private padStatusLobby!: HTMLElement;
  private padUsbUrlEl!: HTMLElement;
  private padLanUrlEl!: HTMLElement;
  private padStatusPause!: HTMLElement;
  private padQrLobbyCanvas!: HTMLCanvasElement;
  private padQrPauseCanvas!: HTMLCanvasElement;
  private lastQrUrl = '';

  // Timers
  private toastTimer = 0;
  private hitmarkerTimer = 0;
  private damageFxTimer = 0;
  private shieldRippleTimer = 0;
  private perfVisible = false;
  private touchEnabled = false;
  private touchInput: TouchInputState | null = null;
  private joyTouchId: number | null = null;
  private lookTouchId: number | null = null;
  private lastLookX = 0;
  private lastLookY = 0;

  constructor(root: HTMLElement, callbacks: HUDCallbacks, initialRoomCode: string) {
    this.root = root;
    this.cb = callbacks;
    this.touchEnabled = this.detectTouchDevice();
    this.buildDOM(initialRoomCode);
    this.bindUIEvents();
  }

  private detectTouchDevice(): boolean {
    return (
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.matchMedia('(pointer: coarse)').matches
    );
  }

  public isTouchEnabled(): boolean {
    return this.touchEnabled;
  }

  public setMinimapBuildings(buildings: MinimapBuildingFootprint[]): void {
    this.minimapBuildings = buildings;
  }

  public attachTouchState(touch: TouchInputState): void {
    this.touchInput = touch;
  }

  private buildDOM(initialRoomCode: string): void {
    const defaultQuality: QualityPreset = this.touchEnabled ? 'low' : 'high';
    const defaultCallsign = `VANGUARD-${Math.floor(10 + Math.random() * 89)}`;

    this.root.innerHTML = `
      <div class="fx-overlay shield-fx" id="fx-shield"></div>
      <div class="fx-overlay speed-fx" id="fx-speed"></div>
      <div class="fx-overlay stealth-fx" id="fx-stealth"></div>
      <div class="fx-overlay damage-fx" id="fx-damage"></div>
      <div class="fx-overlay ads-vignette" id="fx-ads"></div>

      <!-- FULL-SCREEN PRECISION SNIPER / MARKSMAN SCOPE OVERLAY -->
      <div class="scope-overlay" id="scope-overlay">
        <div class="scope-vignette"></div>
        <svg class="scope-reticle-svg" viewBox="0 0 400 400" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="200" cy="200" r="186" stroke="#0b1018" stroke-width="6"/>
          <circle cx="200" cy="200" r="183" stroke="rgba(148,179,214,0.35)" stroke-width="1"/>
          <!-- Thick outer stadia posts -->
          <line x1="14" y1="200" x2="115" y2="200" stroke="#05070a" stroke-width="4.5"/>
          <line x1="285" y1="200" x2="386" y2="200" stroke="#05070a" stroke-width="4.5"/>
          <line x1="200" y1="285" x2="200" y2="386" stroke="#05070a" stroke-width="4.5"/>
          <line x1="200" y1="14" x2="200" y2="115" stroke="#05070a" stroke-width="3"/>
          <!-- Hair-thin center crosshairs -->
          <line x1="115" y1="200" x2="285" y2="200" stroke="#05070a" stroke-width="1.2"/>
          <line x1="200" y1="115" x2="200" y2="285" stroke="#05070a" stroke-width="1.2"/>
          <!-- Mil-dot elevation & windage ticks -->
          <line x1="194" y1="224" x2="206" y2="224" stroke="#05070a" stroke-width="1.5"/>
          <line x1="192" y1="248" x2="208" y2="248" stroke="#05070a" stroke-width="1.5"/>
          <line x1="190" y1="272" x2="210" y2="272" stroke="#05070a" stroke-width="1.5"/>
          <line x1="196" y1="176" x2="204" y2="176" stroke="#05070a" stroke-width="1.3"/>
          <line x1="176" y1="195" x2="176" y2="205" stroke="#05070a" stroke-width="1.4"/>
          <line x1="152" y1="194" x2="152" y2="206" stroke="#05070a" stroke-width="1.4"/>
          <line x1="224" y1="195" x2="224" y2="205" stroke="#05070a" stroke-width="1.4"/>
          <line x1="248" y1="194" x2="248" y2="206" stroke="#05070a" stroke-width="1.4"/>
          <!-- Illuminated red center aiming dot -->
          <circle cx="200" cy="200" r="2.6" fill="#ff2b4a"/>
        </svg>
        <div class="scope-zoom-badge" id="scope-zoom-badge">6.0× AX-50</div>
      </div>

      <div id="recon-markers"></div>

      <!-- IN-GAME HUD -->
      <div class="hud-layer" id="hud-layer">
        <div class="hud-top-left">
          <div class="hud-glass minimap-wrap">
            <canvas id="minimap-canvas" width="144" height="144"></canvas>
          </div>
          <div class="hud-glass zone-pill">
            <span id="hud-zone">CENTRAL PLAZA</span>
            <span class="indoor-badge" id="hud-indoor" style="display:none">INDOOR</span>
          </div>
        </div>

        <div class="hud-top-center">
          <div class="hud-glass match-strip">
            <div id="hud-team-scores" style="display:flex;align-items:center;gap:6px"></div>
            <span class="match-timer" id="hud-timer">08:00</span>
            <span>K <b class="stat-k" id="hud-kills">0</b></span>
            <span>D <b class="stat-d" id="hud-deaths">0</b></span>
            <span class="room-tag" id="hud-room-badge">TDM 100</span>
            <span id="hud-pad-badge" style="display:none;color:#4ade80;border-left:1px solid rgba(255,255,255,0.16);padding-left:8px">USB PAD</span>
          </div>
          <div class="hud-glass ctf-strip" id="hud-ctf-strip"></div>
          <div class="ctf-carry-banner" id="hud-ctf-carry"></div>
          <div class="hud-glass hud-toast" id="hud-toast"></div>
        </div>

        <div class="hud-top-right">
          <div class="quick-actions">
            <button class="icon-btn" id="btn-hud-mute">SFX ON</button>
            <button class="icon-btn" id="btn-hud-perf">FPS</button>
            <button class="icon-btn" id="btn-hud-pause">MENU</button>
          </div>
          <div class="hud-glass perf-box" id="hud-perf"></div>
          <div class="kill-feed" id="hud-killfeed"></div>
        </div>

        <div class="reticle-container" id="reticle">
          <div class="crosshair-line ch-top" id="ch-top"></div>
          <div class="crosshair-line ch-bot" id="ch-bot"></div>
          <div class="crosshair-line ch-left" id="ch-left"></div>
          <div class="crosshair-line ch-right" id="ch-right"></div>
          <div class="ch-dot"></div>
        </div>

        <div class="hitmarker" id="hitmarker">
          <span></span><span></span><span></span><span></span>
        </div>
        <div class="damage-arrow" id="damage-arrow"></div>

        <div class="hud-glass hud-bottom-left">
          <div class="vital-row" id="shield-row" style="display:none">
            <div class="vital-head"><span style="color:#67e8f9">POWER SHIELD</span><span id="val-shield">0</span></div>
            <div class="bar-track"><div class="bar-fill bar-shield" id="bar-shield" style="width:0%"></div></div>
          </div>
          <div class="vital-row">
            <div class="vital-head"><span style="color:#93c5fd">ARMOR</span><span id="val-armor">50</span></div>
            <div class="bar-track"><div class="bar-fill bar-armor" id="bar-armor" style="width:100%"></div></div>
          </div>
          <div class="vital-row">
            <div class="vital-head"><span style="color:#86efac">HEALTH</span><span id="val-hp">100</span></div>
            <div class="bar-track"><div class="bar-fill bar-hp" id="bar-hp" style="width:100%"></div></div>
          </div>
        </div>

        <div class="hud-glass hud-bottom-center">
          <div class="power-header">
            <span class="power-title" id="power-title">NO MODULE</span>
            <span class="power-key" id="power-key">[E]</span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="power-bar" style="width:0%;background:#38bdf8"></div></div>
          <div class="power-sub" id="power-sub">Collect glowing power modules in city</div>
        </div>

        <div class="hud-glass hud-bottom-right">
          <div class="weapon-top">
            <span class="weapon-name" id="weapon-name">M4A1-T</span>
            <div>
              <span class="ammo-readout" id="ammo-mag">30</span>
              <span class="ammo-reserve" id="ammo-res">/ 180</span>
            </div>
          </div>
          <div class="reload-track" id="reload-track"><div class="reload-fill" id="reload-fill"></div></div>
          <div class="weapon-slots" id="weapon-slots">
            <div class="w-slot active" data-slot="1" id="hud-slot-1">1 M4A1-T</div>
            <div class="w-slot" data-slot="2" id="hud-slot-2">2 P320-X</div>
          </div>
        </div>

        <div class="hud-glass pointer-prompt" id="pointer-prompt">
          <div style="font-size:15px;font-weight:800;letter-spacing:0.08em;color:#7dd3fc">CLICK TO ENGAGE AIM</div>
          <div style="font-size:11px;color:#94a3b8;margin-top:4px">WASD Move • RMB ADS • E Power • ESC Pause</div>
        </div>

        <div class="death-overlay" id="death-overlay">
          <div class="death-title">OPERATOR DOWN</div>
          <div id="death-info" style="font-size:14px;color:#f8fafc;font-weight:700"></div>
          <div id="death-timer" style="font-size:13px;color:#fca5a5;font-weight:700"></div>
        </div>
      </div>

      <!-- SCOREBOARD (TAB) -->
      <div class="hud-glass scoreboard-modal" id="scoreboard-modal">
        <div style="font-size:14px;font-weight:900;letter-spacing:0.12em;margin-bottom:10px;color:#7dd3fc">TACTICAL WARFARE SCOREBOARD (TOP 15 / 100)</div>
        <table class="sb-table">
          <thead><tr><th>Operator</th><th>Team</th><th>Kills</th><th>Deaths</th><th>Caps</th></tr></thead>
          <tbody id="sb-body"></tbody>
        </table>
      </div>

      <!-- MATCH END / VICTORY DEBRIEF MODAL (AT 0:00) -->
      <div class="modal-backdrop hidden" id="match-end-modal">
        <div class="lobby-card" style="width:min(640px,95vw)">
          <div style="text-align:center;border-bottom:1px solid rgba(148,163,184,0.2);padding-bottom:12px">
            <div id="end-result-title" style="font-size:34px;font-weight:900;letter-spacing:0.14em;color:#38bdf8">VICTORY</div>
            <div id="end-result-sub" style="font-size:13px;color:#cbd5e1;margin-top:4px;font-weight:700"></div>
          </div>
          <div id="end-team-cards" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:14px 0"></div>
          <div id="end-personal-stats" style="display:flex;justify-content:space-around;padding:10px;border-radius:10px;background:rgba(15,23,42,0.85);border:1px solid rgba(148,163,184,0.2);font-size:12px;font-weight:800;margin-bottom:14px"></div>
          <table class="sb-table" style="margin-bottom:16px">
            <thead><tr><th>Top Operators</th><th>Team</th><th>Kills</th><th>Deaths</th><th>Caps</th></tr></thead>
            <tbody id="end-mvp-body"></tbody>
          </table>
          <div class="btn-row">
            <button class="tac-btn" id="btn-end-rematch">PLAY AGAIN (8:00)</button>
            <button class="tac-btn secondary" id="btn-end-lobby">MAIN LOBBY</button>
          </div>
        </div>
      </div>

      <!-- MOBILE / TABLET TOUCH CONTROLS (PUBG / CoD Mobile Icon Layout) -->
      <div class="touch-layer" id="touch-layer">
        <div class="touch-look-zone" id="touch-look-zone"></div>

        <!-- Left Claw Bullet Fire -->
        <button class="touch-btn tb-fire-left" id="tb-fire-left" aria-label="Fire">${TACTICAL_ICONS.bulletFire}</button>

        <!-- Left Analog Stick + Upward Sprint Runner Indicator -->
        <div class="touch-joy-wrap">
          <div class="touch-sprint-rail"></div>
          <div class="touch-sprint-node" id="touch-sprint-node">${TACTICAL_ICONS.sprintRunner}</div>
          <div class="touch-joy-zone" id="touch-joy-zone">
            <div class="touch-joy-ring"></div>
            <div class="touch-joy-knob" id="touch-joy-knob"></div>
          </div>
        </div>

        <!-- Right Scope ADS + Iconic Action Arc -->
        <button class="touch-btn tb-ads" id="tb-ads" aria-label="ADS">${TACTICAL_ICONS.scopeAds}</button>
        <button class="touch-btn tb-jump" id="tb-jump" aria-label="Jump / Jet">${TACTICAL_ICONS.jumpSoldier}</button>
        <button class="touch-btn tb-crouch" id="tb-crouch" aria-label="Crouch">${TACTICAL_ICONS.crouchSoldier}</button>
        <button class="touch-btn tb-power" id="tb-power" aria-label="Power">${TACTICAL_ICONS.powerAbility}</button>
        <button class="touch-btn tb-reload" id="tb-reload" aria-label="Reload">${TACTICAL_ICONS.reloadBullets}</button>
        <button class="touch-btn tb-wep" id="tb-wep" aria-label="Switch Weapon">${TACTICAL_ICONS.weaponCycle}</button>
        <button class="touch-btn tb-fire" id="tb-fire" aria-label="Fire">${TACTICAL_ICONS.bulletFire}</button>
      </div>

      <!-- MAIN LOBBY / SLEEK TACTICAL HOMESCREEN -->
      <div class="home-backdrop" id="lobby-modal">
        <div class="home-shell">
          <!-- Top Navigation Bar -->
          <header class="home-topbar">
            <div class="home-brand">
              <h1 class="home-brand-title">VANGUARD <span class="home-brand-accent">//</span> METRO OPS</h1>
              <div class="home-brand-sub">Tactical Urban Warfare • 100 Combatants • 60 FPS</div>
            </div>

            <nav class="home-nav" role="tablist">
              <button class="home-tab active" data-home-tab="play">PLAY</button>
              <button class="home-tab" data-home-tab="loadout">LOADOUT</button>
              <button class="home-tab" data-home-tab="pad">
                <span class="home-tab-dot" id="home-pad-dot"></span>
                PHONE PAD
              </button>
              <button class="home-tab" data-home-tab="settings">SETTINGS</button>
            </nav>

            <div class="home-status-right">
              <div class="home-operator-chip">
                <span class="home-operator-name" id="home-callsign-display">${defaultCallsign}</span>
                <span id="net-status-lobby">READY TO DEPLOY</span>
              </div>
            </div>
          </header>

          <!-- Hidden synced controls for clean state compatibility -->
          <div style="display:none" aria-hidden="true">
            <select id="sel-match-type">
              <option value="tdm" selected>Team Deathmatch (TDM)</option>
              <option value="ctf">Capture the Flag (CTF)</option>
            </select>
            <select id="sel-teams">
              <option value="2" selected>2 Teams</option>
              <option value="3">3 Teams</option>
            </select>
            <select id="sel-bots">
              <option value="100" selected>100 (Full War)</option>
              <option value="60">60 (Medium)</option>
              <option value="30">30 (Light)</option>
            </select>
            <select id="sel-weapon">
              ${PRIMARY_WEAPONS.map((w) => `<option value="${w.id}">${w.shortName}</option>`).join('')}
            </select>
            <select id="sel-sidearm">
              ${SIDEARM_WEAPONS.map((w) => `<option value="${w.id}">${w.shortName}</option>`).join('')}
            </select>
          </div>

          <!-- Main Stage -->
          <main class="home-stage">
            <!-- TAB 1: PLAY -->
            <section class="home-pane active" data-home-pane="play">
              <div class="home-play-grid">
                <div class="home-config-col">
                  <!-- Session Type: Solo vs Multiplayer -->
                  <div>
                    <div class="home-section-label"><span>SESSION TYPE</span></div>
                    <div class="seg-group">
                      <button class="seg-btn ${initialRoomCode ? '' : 'active'}" data-session-mode="solo">
                        SOLO WARFARE
                        <span>Instant launch with tactical AI squads</span>
                      </button>
                      <button class="seg-btn ${initialRoomCode ? 'active' : ''}" data-session-mode="multiplayer">
                        MULTIPLAYER ROOM
                        <span>Create or join a room via shareable code</span>
                      </button>
                    </div>
                  </div>

                  <!-- Inline Multiplayer Room Controls (shown only when Multiplayer is selected) -->
                  <div class="mp-room-bar ${initialRoomCode ? 'visible' : ''}" id="mp-room-bar">
                    <div class="home-section-label" style="margin-bottom:0">
                      <span style="color:#fbbf24">MULTIPLAYER ROOM CODE</span>
                      <span>WebSocket / Multi-Tab Sync</span>
                    </div>
                    <div class="mp-room-row">
                      <input id="inp-room" class="tac-input" type="text" maxlength="10" placeholder="Enter code (e.g. X7K9P2)" value="${initialRoomCode}" />
                      <button class="tac-btn amber" id="btn-create-room" style="flex:0 0 auto;padding:10px 16px">CREATE ROOM</button>
                      <button class="tac-btn secondary" id="btn-join-room" style="flex:0 0 auto;padding:10px 16px">JOIN ROOM</button>
                    </div>
                  </div>

                  <!-- Game Mode Cards -->
                  <div>
                    <div class="home-section-label">
                      <span>GAME MODE</span>
                      <span>8:00 • UNLIMITED RESPAWNS</span>
                    </div>
                    <div class="mode-grid">
                      <button class="mode-card active" data-match-type="tdm">
                        <div class="mode-card-head">
                          <span class="mode-card-title">TEAM DEATHMATCH</span>
                          <span class="mode-card-tag">TDM</span>
                        </div>
                        <div class="mode-card-desc">All-out urban elimination across streets, interiors & rooftops. Highest team kills at 0:00 wins.</div>
                      </button>
                      <button class="mode-card" data-match-type="ctf">
                        <div class="mode-card-head">
                          <span class="mode-card-title">CAPTURE THE FLAG</span>
                          <span class="mode-card-tag">CTF</span>
                        </div>
                        <div class="mode-card-desc">Breach enemy bases, grab their flag, and escort it home. Unlimited respawns until 0:00.</div>
                      </button>
                    </div>
                  </div>

                  <!-- Teams & Battle Scale -->
                  <div style="display:grid;grid-template-columns:1fr 1.2fr;gap:14px">
                    <div>
                      <div class="home-section-label"><span>TEAMS</span></div>
                      <div class="seg-group">
                        <button class="seg-btn active" data-team-count="2">
                          2 TEAMS
                          <span>Alpha vs Bravo</span>
                        </button>
                        <button class="seg-btn" data-team-count="3">
                          3 TEAMS
                          <span>3-Way War</span>
                        </button>
                      </div>
                    </div>
                    <div>
                      <div class="home-section-label"><span>TOTAL SOLDIERS</span></div>
                      <div class="seg-group">
                        <button class="seg-btn active" data-bot-count="100">
                          100
                          <span>Full War</span>
                        </button>
                        <button class="seg-btn" data-bot-count="60">
                          60
                          <span>Medium</span>
                        </button>
                        <button class="seg-btn" data-bot-count="30">
                          30
                          <span>Light</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Right Column: Clean Deployment Briefing -->
                <aside class="deploy-card">
                  <div class="deploy-head">
                    <span class="deploy-head-title">DEPLOYMENT BRIEFING</span>
                    <span class="deploy-timer-badge">08:00 MATCH</span>
                  </div>

                  <div class="deploy-summary-main">
                    <div class="deploy-mode-big" id="brief-mode-title">TEAM DEATHMATCH</div>
                    <div class="deploy-pills" id="brief-pills">
                      <span class="deploy-pill">2 TEAMS • 50v50</span>
                      <span class="deploy-pill">100 SOLDIERS</span>
                      <span class="deploy-pill">UNLIMITED RESPAWN</span>
                    </div>
                  </div>

                  <div class="deploy-weapons">
                    <div class="home-section-label" style="margin-bottom:2px">
                      <span>STARTER LOADOUT (MAX 2)</span>
                      <button class="link-btn" id="btn-go-loadout">CHANGE →</button>
                    </div>
                    <div class="deploy-wep-grid">
                      <div class="deploy-wep-chip">
                        <span class="deploy-wep-slot">SLOT 1 • PRIMARY</span>
                        <div class="deploy-wep-svg" id="brief-primary-svg">${getWeaponIconSvg('m4a1')}</div>
                        <span class="deploy-wep-name" id="brief-primary-name">M4A1-T</span>
                      </div>
                      <div class="deploy-wep-chip">
                        <span class="deploy-wep-slot">SLOT 2 • SIDEARM</span>
                        <div class="deploy-wep-svg" id="brief-sidearm-svg">${getWeaponIconSvg('p320')}</div>
                        <span class="deploy-wep-name" id="brief-sidearm-name">P320-X</span>
                      </div>
                    </div>
                  </div>

                  <button class="deploy-cta" id="btn-deploy-solo">DEPLOY TO BATTLE</button>
                </aside>
              </div>
            </section>

            <!-- TAB 2: LOADOUT ARMORY -->
            <section class="home-pane" data-home-pane="loadout">
              <div class="home-card-surface">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border-bottom:1px solid rgba(148,163,184,0.14);padding-bottom:12px">
                  <div>
                    <div class="panel-title" style="font-size:15px">TACTICAL ARMORY — MAX 2 WEAPONS</div>
                    <div style="font-size:11px;color:#94a3b8;margin-top:3px">Choose your starter Primary & Sidearm (you can also switch on every respawn).</div>
                  </div>
                  <button class="tac-btn" id="btn-loadout-back" style="flex:0 0 auto;padding:9px 16px;font-size:11px">BACK TO DEPLOY</button>
                </div>

                <div class="loadout-section-title" style="margin-top:4px">
                  <span>SLOT 1 — PRIMARY WEAPON</span>
                  <span style="color:#94a3b8">AR / SMG / SHOTGUN / 6× SNIPER / 3.5× DMR</span>
                </div>
                <div class="loadout-grid">
                  ${PRIMARY_WEAPONS.map(
                    (w) => `
                    <button class="lo-item home-lo-item ${w.id === 'm4a1' ? 'selected' : ''}" data-home-slot="primary" data-wid="${w.id}">
                      <div class="lo-top">
                        <span class="lo-name">${w.shortName}</span>
                        <span class="lo-badge">${w.scopeType === 'sniper' ? '6× SNIPER' : w.scopeType === 'acog' ? '3.5× DMR' : w.category}</span>
                      </div>
                      <div class="lo-svg">${getWeaponIconSvg(w.id)}</div>
                      <div class="lo-meta"><span>DMG ${w.pellets > 1 ? `${w.damage}×${w.pellets}` : w.damage}</span><span>${w.magSize} RD</span></div>
                      <div style="font-size:10px;color:#94a3b8">${w.tagline}</div>
                    </button>`
                  ).join('')}
                </div>

                <div class="loadout-section-title">
                  <span>SLOT 2 — SIDEARM</span>
                  <span style="color:#94a3b8">BACKUP PISTOL</span>
                </div>
                <div class="loadout-grid">
                  ${SIDEARM_WEAPONS.map(
                    (w) => `
                    <button class="lo-item home-lo-item ${w.id === 'p320' ? 'selected' : ''}" data-home-slot="sidearm" data-wid="${w.id}">
                      <div class="lo-top">
                        <span class="lo-name">${w.shortName}</span>
                        <span class="lo-badge">${w.suppressed ? 'SILENCED' : w.fireMode === 'auto' ? 'AUTO' : 'HEAVY'}</span>
                      </div>
                      <div class="lo-svg">${getWeaponIconSvg(w.id)}</div>
                      <div class="lo-meta"><span>DMG ${w.damage}</span><span>${w.magSize} RD</span></div>
                      <div style="font-size:10px;color:#94a3b8">${w.tagline}</div>
                    </button>`
                  ).join('')}
                </div>
              </div>
            </section>

            <!-- TAB 3: PHONE CONTROLLER PAIRING -->
            <section class="home-pane" data-home-pane="pad">
              <div class="home-card-surface" style="margin:auto 0">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border-bottom:1px solid rgba(148,163,184,0.14);padding-bottom:12px">
                  <div>
                    <div class="panel-title" style="font-size:15px;color:#4ade80">PHONE-AS-CONTROLLER PAIRING</div>
                    <div style="font-size:11px;color:#94a3b8;margin-top:3px">Use your iPhone or Android as a tactile wireless or USB gamepad with gyro aim & haptics.</div>
                  </div>
                  <span id="pad-status-lobby" style="font-size:11px;font-weight:800;color:#fbbf24">WAITING FOR PHONE</span>
                </div>

                <div class="home-pad-grid">
                  <div class="home-qr-box">
                    <canvas id="pad-qr-lobby" width="168" height="168" style="display:block;width:168px;height:168px;border-radius:6px"></canvas>
                    <div style="color:#0f172a;font-size:10px;font-weight:900;letter-spacing:0.1em;margin-top:8px">SCAN WITH PHONE CAMERA</div>
                  </div>

                  <div style="display:flex;flex-direction:column;gap:12px;font-size:12px;color:#cbd5e1">
                    <div style="background:rgba(8,13,22,0.78);padding:12px 14px;border-radius:10px;border:1px solid rgba(148,163,184,0.16)">
                      <div style="color:#7dd3fc;font-weight:800;font-size:11px;margin-bottom:4px">WIRELESS / CLOUD / WI-FI PAIR LINK</div>
                      <code id="pad-lan-url" style="color:#f8fafc;word-break:break-all;font-size:11px">https://.../?controller=...</code>
                    </div>
                    <div style="background:rgba(8,13,22,0.78);padding:12px 14px;border-radius:10px;border:1px solid rgba(148,163,184,0.16)">
                      <div style="color:#7dd3fc;font-weight:800;font-size:11px;margin-bottom:4px">USB CABLE DIRECT LINK (Android ADB: <code>npm run phone-usb</code>)</div>
                      <code id="pad-usb-url" style="color:#f8fafc;word-break:break-all;font-size:11px">http://localhost:5173/?controller=...</code>
                    </div>
                    <div class="btn-row">
                      <button class="tac-btn secondary" id="btn-copy-lan-pad" style="padding:10px 14px;font-size:11px">COPY PAIR LINK</button>
                      <button class="tac-btn secondary" id="btn-copy-usb-pad" style="padding:10px 14px;font-size:11px">COPY USB LINK</button>
                      <button class="tac-btn" id="btn-open-pad-preview" style="padding:10px 14px;font-size:11px">OPEN PHONE PAD TAB</button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <!-- TAB 4: SETTINGS & CONTROLS -->
            <section class="home-pane" data-home-pane="settings">
              <div class="home-settings-grid" style="margin:auto 0">
                <div class="home-card-surface">
                  <div class="panel-title" style="font-size:14px">OPERATOR & GRAPHICS</div>
                  <label class="field-label">
                    OPERATOR CALLSIGN
                    <input id="inp-callsign" class="tac-input" type="text" maxlength="16" value="${defaultCallsign}" />
                  </label>
                  <label class="field-label">
                    GRAPHICS PRESET
                    <select id="sel-quality" class="tac-select">
                      <option value="low" ${defaultQuality === 'low' ? 'selected' : ''}>Performance (Mobile 60 FPS)</option>
                      <option value="medium">Balanced HD (PBR + Shadows)</option>
                      <option value="high" ${defaultQuality === 'high' ? 'selected' : ''}>Call of Duty Ultra HD (IBL + Bloom + Grade)</option>
                    </select>
                  </label>
                  <label class="field-label">
                    CONTROL MODE
                    <select id="sel-touch" class="tac-select">
                      <option value="desktop" ${!this.touchEnabled ? 'selected' : ''}>Mouse & Keyboard / USB Phone Pad</option>
                      <option value="touch" ${this.touchEnabled ? 'selected' : ''}>Mobile / Tablet On-Screen Joysticks</option>
                    </select>
                  </label>
                  <label class="field-label">
                    <span>AUDIO VOLUME <b id="lbl-vol-lobby" style="color:#38bdf8;float:right">72%</b></span>
                    <input id="rng-vol-lobby" type="range" min="0" max="100" value="72" />
                  </label>
                </div>

                <div class="home-card-surface">
                  <div class="panel-title" style="font-size:14px">KEYBINDS & CONTROLS</div>
                  <div class="keybind-grid">
                    <div class="keybind-item"><span>Move</span><kbd>WASD</kbd></div>
                    <div class="keybind-item"><span>Sprint</span><kbd>SHIFT</kbd></div>
                    <div class="keybind-item"><span>Jump / Jet-Boost</span><kbd>SPACE</kbd></div>
                    <div class="keybind-item"><span>Crouch</span><kbd>C / CTRL</kbd></div>
                    <div class="keybind-item"><span>Fire Weapon</span><kbd>LMB</kbd></div>
                    <div class="keybind-item"><span>ADS / Scope</span><kbd>RMB</kbd></div>
                    <div class="keybind-item"><span>Reload</span><kbd>R</kbd></div>
                    <div class="keybind-item"><span>Activate Power</span><kbd>E / Q / F</kbd></div>
                    <div class="keybind-item"><span>Primary / Sidearm</span><kbd>1 / 2</kbd></div>
                    <div class="keybind-item"><span>Melee Strike</span><kbd>V</kbd></div>
                    <div class="keybind-item"><span>Scoreboard</span><kbd>TAB</kbd></div>
                    <div class="keybind-item"><span>FPS & Perf Stats</span><kbd>F3</kbd></div>
                  </div>
                </div>
              </div>
            </section>
          </main>
        </div>
      </div>

      <!-- POST-SPAWN / RESPAWN 2-WEAPON LOADOUT PICKER POPUP -->
      <div class="loadout-modal" id="loadout-modal">
        <div class="loadout-card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border-bottom:1px solid rgba(148,163,184,0.2);padding-bottom:10px">
            <div>
              <h2 class="brand-title" style="font-size:21px;margin:0">SELECT TACTICAL LOADOUT</h2>
              <div style="font-size:11px;color:#94a3b8;margin-top:2px">Choose 1 Primary + 1 Sidearm (Max 2 Weapons) • Spawn Protection Active</div>
            </div>
            <span style="font-size:11px;font-weight:800;color:#4ade80;background:rgba(34,197,94,0.14);padding:4px 10px;border-radius:6px;border:1px solid rgba(34,197,94,0.35)">MAX 2 SLOTS</span>
          </div>

          <div class="loadout-section-title">
            <span>SLOT 1 — PRIMARY WEAPON</span>
            <span style="color:#94a3b8">AR / SMG / SHOTGUN / SNIPER / DMR</span>
          </div>
          <div class="loadout-grid" id="loadout-primary-grid">
            ${PRIMARY_WEAPONS.map(
              (w) => `
              <button class="lo-item ${w.id === 'm4a1' ? 'selected' : ''}" data-slot-type="primary" data-wid="${w.id}">
                <div class="lo-top">
                  <span class="lo-name">${w.shortName}</span>
                  <span class="lo-badge">${w.scopeType === 'sniper' ? '6× SNIPER' : w.scopeType === 'acog' ? '3.5× DMR' : w.category}</span>
                </div>
                <div class="lo-svg">${getWeaponIconSvg(w.id)}</div>
                <div class="lo-meta"><span>DMG ${w.pellets > 1 ? `${w.damage}×${w.pellets}` : w.damage}</span><span>${w.magSize} RD</span></div>
                <div style="font-size:10px;color:#94a3b8">${w.tagline}</div>
              </button>`
            ).join('')}
          </div>

          <div class="loadout-section-title">
            <span>SLOT 2 — SIDEARM</span>
            <span style="color:#94a3b8">BACKUP PISTOL</span>
          </div>
          <div class="loadout-grid" id="loadout-sidearm-grid">
            ${SIDEARM_WEAPONS.map(
              (w) => `
              <button class="lo-item ${w.id === 'p320' ? 'selected' : ''}" data-slot-type="sidearm" data-wid="${w.id}">
                <div class="lo-top">
                  <span class="lo-name">${w.shortName}</span>
                  <span class="lo-badge">${w.suppressed ? 'SILENCED' : w.fireMode === 'auto' ? 'AUTO' : 'HEAVY'}</span>
                </div>
                <div class="lo-svg">${getWeaponIconSvg(w.id)}</div>
                <div class="lo-meta"><span>DMG ${w.damage}</span><span>${w.magSize} RD</span></div>
                <div style="font-size:10px;color:#94a3b8">${w.tagline}</div>
              </button>`
            ).join('')}
          </div>

          <div class="btn-row" style="margin-top:16px">
            <button class="tac-btn" id="btn-confirm-loadout">EQUIP LOADOUT & FIGHT [ENTER]</button>
          </div>
        </div>
      </div>

      <!-- PAUSE / IN-GAME SETTINGS MODAL -->
      <div class="modal-backdrop hidden" id="pause-modal">
        <div class="lobby-card" style="width:min(480px,94vw)">
          <h2 class="brand-title" style="font-size:22px;margin-bottom:6px">TACTICAL PAUSE</h2>
          <div id="pause-room-label" style="font-size:12px;color:#fbbf24;font-weight:700;margin-bottom:14px"></div>
          <div class="panel-box">
            <label class="field-label">
              GRAPHICS QUALITY
              <select id="sel-quality-pause" class="tac-select">
                <option value="low">Performance (Mobile 60 FPS)</option>
                <option value="medium">Balanced HD</option>
                <option value="high">Tactical Ultra HD + Bloom</option>
              </select>
            </label>
            <label class="field-label">
              TOUCH CONTROLS OVERLAY
              <select id="sel-touch-pause" class="tac-select">
                <option value="desktop">Desktop Mouse / Keyboard</option>
                <option value="touch">Mobile / Tablet Touch HUD</option>
              </select>
            </label>
            <label class="field-label">
              SFX VOLUME
              <input id="rng-vol-pause" type="range" min="0" max="100" value="72" />
            </label>
            <label class="field-label">
              LOOK SENSITIVITY
              <input id="rng-sens-pause" type="range" min="5" max="45" value="21" />
            </label>
            <div style="border-top:1px solid rgba(148,163,184,0.18);padding-top:10px;display:flex;align-items:center;gap:12px">
              <div style="background:#ffffff;padding:5px;border-radius:8px;flex-shrink:0">
                <canvas id="pad-qr-pause" width="96" height="96" style="display:block;width:96px;height:96px"></canvas>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px;flex:1">
                <span id="pad-status-pause" style="font-size:11px;font-weight:800;color:#7dd3fc">PHONE PAD: SCAN QR TO PAIR</span>
                <span style="font-size:10px;color:#94a3b8">Scan QR with your phone camera to use it as a controller with gyro & haptics.</span>
                <button class="icon-btn" id="btn-pause-open-pad" style="align-self:flex-start">OPEN PHONE PAD TAB</button>
              </div>
            </div>
          </div>
          <div class="btn-row" style="margin-top:14px">
            <button class="tac-btn" id="btn-resume">RESUME OPS</button>
            <button class="tac-btn amber" id="btn-copy-link">COPY INVITE LINK</button>
            <button class="tac-btn secondary" id="btn-exit-lobby">MAIN LOBBY</button>
          </div>
        </div>
      </div>
    `;

    // Cache refs
    this.hudLayer = this.q('#hud-layer');
    this.lobbyModal = this.q('#lobby-modal');
    this.pauseModal = this.q('#pause-modal');
    this.loadoutModal = this.q('#loadout-modal');
    this.matchEndModal = this.q('#match-end-modal');
    this.scoreboardEl = this.q('#scoreboard-modal');
    this.pointerPrompt = this.q('#pointer-prompt');
    this.deathOverlay = this.q('#death-overlay');
    this.touchLayer = this.q('#touch-layer');
    this.scopeOverlay = this.q('#scope-overlay');
    this.scopeZoomBadge = this.q('#scope-zoom-badge');
    this.teamScoresWrap = this.q('#hud-team-scores');
    this.matchTimerEl = this.q('#hud-timer');
    this.ctfStripEl = this.q('#hud-ctf-strip');
    this.ctfCarryEl = this.q('#hud-ctf-carry');

    this.minimapCanvas = this.q('#minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;

    this.zoneText = this.q('#hud-zone');
    this.indoorBadge = this.q('#hud-indoor');
    this.kdKills = this.q('#hud-kills');
    this.kdDeaths = this.q('#hud-deaths');
    this.roomBadge = this.q('#hud-room-badge');
    this.toastEl = this.q('#hud-toast');
    this.perfBox = this.q('#hud-perf');
    this.killFeedEl = this.q('#hud-killfeed');
    this.muteBtn = this.q('#btn-hud-mute') as HTMLButtonElement;

    this.reticleEl = this.q('#reticle');
    this.chTop = this.q('#ch-top');
    this.chBot = this.q('#ch-bot');
    this.chLeft = this.q('#ch-left');
    this.chRight = this.q('#ch-right');
    this.hitmarkerEl = this.q('#hitmarker');
    this.damageArrowEl = this.q('#damage-arrow');
    this.reconContainer = this.q('#recon-markers');

    this.hpBar = this.q('#bar-hp');
    this.hpVal = this.q('#val-hp');
    this.armorBar = this.q('#bar-armor');
    this.armorVal = this.q('#val-armor');
    this.shieldRow = this.q('#shield-row');
    this.shieldBar = this.q('#bar-shield');
    this.shieldVal = this.q('#val-shield');

    this.powerTitle = this.q('#power-title');
    this.powerKey = this.q('#power-key');
    this.powerBar = this.q('#power-bar');
    this.powerSub = this.q('#power-sub');

    this.weaponNameEl = this.q('#weapon-name');
    this.ammoMagEl = this.q('#ammo-mag');
    this.ammoResEl = this.q('#ammo-res');
    this.reloadTrack = this.q('#reload-track');
    this.reloadFill = this.q('#reload-fill');
    this.weaponSlotEls = Array.from(this.root.querySelectorAll('.w-slot'));

    this.fxShield = this.q('#fx-shield');
    this.fxSpeed = this.q('#fx-speed');
    this.fxStealth = this.q('#fx-stealth');
    this.fxDamage = this.q('#fx-damage');
    this.fxAds = this.q('#fx-ads');

    this.deathInfoEl = this.q('#death-info');
    this.deathTimerEl = this.q('#death-timer');
    this.sbBody = this.q('#sb-body');
    this.netStatusLobby = this.q('#net-status-lobby');
    this.pauseRoomLabel = this.q('#pause-room-label');
    this.hudPadBadge = this.q('#hud-pad-badge');
    this.padStatusLobby = this.q('#pad-status-lobby');
    this.padUsbUrlEl = this.q('#pad-usb-url');
    this.padLanUrlEl = this.q('#pad-lan-url');
    this.padStatusPause = this.q('#pad-status-pause');
    this.padQrLobbyCanvas = this.q('#pad-qr-lobby') as HTMLCanvasElement;
    this.padQrPauseCanvas = this.q('#pad-qr-pause') as HTMLCanvasElement;
  }

  private q(sel: string): HTMLElement {
    return this.root.querySelector(sel) as HTMLElement;
  }

  private readLobbyConfig(mode: GameMode, roomCodeOverride?: string): StartGameConfig {
    const playerName =
      ((this.q('#inp-callsign') as HTMLInputElement).value || 'OPERATOR').trim().slice(0, 16);
    const roomCode = (
      roomCodeOverride ?? (this.q('#inp-room') as HTMLInputElement).value
    )
      .trim()
      .toUpperCase();
    const matchType = ((this.q('#sel-match-type') as HTMLSelectElement).value || 'tdm') as MatchType;
    const teamCount = (Number((this.q('#sel-teams') as HTMLSelectElement).value || 2) === 3 ? 3 : 2) as TeamCount;
    const totalCombatants = Number((this.q('#sel-bots') as HTMLSelectElement).value || 100);
    const starterPrimary = (this.q('#sel-weapon') as HTMLSelectElement).value as WeaponId;
    const starterSidearm = (this.q('#sel-sidearm') as HTMLSelectElement).value as WeaponId;
    const quality = (this.q('#sel-quality') as HTMLSelectElement).value as QualityPreset;
    const touchEnabled = (this.q('#sel-touch') as HTMLSelectElement).value === 'touch';
    return {
      mode,
      matchType,
      teamCount,
      totalCombatants,
      playerName,
      roomCode,
      starterPrimary,
      starterSidearm,
      quality,
      touchEnabled,
    };
  }

  private bindUIEvents(): void {
    // Sleek Homescreen Tab Navigation
    const switchHomeTab = (tabId: string) => {
      this.root.querySelectorAll('.home-tab').forEach((t) => {
        t.classList.toggle('active', (t as HTMLElement).dataset.homeTab === tabId);
      });
      this.root.querySelectorAll('.home-pane').forEach((p) => {
        p.classList.toggle('active', (p as HTMLElement).dataset.homePane === tabId);
      });
    };
    this.root.querySelectorAll('.home-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        const id = (tab as HTMLElement).dataset.homeTab;
        if (id) switchHomeTab(id);
      });
    });
    this.q('#btn-go-loadout').addEventListener('click', () => switchHomeTab('loadout'));
    this.q('#btn-loadout-back').addEventListener('click', () => switchHomeTab('play'));

    // Refresh Deployment Briefing summary card
    const refreshBriefing = () => {
      const mType = (this.q('#sel-match-type') as HTMLSelectElement).value as MatchType;
      const tCount = Number((this.q('#sel-teams') as HTMLSelectElement).value || 2);
      const total = Number((this.q('#sel-bots') as HTMLSelectElement).value || 100);
      this.q('#brief-mode-title').textContent =
        mType === 'ctf' ? 'CAPTURE THE FLAG' : 'TEAM DEATHMATCH';
      const splitLabel =
        tCount === 3
          ? `${Math.ceil(total / 3)}v${Math.floor(total / 3)}v${total - Math.ceil(total / 3) - Math.floor(total / 3)}`
          : `${Math.floor(total / 2)}v${total - Math.floor(total / 2)}`;
      this.q('#brief-pills').innerHTML = `
        <span class="deploy-pill">${tCount} TEAMS • ${splitLabel}</span>
        <span class="deploy-pill">${total} SOLDIERS</span>
        <span class="deploy-pill">UNLIMITED RESPAWN</span>
      `;
    };

    // Session Mode toggle (Solo vs Multiplayer Room bar)
    this.root.querySelectorAll('[data-session-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = (btn as HTMLElement).dataset.sessionMode;
        this.root.querySelectorAll('[data-session-mode]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        this.q('#mp-room-bar').classList.toggle('visible', m === 'multiplayer');
      });
    });

    // Game Mode cards (TDM / CTF)
    this.root.querySelectorAll('[data-match-type]').forEach((card) => {
      card.addEventListener('click', () => {
        const val = (card as HTMLElement).dataset.matchType || 'tdm';
        (this.q('#sel-match-type') as HTMLSelectElement).value = val;
        this.root.querySelectorAll('[data-match-type]').forEach((c) => c.classList.toggle('active', c === card));
        refreshBriefing();
      });
    });

    // Team Count segmented pills (2 / 3)
    this.root.querySelectorAll('[data-team-count]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = (btn as HTMLElement).dataset.teamCount || '2';
        (this.q('#sel-teams') as HTMLSelectElement).value = val;
        this.root.querySelectorAll('[data-team-count]').forEach((b) => b.classList.toggle('active', b === btn));
        refreshBriefing();
      });
    });

    // Total Soldiers segmented pills (100 / 60 / 30)
    this.root.querySelectorAll('[data-bot-count]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = (btn as HTMLElement).dataset.botCount || '100';
        (this.q('#sel-bots') as HTMLSelectElement).value = val;
        this.root.querySelectorAll('[data-bot-count]').forEach((b) => b.classList.toggle('active', b === btn));
        refreshBriefing();
      });
    });

    // Homescreen Armory Loadout selection
    this.root.querySelectorAll('.home-lo-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const slot = el.dataset.homeSlot;
        const wid = el.dataset.wid as WeaponId;
        if (slot === 'primary') {
          (this.q('#sel-weapon') as HTMLSelectElement).value = wid;
          this.root.querySelectorAll('.home-lo-item[data-home-slot="primary"]').forEach((c) => {
            c.classList.toggle('selected', (c as HTMLElement).dataset.wid === wid);
          });
          const spec = PRIMARY_WEAPONS.find((w) => w.id === wid);
          if (spec) {
            this.q('#brief-primary-name').textContent = spec.shortName;
            this.q('#brief-primary-svg').innerHTML = getWeaponIconSvg(spec.id);
          }
        } else if (slot === 'sidearm') {
          (this.q('#sel-sidearm') as HTMLSelectElement).value = wid;
          this.root.querySelectorAll('.home-lo-item[data-home-slot="sidearm"]').forEach((c) => {
            c.classList.toggle('selected', (c as HTMLElement).dataset.wid === wid);
          });
          const spec = SIDEARM_WEAPONS.find((w) => w.id === wid);
          if (spec) {
            this.q('#brief-sidearm-name').textContent = spec.shortName;
            this.q('#brief-sidearm-svg').innerHTML = getWeaponIconSvg(spec.id);
          }
        }
      });
    });

    // Live callsign display sync
    this.q('#inp-callsign').addEventListener('input', (e) => {
      const val = ((e.target as HTMLInputElement).value || 'OPERATOR').trim().toUpperCase();
      this.q('#home-callsign-display').textContent = val;
    });

    this.q('#btn-deploy-solo').addEventListener('click', () => {
      const cfg = this.readLobbyConfig('solo', '');
      this.syncPauseControls(cfg.quality, cfg.touchEnabled);
      this.cb.onStartGame(cfg);
    });

    this.q('#btn-create-room').addEventListener('click', () => {
      const cfg = this.readLobbyConfig('multiplayer', '');
      this.syncPauseControls(cfg.quality, cfg.touchEnabled);
      this.cb.onStartGame(cfg);
    });

    this.q('#btn-join-room').addEventListener('click', () => {
      const inp = this.q('#inp-room') as HTMLInputElement;
      const code = inp.value.trim().toUpperCase();
      if (!code) {
        inp.focus();
        this.showToast('ENTER A ROOM CODE TO JOIN');
        return;
      }
      const cfg = this.readLobbyConfig('multiplayer', code);
      this.syncPauseControls(cfg.quality, cfg.touchEnabled);
      this.cb.onStartGame(cfg);
    });

    this.q('#rng-vol-lobby').addEventListener('input', (e) => {
      const pct = Number((e.target as HTMLInputElement).value);
      const val = pct / 100;
      (this.q('#rng-vol-pause') as HTMLInputElement).value = String(Math.round(pct));
      this.q('#lbl-vol-lobby').textContent = `${Math.round(pct)}%`;
      this.cb.onVolumeChange(val);
    });

    this.q('#rng-vol-pause').addEventListener('input', (e) => {
      const pct = Number((e.target as HTMLInputElement).value);
      const val = pct / 100;
      (this.q('#rng-vol-lobby') as HTMLInputElement).value = String(Math.round(pct));
      this.q('#lbl-vol-lobby').textContent = `${Math.round(pct)}%`;
      this.cb.onVolumeChange(val);
    });

    this.q('#rng-sens-pause').addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value) * 0.0001;
      this.cb.onSensitivityChange(val);
    });

    this.q('#sel-quality').addEventListener('change', (e) => {
      const p = (e.target as HTMLSelectElement).value as QualityPreset;
      (this.q('#sel-quality-pause') as HTMLSelectElement).value = p;
      this.cb.onQualityChange(p);
    });

    this.q('#sel-quality-pause').addEventListener('change', (e) => {
      const p = (e.target as HTMLSelectElement).value as QualityPreset;
      (this.q('#sel-quality') as HTMLSelectElement).value = p;
      this.cb.onQualityChange(p);
    });

    this.q('#sel-touch').addEventListener('change', (e) => {
      const enabled = (e.target as HTMLSelectElement).value === 'touch';
      this.setTouchMode(enabled);
      this.cb.onTouchToggle(enabled);
    });

    this.q('#sel-touch-pause').addEventListener('change', (e) => {
      const enabled = (e.target as HTMLSelectElement).value === 'touch';
      this.setTouchMode(enabled);
      this.cb.onTouchToggle(enabled);
    });

    this.q('#btn-hud-mute').addEventListener('click', () => {
      const muted = this.cb.onMuteToggle();
      this.muteBtn.textContent = muted ? 'MUTED' : 'SFX ON';
    });

    this.q('#btn-hud-perf').addEventListener('click', () => this.togglePerfOverlay());
    this.q('#btn-hud-pause').addEventListener('click', () => this.showPause(true));

    this.q('#btn-resume').addEventListener('click', () => {
      this.showPause(false);
      this.cb.onResumeGame();
    });

    this.q('#btn-copy-link').addEventListener('click', () => {
      const link = this.cb.onCopyInviteLink();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        void navigator.clipboard.writeText(link);
      }
      this.showToast(`INVITE LINK COPIED!`);
    });

    this.q('#btn-exit-lobby').addEventListener('click', () => {
      this.showPause(false);
      this.cb.onReturnToLobby();
    });

    this.pointerPrompt.addEventListener('click', () => {
      this.cb.onRequestPointerLock();
    });

    // USB Phone Controller copy & preview buttons
    this.q('#btn-copy-usb-pad').addEventListener('click', () => {
      const info = this.cb.onGetPhoneControllerInfo();
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(info.usbUrl);
      this.showToast(`USB PAD URL COPIED (${info.pairCode})`);
    });
    this.q('#btn-copy-lan-pad').addEventListener('click', () => {
      const info = this.cb.onGetPhoneControllerInfo();
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(info.lanUrl);
      this.showToast(`TETHER/LAN PAD URL COPIED`);
    });
    const openPadTab = () => {
      const info = this.cb.onGetPhoneControllerInfo();
      window.open(info.usbUrl, '_blank');
    };
    this.q('#btn-open-pad-preview').addEventListener('click', openPadTab);
    this.q('#btn-pause-open-pad').addEventListener('click', openPadTab);

    // Post-spawn 2-weapon Loadout Picker events
    this.root.querySelectorAll('#loadout-modal .lo-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const slotType = el.dataset.slotType;
        const wid = el.dataset.wid as WeaponId;
        if (slotType === 'primary') {
          this.selectedLoadoutPrimary = wid;
          this.root.querySelectorAll('#loadout-modal .lo-item[data-slot-type="primary"]').forEach((c) => {
            c.classList.toggle('selected', (c as HTMLElement).dataset.wid === wid);
          });
        } else if (slotType === 'sidearm') {
          this.selectedLoadoutSidearm = wid;
          this.root.querySelectorAll('#loadout-modal .lo-item[data-slot-type="sidearm"]').forEach((c) => {
            c.classList.toggle('selected', (c as HTMLElement).dataset.wid === wid);
          });
        }
      });
    });

    this.q('#btn-confirm-loadout').addEventListener('click', () => {
      this.confirmCurrentLoadout();
    });

    this.q('#btn-end-rematch').addEventListener('click', () => {
      this.matchEndModal.classList.add('hidden');
      this.cb.onRematch();
    });

    this.q('#btn-end-lobby').addEventListener('click', () => {
      this.matchEndModal.classList.add('hidden');
      this.cb.onReturnToLobby();
    });

    window.addEventListener('keydown', (e) => {
      if (!this.isLoadoutPopupVisible()) return;
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        this.confirmCurrentLoadout();
      }
    });

    this.bindTouchControls();
  }

  public showLoadoutPopup(primaryId: WeaponId, sidearmId: WeaponId): void {
    this.selectedLoadoutPrimary = primaryId;
    this.selectedLoadoutSidearm = sidearmId;
    this.root.querySelectorAll('.lo-item[data-slot-type="primary"]').forEach((c) => {
      c.classList.toggle('selected', (c as HTMLElement).dataset.wid === primaryId);
    });
    this.root.querySelectorAll('.lo-item[data-slot-type="sidearm"]').forEach((c) => {
      c.classList.toggle('selected', (c as HTMLElement).dataset.wid === sidearmId);
    });
    this.loadoutModal.classList.add('visible');
    this.pointerPrompt.classList.remove('visible');
  }

  public hideLoadoutPopup(): void {
    this.loadoutModal.classList.remove('visible');
  }

  public isLoadoutPopupVisible(): boolean {
    return this.loadoutModal.classList.contains('visible');
  }

  public confirmCurrentLoadout(): void {
    if (!this.isLoadoutPopupVisible()) return;
    this.hideLoadoutPopup();
    this.cb.onConfirmSpawnLoadout(this.selectedLoadoutPrimary, this.selectedLoadoutSidearm);
  }

  public updatePhoneControllerUI(info: PhoneControllerInfo): void {
    this.padUsbUrlEl.textContent = info.usbUrl;
    this.padLanUrlEl.textContent = info.lanUrl;
    this.q('#home-pad-dot')?.classList.toggle('online', info.connected);
    if (info.connected) {
      this.padStatusLobby.textContent = `CONNECTED: ${info.deviceName.toUpperCase()} (#${info.pairCode})`;
      this.padStatusLobby.style.color = '#4ade80';
      this.padStatusPause.textContent = `PHONE PAD: CONNECTED (${info.deviceName})`;
      this.padStatusPause.style.color = '#4ade80';
      this.hudPadBadge.style.display = 'inline';
    } else {
      this.padStatusLobby.textContent = `SCAN QR TO PAIR • CODE #${info.pairCode}`;
      this.padStatusLobby.style.color = '#fbbf24';
      this.padStatusPause.textContent = `PHONE PAD: SCAN QR (#${info.pairCode})`;
      this.padStatusPause.style.color = '#7dd3fc';
      this.hudPadBadge.style.display = 'none';
    }

    // Generate crisp offline scannable QR codes (never leaks unlisted URL to external QR APIs!)
    const qrTargetUrl = info.lanUrl || info.usbUrl;
    if (qrTargetUrl && qrTargetUrl !== this.lastQrUrl) {
      this.lastQrUrl = qrTargetUrl;
      const qrOpts = {
        margin: 1,
        color: { dark: '#0b1220', light: '#ffffff' },
        errorCorrectionLevel: 'M' as const,
      };
      void QRCode.toCanvas(this.padQrLobbyCanvas, qrTargetUrl, { ...qrOpts, width: 132 }).catch(() => {});
      void QRCode.toCanvas(this.padQrPauseCanvas, qrTargetUrl, { ...qrOpts, width: 96 }).catch(() => {});
    }
  }

  public getCurrentSoloConfig(): StartGameConfig {
    return this.readLobbyConfig('solo', '');
  }

  private syncPauseControls(quality: QualityPreset, touch: boolean): void {
    (this.q('#sel-quality-pause') as HTMLSelectElement).value = quality;
    (this.q('#sel-touch-pause') as HTMLSelectElement).value = touch ? 'touch' : 'desktop';
    this.setTouchMode(touch);
  }

  private bindTouchControls(): void {
    const joyZone = this.q('#touch-joy-zone');
    const joyKnob = this.q('#touch-joy-knob');
    const sprintNode = this.q('#touch-sprint-node');
    const lookZone = this.q('#touch-look-zone');

    const updateJoy = (clientX: number, clientY: number) => {
      if (!this.touchInput) return;
      const rect = joyZone.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.42;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.touchInput.moveX = dx / maxR;
      this.touchInput.moveY = -dy / maxR;
      this.touchInput.sprint = dist / maxR > 0.78 && this.touchInput.moveY > 0.45;
      sprintNode.classList.toggle('sprinting', this.touchInput.sprint);
    };

    const resetJoy = () => {
      this.joyTouchId = null;
      joyKnob.style.transform = 'translate(0px, 0px)';
      sprintNode.classList.remove('sprinting');
      if (this.touchInput) {
        this.touchInput.moveX = 0;
        this.touchInput.moveY = 0;
        this.touchInput.sprint = false;
      }
    };

    joyZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.joyTouchId !== null) return;
      const t = e.changedTouches[0];
      this.joyTouchId = t.identifier;
      updateJoy(t.clientX, t.clientY);
    }, { passive: false });

    joyZone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.joyTouchId) {
          updateJoy(t.clientX, t.clientY);
        }
      }
    }, { passive: false });

    joyZone.addEventListener('touchend', (e) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) resetJoy();
      }
    });
    joyZone.addEventListener('touchcancel', resetJoy);

    // Right-half smooth look area
    lookZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (this.lookTouchId !== null) return;
      const t = e.changedTouches[0];
      this.lookTouchId = t.identifier;
      this.lastLookX = t.clientX;
      this.lastLookY = t.clientY;
    }, { passive: false });

    lookZone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === this.lookTouchId) {
          const dx = t.clientX - this.lastLookX;
          const dy = t.clientY - this.lastLookY;
          this.lastLookX = t.clientX;
          this.lastLookY = t.clientY;
          this.cb.onTouchLookDelta(dx, dy);
        }
      }
    }, { passive: false });

    const clearLook = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.lookTouchId) {
          this.lookTouchId = null;
        }
      }
    };
    lookZone.addEventListener('touchend', clearLook);
    lookZone.addEventListener('touchcancel', clearLook);

    // Hold buttons (Fire, Jump/Jet)
    const bindHoldBtn = (sel: string, key: 'fire' | 'jump') => {
      const el = this.q(sel);
      const setOn = (on: boolean) => {
        if (this.touchInput) this.touchInput[key] = on;
        el.classList.toggle('active', on);
      };
      el.addEventListener('touchstart', (e) => { e.preventDefault(); setOn(true); }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); setOn(false); }, { passive: false });
      el.addEventListener('touchcancel', () => setOn(false));
      el.addEventListener('mousedown', () => setOn(true));
      el.addEventListener('mouseup', () => setOn(false));
    };
    bindHoldBtn('#tb-fire', 'fire');
    bindHoldBtn('#tb-fire-left', 'fire');
    bindHoldBtn('#tb-jump', 'jump');

    // ADS toggle button for ergonomic mobile aiming
    const adsBtn = this.q('#tb-ads');
    const toggleAds = (e: Event) => {
      e.preventDefault();
      if (!this.touchInput) return;
      this.touchInput.ads = !this.touchInput.ads;
      adsBtn.classList.toggle('active', this.touchInput.ads);
    };
    adsBtn.addEventListener('touchstart', toggleAds, { passive: false });
    adsBtn.addEventListener('click', toggleAds);

    const bindTap = (sel: string, fn: () => void) => {
      const el = this.q(sel);
      el.addEventListener('touchstart', (e) => { e.preventDefault(); fn(); }, { passive: false });
      el.addEventListener('click', (e) => { e.preventDefault(); fn(); });
    };
    bindTap('#tb-power', () => this.cb.onTouchPowerActivate());
    bindTap('#tb-reload', () => this.cb.onTouchReload());
    bindTap('#tb-crouch', () => this.cb.onTouchCrouchToggle());
    bindTap('#tb-wep', () => this.cb.onTouchWeaponCycle());
  }

  public setTouchMode(enabled: boolean): void {
    this.touchEnabled = enabled;
    (this.q('#sel-touch') as HTMLSelectElement).value = enabled ? 'touch' : 'desktop';
    (this.q('#sel-touch-pause') as HTMLSelectElement).value = enabled ? 'touch' : 'desktop';
    const hudVisible = this.hudLayer.classList.contains('visible');
    this.hudLayer.classList.toggle('touch-active', enabled);
    this.touchLayer.classList.toggle('visible', enabled && hudVisible);
  }

  public showLobby(show: boolean): void {
    this.lobbyModal.classList.toggle('hidden', !show);
    this.hudLayer.classList.toggle('visible', !show);
    this.hudLayer.classList.toggle('touch-active', this.touchEnabled);
    this.touchLayer.classList.toggle('visible', !show && this.touchEnabled);
    if (show) {
      this.pauseModal.classList.add('hidden');
      this.matchEndModal.classList.add('hidden');
      this.scoreboardEl.classList.remove('visible');
    }
  }

  public showMatchEnd(summary: MatchEndSummary): void {
    this.hideLoadoutPopup();
    this.showPause(false);
    this.scoreboardEl.classList.remove('visible');
    this.matchEndModal.classList.remove('hidden');

    const titleEl = this.q('#end-result-title');
    const subEl = this.q('#end-result-sub');
    if (summary.winnerTeam === 'draw') {
      titleEl.textContent = 'MATCH DRAW';
      titleEl.style.color = '#fbbf24';
      subEl.textContent = `8:00 ${summary.matchType === 'ctf' ? 'CAPTURE THE FLAG' : 'TEAM DEATHMATCH'} COMPLETE`;
    } else if (summary.winnerTeam === summary.localTeam) {
      titleEl.textContent = 'VICTORY';
      titleEl.style.color = '#4ade80';
      subEl.textContent = `${TEAM_CONFIGS[summary.winnerTeam].name} DOMINATES THE CITY`;
    } else {
      titleEl.textContent = 'DEFEAT';
      titleEl.style.color = '#f87171';
      subEl.textContent = `${TEAM_CONFIGS[summary.winnerTeam].name} WON THE 8:00 MATCH`;
    }

    const teams = getActiveTeams(summary.teamCount);
    const unit = summary.matchType === 'ctf' ? 'CAPTURES' : 'KILLS';
    this.q('#end-team-cards').innerHTML = teams
      .map((t) => {
        const cfg = TEAM_CONFIGS[t];
        const isWin = t === summary.winnerTeam;
        return `
        <div style="padding:12px;border-radius:10px;background:rgba(15,23,42,0.88);border:2px solid ${isWin ? cfg.hexColor : 'rgba(148,163,184,0.2)'};text-align:center">
          <div style="font-size:11px;font-weight:900;color:${cfg.hexColor};letter-spacing:0.08em">${cfg.name} ${t === summary.localTeam ? '(YOU)' : ''}</div>
          <div style="font-size:28px;font-weight:900;color:#f8fafc;margin:4px 0">${summary.teamScores[t]}</div>
          <div style="font-size:10px;color:#94a3b8;font-weight:700">${unit}</div>
        </div>`;
      })
      .join('');

    const kd = (summary.localKills / Math.max(1, summary.localDeaths)).toFixed(2);
    this.q('#end-personal-stats').innerHTML = `
      <span>YOUR KILLS: <b style="color:#38bdf8">${summary.localKills}</b></span>
      <span>DEATHS: <b style="color:#f87171">${summary.localDeaths}</b></span>
      <span>K/D: <b style="color:#fbbf24">${kd}</b></span>
      <span>CAPTURES: <b style="color:#4ade80">${summary.localCaptures}</b></span>
    `;

    this.q('#end-mvp-body').innerHTML = summary.topPlayers
      .slice(0, 8)
      .map(
        (e) => `
      <tr class="${e.isLocal ? 'local-row' : ''}">
        <td>${e.name} ${e.isBot ? '<span style="color:#64748b;font-size:10px">[AI]</span>' : ''}</td>
        <td style="color:${TEAM_CONFIGS[e.team].hexColor};font-weight:800">${TEAM_CONFIGS[e.team].shortName}</td>
        <td style="color:#38bdf8">${e.kills}</td>
        <td style="color:#f87171">${e.deaths}</td>
        <td style="color:#4ade80">${e.captures ?? 0}</td>
      </tr>`
      )
      .join('');
  }

  public hideMatchEnd(): void {
    this.matchEndModal.classList.add('hidden');
  }

  public isMatchEndVisible(): boolean {
    return !this.matchEndModal.classList.contains('hidden');
  }

  public showPause(show: boolean): void {
    this.pauseModal.classList.toggle('hidden', !show);
  }

  public isPauseVisible(): boolean {
    return !this.pauseModal.classList.contains('hidden');
  }

  public setPointerPromptVisible(show: boolean): void {
    this.pointerPrompt.classList.toggle(
      'visible',
      show && !this.touchEnabled && !this.isPauseVisible() && !this.isLoadoutPopupVisible()
    );
  }

  public showScoreboard(show: boolean, entries?: ScoreboardEntry[]): void {
    this.scoreboardEl.classList.toggle('visible', show);
    if (show && entries) {
      const sorted = [...entries].sort(
        (a, b) => (b.captures ?? 0) * 10 + b.kills - ((a.captures ?? 0) * 10 + a.kills) || a.deaths - b.deaths
      );
      const top = sorted.slice(0, 15);
      const localRow = sorted.find((e) => e.isLocal);
      if (localRow && !top.includes(localRow)) top.push(localRow);
      this.sbBody.innerHTML = top
        .map(
          (e) => `
        <tr class="${e.isLocal ? 'local-row' : ''}">
          <td>${e.name} ${e.isBot ? '<span style="color:#64748b;font-size:10px">[AI]</span>' : ''}</td>
          <td style="color:${TEAM_CONFIGS[e.team].hexColor};font-weight:800">${TEAM_CONFIGS[e.team].shortName}</td>
          <td style="color:#38bdf8">${e.kills}</td>
          <td style="color:#f87171">${e.deaths}</td>
          <td style="color:#4ade80">${e.captures ?? 0}</td>
        </tr>`
        )
        .join('');
    }
  }

  public setNetworkStatus(mode: NetTransportMode, roomCode: string, text: string): void {
    this.netStatusLobby.textContent = text;
    this.roomBadge.textContent = roomCode ? `ROOM ${roomCode}` : 'SOLO OPS';
    this.pauseRoomLabel.textContent = roomCode
      ? `${text} • Share URL: ?room=${roomCode}`
      : 'SOLO SKIRMISH MODE';
    this.q('#btn-copy-link').style.display = roomCode ? 'inline-block' : 'none';
  }

  public showToast(msg: string, duration = 2.6): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    this.toastTimer = duration;
  }

  public togglePerfOverlay(): void {
    this.perfVisible = !this.perfVisible;
    this.perfBox.classList.toggle('visible', this.perfVisible);
  }

  public triggerHitMarker(type: 'body' | 'headshot' | 'shield' | 'kill'): void {
    this.hitmarkerEl.className = `hitmarker show ${type}`;
    this.hitmarkerTimer = type === 'kill' ? 0.24 : 0.14;
  }

  public triggerDamageIndicator(relAngle: number, shieldAbsorbed: boolean): void {
    if (shieldAbsorbed) {
      this.fxShield.classList.add('ripple');
      this.shieldRippleTimer = 0.2;
    } else {
      this.fxDamage.classList.add('active');
      this.damageFxTimer = 0.28;
    }
    this.damageArrowEl.style.transform = `rotate(${(-relAngle * 180) / Math.PI}deg)`;
    this.damageArrowEl.style.opacity = '1';
  }

  public setStatusOverlay(effect: 'shield' | 'speed' | 'stealth', active: boolean): void {
    if (effect === 'shield') this.fxShield.classList.toggle('active', active);
    else if (effect === 'speed') this.fxSpeed.classList.toggle('active', active);
    else if (effect === 'stealth') this.fxStealth.classList.toggle('active', active);
  }

  public updateKillFeed(entries: KillFeedEntry[]): void {
    this.killFeedEl.innerHTML = entries
      .slice(0, 5)
      .map(
        (k) => `
      <div class="kill-row">
        <span class="killer">${k.killer}</span>
        <span class="weap">[${k.weapon}]</span>
        ${k.headshot ? '<span class="hs">HS</span>' : ''}
        <span class="victim">${k.victim}</span>
      </div>`
      )
      .join('');
  }

  public updateFrame(
    dt: number,
    state: {
      hp: number;
      armor: number;
      shield: number;
      maxShield: number;
      kills: number;
      deaths: number;
      zoneName: string;
      indoors: boolean;
      alive: boolean;
      respawnTimer: number;
      lastKiller: string;
      weaponId: WeaponId;
      weaponName: string;
      primarySpec: WeaponSpec;
      sidearmSpec: WeaponSpec;
      activeSlot: 1 | 2;
      scopedOverlay: boolean;
      scopeLabel: string;
      mag: number;
      reserve: number;
      isReloading: boolean;
      reloadProgress: number;
      spread: number;
      adsAmount: number;
      powerHud: PowerHudSnapshot;
      perf: PerformanceStats;
      matchType: MatchType;
      teamCount: TeamCount;
      teamScores: Record<TeamId, number>;
      matchTimeRemaining: number;
      flags: FlagHudSnapshot[];
      carryingEnemyFlagTeam: TeamId | null;
      playerPos: THREE.Vector3;
      playerYaw: number;
      friendlies: { x: number; z: number }[];
      enemies: { x: number; z: number; alert: boolean; color?: string }[];
      pickups: WorldPowerPickup[];
      reconTargets: ReconTargetMarker[];
      camera: THREE.PerspectiveCamera;
    }
  ): void {
    // Timers
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) this.hitmarkerEl.classList.remove('show');
    }
    if (this.damageFxTimer > 0) {
      this.damageFxTimer -= dt;
      if (this.damageFxTimer <= 0) {
        this.fxDamage.classList.remove('active');
        this.damageArrowEl.style.opacity = '0';
      }
    }
    if (this.shieldRippleTimer > 0) {
      this.shieldRippleTimer -= dt;
      if (this.shieldRippleTimer <= 0) {
        this.fxShield.classList.remove('ripple');
        this.damageArrowEl.style.opacity = '0';
      }
    }

    // Zone, Team Scores, 8:00 Match Timer, CTF Flag Status & K/D
    this.zoneText.textContent = state.zoneName;
    this.indoorBadge.style.display = state.indoors ? 'inline-block' : 'none';
    this.kdKills.textContent = String(state.kills);
    this.kdDeaths.textContent = String(state.deaths);

    const rem = Math.max(0, Math.ceil(state.matchTimeRemaining));
    const mins = Math.floor(rem / 60);
    const secs = rem % 60;
    this.matchTimerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    this.matchTimerEl.classList.toggle('urgent', rem <= 30);

    const activeTeams = getActiveTeams(state.teamCount);
    this.teamScoresWrap.innerHTML = activeTeams
      .map(
        (t) =>
          `<span class="team-pill team-${t}">${TEAM_CONFIGS[t].shortName} <b>${state.teamScores[t]}</b></span>`
      )
      .join('');

    if (state.matchType === 'ctf' && state.flags.length > 0) {
      this.ctfStripEl.classList.add('visible');
      this.ctfStripEl.innerHTML = state.flags
        .map((f) => {
          const cfg = TEAM_CONFIGS[f.team];
          const status = f.state === 'home' ? 'HOME' : f.state === 'dropped' ? 'DROPPED' : 'TAKEN!';
          return `<span style="color:${cfg.hexColor}">⚑ ${cfg.shortName}: ${status}</span>`;
        })
        .join('<span style="color:#475569">|</span>');

      if (state.carryingEnemyFlagTeam) {
        this.ctfCarryEl.classList.add('visible');
        this.ctfCarryEl.textContent = `⚑ CARRYING ${TEAM_CONFIGS[state.carryingEnemyFlagTeam].shortName} FLAG — RETURN TO ALPHA BASE!`;
      } else {
        this.ctfCarryEl.classList.remove('visible');
      }
    } else {
      this.ctfStripEl.classList.remove('visible');
      this.ctfCarryEl.classList.remove('visible');
    }

    // Vitals
    this.hpVal.textContent = String(Math.ceil(state.hp));
    this.hpBar.style.width = `${Math.max(0, Math.min(100, state.hp))}%`;
    this.armorVal.textContent = String(Math.ceil(state.armor));
    this.armorBar.style.width = `${Math.max(0, Math.min(100, (state.armor / 50) * 100))}%`;
    if (state.shield > 0.5) {
      this.shieldRow.style.display = 'flex';
      this.shieldVal.textContent = String(Math.ceil(state.shield));
      this.shieldBar.style.width = `${Math.min(100, (state.shield / state.maxShield) * 100)}%`;
    } else {
      this.shieldRow.style.display = 'none';
    }

    // Weapons (Strict 2-Slot Display: Slot 1 Primary + Slot 2 Sidearm)
    this.weaponNameEl.textContent = state.weaponName;
    this.ammoMagEl.textContent = String(state.mag);
    this.ammoMagEl.style.color = state.mag <= 5 ? '#f87171' : '#f8fafc';
    this.ammoResEl.textContent = `/ ${state.reserve}`;
    this.reloadTrack.classList.toggle('active', state.isReloading);
    if (state.isReloading) {
      this.reloadFill.style.width = `${Math.round(state.reloadProgress * 100)}%`;
    }
    const slot1El = this.weaponSlotEls[0];
    const slot2El = this.weaponSlotEls[1];
    if (slot1El) {
      slot1El.textContent = `1 ${state.primarySpec.shortName}`;
      slot1El.classList.toggle('active', state.activeSlot === 1);
    }
    if (slot2El) {
      slot2El.textContent = `2 ${state.sidearmSpec.shortName}`;
      slot2El.classList.toggle('active', state.activeSlot === 2);
    }

    // Dynamic Crosshair, Precision Sniper/Marksman Scope Overlay & ADS vignette
    const gap = Math.round(7 + state.spread * 360);
    this.chTop.style.bottom = `${gap}px`;
    this.chBot.style.top = `${gap}px`;
    this.chLeft.style.right = `${gap}px`;
    this.chRight.style.left = `${gap}px`;
    const chOpacity = state.scopedOverlay ? 0 : Math.max(0.0, 1 - state.adsAmount * 1.15);
    this.reticleEl.style.opacity = String(state.alive ? chOpacity : 0);
    this.scopeOverlay.classList.toggle('active', state.scopedOverlay && state.alive);
    if (state.scopedOverlay) {
      this.scopeZoomBadge.textContent = state.scopeLabel;
    }
    this.fxAds.classList.toggle('active', state.adsAmount > 0.45 && !state.scopedOverlay && state.alive);

    // Power HUD
    const ph = state.powerHud;
    if (ph.activePower) {
      this.powerTitle.textContent = ph.activePower.shortName;
      this.powerTitle.style.color = ph.activePower.hexColor;
      this.powerKey.textContent = `${ph.activeRemaining.toFixed(1)}s`;
      this.powerBar.style.background = ph.activePower.hexColor;
      this.powerBar.style.width = `${Math.max(0, (ph.activeRemaining / ph.activeDuration) * 100)}%`;
      this.powerSub.textContent =
        ph.activePower.id === 'flight'
          ? 'ACTIVE — Hold [SPACE] / JET to fly upward!'
          : 'TACTICAL ABILITY ACTIVE';
    } else if (ph.cooldownRemaining > 0) {
      this.powerTitle.textContent = 'RECHARGING';
      this.powerTitle.style.color = '#94a3b8';
      this.powerKey.textContent = `${ph.cooldownRemaining.toFixed(1)}s`;
      this.powerBar.style.background = '#64748b';
      this.powerBar.style.width = `${Math.max(0, (1 - ph.cooldownRemaining / ph.cooldownTotal) * 100)}%`;
      this.powerSub.textContent = ph.equippedPower
        ? `Queued: ${ph.equippedPower.shortName}`
        : 'Cooldown in progress';
    } else if (ph.equippedPower) {
      this.powerTitle.textContent = ph.equippedPower.shortName;
      this.powerTitle.style.color = ph.equippedPower.hexColor;
      this.powerKey.textContent = this.touchEnabled ? 'PWR' : '[E]';
      this.powerBar.style.background = ph.equippedPower.hexColor;
      this.powerBar.style.width = '100%';
      this.powerSub.textContent = ph.equippedPower.description;
    } else {
      this.powerTitle.textContent = 'NO POWER MODULE';
      this.powerTitle.style.color = '#94a3b8';
      this.powerKey.textContent = '--';
      this.powerBar.style.width = '0%';
      this.powerSub.textContent = 'Collect glowing modules on roofs, interiors & streets';
    }

    // Death Overlay
    this.deathOverlay.classList.toggle('visible', !state.alive);
    if (!state.alive) {
      this.deathInfoEl.textContent = `Eliminated by ${state.lastKiller}`;
      this.deathTimerEl.textContent = `Redeploying in ${state.respawnTimer.toFixed(1)}s...`;
    }

    // Perf stats overlay
    if (this.perfVisible) {
      this.perfBox.innerHTML = `
        FPS: <b>${state.perf.fps}</b> (${state.perf.frameMs.toFixed(1)} ms)<br/>
        Draw Calls: <b>${state.perf.drawCalls}</b><br/>
        Triangles: <b>${(state.perf.triangles / 1000).toFixed(1)}k</b><br/>
        Chunks: <b>${state.perf.visibleChunks}/${state.perf.totalChunks}</b> (Culled: ${state.perf.culledChunks})
      `;
    }

    // Minimap Radar (Buildings, Powerups, Friendlies, Enemies & CTF Flags)
    this.renderMinimap(
      state.playerPos,
      state.playerYaw,
      state.friendlies,
      state.enemies,
      state.pickups,
      state.flags,
      ph.reconActive
    );

    // Thermal Recon wallhack 3D->2D screen markers
    this.renderReconMarkers(state.reconTargets, ph.reconActive, state.camera, state.playerPos);
  }

  private renderMinimap(
    playerPos: THREE.Vector3,
    yaw: number,
    friendlies: { x: number; z: number }[],
    enemies: { x: number; z: number; alert: boolean; color?: string }[],
    pickups: WorldPowerPickup[],
    flags: FlagHudSnapshot[],
    reconActive: boolean
  ): void {
    const ctx = this.minimapCtx;
    const W = this.minimapCanvas.width;
    const H = this.minimapCanvas.height;
    const half = W * 0.5;
    const range = 110;
    const scale = half / range;

    ctx.fillStyle = '#09101a';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(yaw);

    // Draw nearby buildings
    for (let i = 0; i < this.minimapBuildings.length; i++) {
      const b = this.minimapBuildings[i];
      const dx = (b.x - playerPos.x) * scale;
      const dz = (b.z - playerPos.z) * scale;
      if (Math.abs(dx) > half + 30 || Math.abs(dz) > half + 30) continue;
      ctx.fillStyle = b.enterable ? 'rgba(56, 189, 248, 0.28)' : 'rgba(100, 116, 139, 0.34)';
      ctx.strokeStyle = b.enterable ? 'rgba(125, 211, 252, 0.65)' : 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1;
      const bw = b.w * scale;
      const bd = b.d * scale;
      ctx.fillRect(dx - bw * 0.5, dz - bd * 0.5, bw, bd);
      ctx.strokeRect(dx - bw * 0.5, dz - bd * 0.5, bw, bd);
    }

    // Power pickups
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p.available) continue;
      const dx = (p.spawn.x - playerPos.x) * scale;
      const dz = (p.spawn.z - playerPos.z) * scale;
      if (dx * dx + dz * dz > half * half) continue;
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(dx, dz, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Friendly teammates (subtle sky-blue dots)
    ctx.fillStyle = 'rgba(56, 189, 248, 0.8)';
    for (let i = 0; i < friendlies.length; i++) {
      const fr = friendlies[i];
      const dx = (fr.x - playerPos.x) * scale;
      const dz = (fr.z - playerPos.z) * scale;
      if (dx * dx + dz * dz > (half - 4) * (half - 4)) continue;
      ctx.beginPath();
      ctx.arc(dx, dz, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Enemies (team-colored when firing/close/Recon)
    for (let i = 0; i < enemies.length; i++) {
      const en = enemies[i];
      if (!reconActive && !en.alert) continue;
      const dx = (en.x - playerPos.x) * scale;
      const dz = (en.z - playerPos.z) * scale;
      const d = Math.hypot(dx, dz);
      if (!reconActive && d > half) continue;
      const clampedX = d > half - 5 ? (dx / d) * (half - 5) : dx;
      const clampedZ = d > half - 5 ? (dz / d) * (half - 5) : dz;
      ctx.fillStyle = en.color || '#ef4444';
      ctx.beginPath();
      ctx.arc(clampedX, clampedZ, reconActive ? 3.2 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // CTF Flags (large glowing squares clamped to radar edge so you ALWAYS know where every flag is!)
    for (let i = 0; i < flags.length; i++) {
      const fl = flags[i];
      const dx = (fl.x - playerPos.x) * scale;
      const dz = (fl.z - playerPos.z) * scale;
      const d = Math.hypot(dx, dz);
      const cx = d > half - 7 ? (dx / d) * (half - 7) : dx;
      const cz = d > half - 7 ? (dz / d) * (half - 7) : dz;
      ctx.fillStyle = TEAM_CONFIGS[fl.team].hexColor;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.fillRect(cx - 4, cz - 4, 8, 8);
      ctx.strokeRect(cx - 4, cz - 4, 8, 8);
    }

    ctx.restore();

    // Recon sweeping ring visual on minimap
    if (reconActive) {
      const pulse = ((performance.now() * 0.001) % 1) * half;
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(half, half, pulse, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Player FOV cone & center triangle
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(half, half, half * 0.65, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(half, half - 6);
    ctx.lineTo(half - 4.5, half + 5);
    ctx.lineTo(half + 4.5, half + 5);
    ctx.closePath();
    ctx.fill();
  }

  private renderReconMarkers(
    targets: ReconTargetMarker[],
    reconActive: boolean,
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3
  ): void {
    if (!reconActive || targets.length === 0) {
      if (this.reconContainer.childElementCount > 0) {
        this.reconContainer.innerHTML = '';
      }
      return;
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    const proj = new THREE.Vector3();
    let html = '';

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const dist = playerPos.distanceTo(t.worldPos);
      if (dist > 140) continue;
      proj.copy(t.worldPos);
      proj.y += 1.25;
      proj.project(camera);
      if (proj.z >= 1) continue; // behind camera
      const sx = (proj.x * 0.5 + 0.5) * w;
      const sy = (-proj.y * 0.5 + 0.5) * h;
      if (sx < -30 || sx > w + 30 || sy < -30 || sy > h + 30) continue;

      html += `
        <div class="recon-tag" style="left:${sx.toFixed(0)}px;top:${sy.toFixed(0)}px">
          <div class="recon-diamond"></div>
          <div class="recon-label">${t.name} • ${Math.round(dist)}m</div>
        </div>
      `;
    }
    this.reconContainer.innerHTML = html;
  }
}
