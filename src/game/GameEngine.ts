import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {
  GameMode,
  getActiveTeams,
  KillFeedEntry,
  MATCH_DURATION_SECONDS,
  MatchType,
  PerformanceStats,
  QUALITY_PRESETS,
  QualityPreset,
  ScoreboardEntry,
  TEAM_CONFIGS,
  TeamCount,
  TeamId,
} from './types';
import { createCityMaterials } from './graphics/ProceduralTextures';
import { buildAtmosphericSkyAndIBL, createTacticalColorGradePass } from './graphics/CinematicPostFX';
import { EffectsManager } from './graphics/EffectsManager';
import { CollisionWorld } from './world/CollisionWorld';
import { ChunkCuller } from './world/ChunkCuller';
import { generateTacticalCity, GeneratedCity } from './world/CityGenerator';
import { SoundEngine } from './audio/SoundEngine';
import { WeaponSystem } from './weapons/WeaponSystem';
import { WEAPON_MAP } from './weapons/WeaponDefinitions';
import { PlayerController } from './player/PlayerController';
import { PowerManager } from './powers/PowerManager';
import { PowerRuntimeContext } from './powers/PowerBase';
import { BotManager } from './ai/BotManager';
import { CaptureTheFlagManager, FlagCarrierActor } from './modes/CaptureTheFlagManager';
import { CharacterMesh } from './entities/CharacterMesh';
import { NetworkManager } from './net/NetworkManager';
import { PhoneControllerHost } from './net/PhoneControllerHost';
import { HUDManager, ReconTargetMarker, StartGameConfig } from './ui/HUDManager';

interface RemoteAvatarEntry {
  mesh: CharacterMesh;
  displayPos: THREE.Vector3;
  displayYaw: number;
  lastFiredTime: number;
}

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private sunLight: THREE.DirectionalLight;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private colorGradePass: ShaderPass | null = null;
  private sunDirection = new THREE.Vector3(0.65, 0.42, 0.62).normalize();
  private hitChromaticTimer = 0;
  private quality: QualityPreset = 'high';

  private collision = new CollisionWorld();
  private culler = new ChunkCuller();
  private city: GeneratedCity;
  private effects: EffectsManager;
  private sound = new SoundEngine();
  private weapons: WeaponSystem;
  private player: PlayerController;
  private powers: PowerManager;
  private bots: BotManager;
  private ctf: CaptureTheFlagManager;
  private network = new NetworkManager();
  private phoneController = new PhoneControllerHost();
  private hud: HUDManager;

  private remoteAvatars = new Map<string, RemoteAvatarEntry>();

  // Match state (2 or 3 teams, 100 combatants, TDM or CTF, 8:00 timer, unlimited respawns)
  private inMatch = false;
  private matchEnded = false;
  private mode: GameMode = 'solo';
  private matchType: MatchType = 'tdm';
  private teamCount: TeamCount = 2;
  private localTeam: TeamId = 'alpha';
  private teamScores: Record<TeamId, number> = { alpha: 0, bravo: 0, charlie: 0 };
  private matchTimeRemaining = MATCH_DURATION_SECONDS;
  private lastStartConfig: StartGameConfig | null = null;
  private playerName = 'VANGUARD-01';
  private localKills = 0;
  private localDeaths = 0;
  private localCaptures = 0;
  private lastKillerText = 'HOSTILE';
  private killFeed: KillFeedEntry[] = [];
  private nextKillId = 1;

  // Frame loop & perf metrics
  private lastTime = performance.now();
  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private currentFrameMs = 16.6;
  private jetParticleAccum = 0;
  private lobbyOrbitAngle = 0;

  constructor(canvas: HTMLCanvasElement, hudRoot: HTMLElement) {
    this.canvas = canvas;

    // 1. Renderer setup
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.56;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;

    // 2. Scene, Call of Duty Golden-Hour Atmospheric Sky + PMREM IBL Reflections & Lighting
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x9ea8b4, 0.0024);

    this.camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.08,
      620
    );
    this.scene.add(this.camera);

    const { sunDirection } = buildAtmosphericSkyAndIBL(this.renderer, this.scene);
    this.sunDirection.copy(sunDirection);

    // Tactical golden-hour key light + cool sky/asphalt bounce fill
    const hemi = new THREE.HemisphereLight(0xb9cfe4, 0x3b3d42, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffe0b5, 2.35);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(170);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 15;
    this.sunLight.shadow.camera.far = 360;
    const sc = 95;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const fillLight = new THREE.DirectionalLight(0x7ca7d6, 0.55);
    fillLight.position.set(-75, 55, -85);
    this.scene.add(fillLight);

    // 3. Build procedural PBR tactical city with merged chunks & frustum/distance culler
    const cityMats = createCityMaterials();
    this.city = generateTacticalCity(cityMats, this.collision, this.culler);
    this.scene.add(this.city.root);

    // 4. Core gameplay subsystems
    this.effects = new EffectsManager(this.scene, 260);
    this.weapons = new WeaponSystem(this.camera);
    this.player = new PlayerController(canvas);
    this.powers = new PowerManager(this.scene, this.city.powerSpawns);
    this.bots = new BotManager(this.scene, this.city.navNodes, this.city.spawnPoints);
    this.ctf = new CaptureTheFlagManager(this.scene);

    // Check URL ?room=CODE for direct multiplayer invite links
    const params = new URLSearchParams(window.location.search);
    const initialRoom = (params.get('room') || '').toUpperCase().slice(0, 10);

    // 5. HUD & Lobby UI
    this.hud = new HUDManager(
      hudRoot,
      {
        onStartGame: (cfg) => void this.startMatch(cfg),
        onRematch: () => {
          if (this.lastStartConfig) void this.startMatch(this.lastStartConfig);
        },
        onConfirmSpawnLoadout: (primaryId, sidearmId) => this.confirmSpawnLoadout(primaryId, sidearmId),
        onResumeGame: () => this.resumeFromPause(),
        onReturnToLobby: () => this.returnToLobby(),
        onQualityChange: (preset) => this.applyQualityPreset(preset),
        onVolumeChange: (vol) => this.sound.setVolume(vol),
        onMuteToggle: () => {
          const next = !this.sound.isMuted();
          this.sound.setMuted(next);
          return next;
        },
        onSensitivityChange: (sens) => {
          this.player.mouseSensitivity = sens;
        },
        onTouchToggle: (enabled) => {
          this.player.touchControlsVisible = enabled;
          if (enabled) this.player.exitPointerLock();
        },
        onCopyInviteLink: () => this.network.getShareableLink(),
        onGetPhoneControllerInfo: () => this.getPhoneControllerInfo(),
        onTouchLookDelta: (dx, dy) => this.player.applyTouchLook(dx, dy),
        onTouchWeaponCycle: () => {
          this.weapons.cycleWeapon(1);
          this.sound.playReload('start');
        },
        onTouchPowerActivate: () => this.activateLocalPower(),
        onTouchReload: () => this.requestReload(),
        onTouchCrouchToggle: () => {
          this.player.crouching = !this.player.crouching;
        },
        onRequestPointerLock: () => {
          this.sound.unlock();
          this.player.requestPointerLock();
        },
      },
      initialRoom
    );

    this.hud.setMinimapBuildings(this.city.minimapBuildings);
    this.hud.attachTouchState(this.player.touch);
    this.player.touchControlsVisible = this.hud.isTouchEnabled();

    // Apply initial preset (mobile defaults to low 60 FPS, desktop to high HD)
    this.applyQualityPreset(this.hud.isTouchEnabled() ? 'low' : 'high');

    this.wireCallbacks();
    this.refreshPhoneControllerUI();
    window.setTimeout(() => this.refreshPhoneControllerUI(), 900);
    window.addEventListener('resize', () => this.onResize());

    // Start render loop
    this.lastTime = performance.now();
    requestAnimationFrame(this.loop);
  }

  private getPhoneControllerInfo() {
    return {
      pairCode: this.phoneController.pairCode,
      usbUrl: this.phoneController.getUsbLocalhostUrl(),
      lanUrl: this.phoneController.getLanControllerUrl(),
      connected: this.phoneController.padConnected,
      deviceName: this.phoneController.padDeviceName || 'Phone Pad',
    };
  }

  private refreshPhoneControllerUI(): void {
    this.hud.updatePhoneControllerUI(this.getPhoneControllerInfo());
  }

  private setupPostProcessing(enabled: boolean): void {
    if (!enabled) {
      this.composer = null;
      this.bloomPass = null;
      this.colorGradePass = null;
      return;
    }
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.16, // crisp controlled bloom on emissives & muzzle flashes without sky blowout
      0.35,
      1.15
    );
    composer.addPass(bloom);
    const grade = createTacticalColorGradePass();
    composer.addPass(grade);
    this.composer = composer;
    this.bloomPass = bloom;
    this.colorGradePass = grade;
  }

  public applyQualityPreset(preset: QualityPreset): void {
    this.quality = preset;
    const cfg = QUALITY_PRESETS[preset];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap));
    this.renderer.shadowMap.enabled = cfg.shadowsEnabled;
    this.sunLight.castShadow = cfg.shadowsEnabled;
    if (cfg.shadowsEnabled && this.sunLight.shadow.mapSize.width !== cfg.shadowMapSize) {
      this.sunLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.culler.setDistances(cfg.maxChunkDistance, cfg.interiorCullDistance);
    this.effects.setMaxParticles(cfg.maxParticles);
    this.setupPostProcessing(cfg.bloomEnabled);
    this.onResize();
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
  }

  private getPowerContext(): PowerRuntimeContext {
    return {
      player: this.player,
      weapons: this.weapons,
      sound: this.sound,
      spawnHoloClone: (origin, yaw, dir, duration) => {
        const cloneId = `holo_${this.network.localId}_${Date.now()}`;
        this.powers.spawnHoloCloneEntity(
          cloneId,
          this.network.localId,
          origin,
          yaw,
          dir.x,
          dir.z,
          duration
        );
        this.network.sendHoloClone({
          ownerId: this.network.localId,
          cloneId,
          x: origin.x,
          y: origin.y,
          z: origin.z,
          yaw,
          dirX: dir.x,
          dirZ: dir.z,
          duration,
        });
      },
      triggerReconPulse: (origin, duration) => {
        this.powers.triggerReconWave(origin, duration);
      },
      onStatusEffectChange: (effect, active) => {
        if (effect === 'shield' || effect === 'speed' || effect === 'stealth') {
          this.hud.setStatusOverlay(effect, active);
        }
      },
    };
  }

  private wireCallbacks(): void {
    // Player callbacks
    this.player.onLookDelta = (dx, dy) => this.weapons.addLookSway(dx, dy);
    this.player.onFootstep = (surf, sprinting) => {
      this.sound.playFootstep(surf, sprinting, this.player.stealthActive);
    };
    this.player.onWeaponSlot = (slot) => {
      if (this.weapons.switchBySlot(slot)) this.sound.playReload('start');
    };
    this.player.onWeaponCycle = (dir) => {
      this.weapons.cycleWeapon(dir);
      this.sound.playReload('start');
    };
    this.player.onReloadRequest = () => this.requestReload();
    this.player.onPowerActivate = () => this.activateLocalPower();
    this.player.onMeleeRequest = () => this.performMelee();
    this.player.onTogglePerf = () => this.hud.togglePerfOverlay();
    this.player.onToggleScoreboard = (show) => {
      this.hud.showScoreboard(show, show ? this.buildScoreboard() : undefined);
    };
    this.player.onPauseToggle = () => {
      if (!this.inMatch) return;
      const open = !this.hud.isPauseVisible();
      this.hud.showPause(open);
      if (open) {
        this.player.exitPointerLock();
      } else {
        this.resumeFromPause();
      }
    };
    this.player.onShieldHit = () => {
      this.sound.playHitMarker('shield');
    };
    this.player.onDamageTaken = (relAngle, _amount, shieldAbsorbed) => {
      this.hud.triggerDamageIndicator(relAngle, shieldAbsorbed);
      this.hitChromaticTimer = 0.25;
      this.phoneController.sendHaptic('damage');
    };
    this.player.onDeath = (killerName, weaponName) => {
      this.localDeaths++;
      this.lastKillerText = `${killerName} [${weaponName}]`;
      this.ctf.dropFlagForCarrier(this.network.localId);
      this.powers.forceClearActive(this.getPowerContext());
      this.pushKillFeed(killerName, this.playerName, weaponName, false);
      this.network.sendKillFeed(killerName, this.playerName, weaponName, false);
    };

    // USB Cable / Local Phone Controller Host callbacks
    this.phoneController.onInfoUpdated = () => this.refreshPhoneControllerUI();
    this.phoneController.onConnectionChange = (connected, deviceName) => {
      this.player.phone.active = connected;
      if (!connected) {
        this.player.phone.moveX = 0;
        this.player.phone.moveY = 0;
        this.player.phone.sprint = false;
        this.player.phone.fire = false;
        this.player.phone.ads = false;
        this.player.phone.jump = false;
      }
      this.refreshPhoneControllerUI();
      if (this.inMatch) {
        this.hud.showToast(
          connected ? `USB PHONE PAD CONNECTED (${deviceName})` : 'USB PHONE PAD DISCONNECTED',
          3.0
        );
      }
    };

    this.phoneController.onInputPacket = (pkt) => {
      this.player.phone.active = true;
      this.player.phone.moveX = pkt.moveX;
      this.player.phone.moveY = pkt.moveY;
      this.player.phone.sprint = pkt.sprint;
      this.player.phone.fire = pkt.fire;
      this.player.phone.ads = pkt.ads;
      this.player.phone.jump = pkt.jump;

      if (pkt.lookDx !== 0 || pkt.lookDy !== 0) {
        this.player.applyTouchLook(pkt.lookDx, pkt.lookDy);
      }

      if (pkt.action === 'reload') this.requestReload();
      else if (pkt.action === 'power') this.activateLocalPower();
      else if (pkt.action === 'crouch') this.player.crouching = !this.player.crouching;
      else if (pkt.action === 'melee') this.performMelee();
      else if (pkt.action === 'weapon_next') {
        this.weapons.cycleWeapon(1);
        this.sound.playReload('start');
      } else if (pkt.action === 'weapon_1') {
        if (this.weapons.switchBySlot(1)) this.sound.playReload('start');
      } else if (pkt.action === 'weapon_2') {
        if (this.weapons.switchBySlot(2)) this.sound.playReload('start');
      } else if (pkt.action === 'confirm_loadout' && this.player.loadoutPickerOpen) {
        this.hud.confirmCurrentLoadout();
      } else if (pkt.action === 'deploy_solo' && !this.inMatch) {
        void this.startMatch(this.hud.getCurrentSoloConfig());
      }
    };

    // Power callbacks
    this.powers.onPowerCollected = (spawnId, cfg) => {
      this.hud.showToast(`MODULE READY [E]: ${cfg.name.toUpperCase()}`, 2.8);
      this.network.sendPickup(spawnId);
    };
    this.powers.onPowerActivated = (cfg) => {
      this.hud.showToast(`ACTIVATED: ${cfg.name.toUpperCase()}`, 2.0);
    };
    this.powers.onHoloDestroyed = (pos) => {
      this.effects.spawnHoloBurst(pos);
      this.sound.playImpact('glass', pos);
    };

    // CTF Objective events
    this.ctf.onFlagEvent = (kind, flagTeam, actorName, actorTeam, isLocal) => {
      const fName = TEAM_CONFIGS[flagTeam].shortName;
      const aName = TEAM_CONFIGS[actorTeam].shortName;
      if (kind === 'capture') {
        this.teamScores[actorTeam]++;
        if (isLocal) {
          this.localCaptures++;
          this.sound.playPowerPickup();
          this.phoneController.sendHaptic('kill');
        } else {
          const b = this.bots.bots.find((x) => x.name === actorName);
          if (b) b.captures++;
        }
        this.pushKillFeed(actorName, `${fName} FLAG`, 'CAPTURED', true);
        this.hud.showToast(`⚑ ${aName} CAPTURED ${fName} FLAG! (+1)`, 3.2);
      } else if (kind === 'pickup') {
        if (isLocal) {
          this.sound.playPowerPickup();
          this.hud.showToast(`⚑ YOU TOOK ${fName} FLAG! RETURN TO ${aName} BASE!`, 3.4);
        } else if (flagTeam === this.localTeam) {
          this.hud.showToast(`⚠ ${actorName} STOLE YOUR FLAG!`, 2.6);
        }
      } else if (kind === 'return') {
        if (isLocal) {
          this.sound.playPowerPickup();
          this.hud.showToast(`⚑ YOU RETURNED ${fName} FLAG TO BASE!`, 2.6);
        }
      }
    };

    // Bot callbacks
    this.bots.onBotFire = (bot, origin, _dir, hitPlayer, hitHoloId, endPoint, playFx) => {
      const spec = WEAPON_MAP[bot.weaponId];
      if (playFx) {
        const botIndoors = this.collision.isIndoors(bot.position.x, bot.position.y + 1, bot.position.z);
        this.sound.playGunshot(bot.weaponId, origin, botIndoors);
        this.effects.spawnTracer(origin, endPoint, spec.tracerColor);
      }

      if (hitHoloId) {
        this.powers.damageHoloClone(hitHoloId, spec.damage * 0.7);
      } else if (hitPlayer && bot.team !== this.localTeam) {
        const dmg = bot.weaponId === 'm870' ? 22 : spec.damage * 0.52;
        const died = this.player.takeDamage(dmg, origin, bot.name, spec.shortName);
        if (died) {
          bot.kills++;
          if (this.matchType === 'tdm') this.teamScores[bot.team]++;
        }
      } else if (playFx) {
        this.effects.spawnImpact(endPoint, new THREE.Vector3(0, 1, 0), 'concrete');
      }
    };
    this.bots.onBotEliminated = (killerName, killerTeam, bot, weaponName, headshot, showInFeed) => {
      this.ctf.dropFlagForCarrier(bot.id);
      if (this.matchType === 'tdm') {
        this.teamScores[killerTeam]++;
      }
      // Show local player's kills & select skirmishes in kill feed without spamming 99 bots
      if (showInFeed || Math.random() < 0.25) {
        this.pushKillFeed(killerName, bot.name, weaponName, headshot);
      }
    };

    // Multiplayer Network callbacks
    this.network.onStatusChange = (mode, roomCode, text) => {
      this.hud.setNetworkStatus(mode, roomCode, text);
      if (this.inMatch && roomCode) {
        this.hud.showToast(text, 3.0);
      }
    };
    this.network.onRemoteFire = (ev) => {
      const start = new THREE.Vector3(...ev.origin);
      const dir = new THREE.Vector3(...ev.direction);
      const end = ev.hitPoint
        ? new THREE.Vector3(...ev.hitPoint)
        : start.clone().addScaledVector(dir, 90);
      const spec = WEAPON_MAP[ev.weaponId] || WEAPON_MAP.m4a1;
      this.effects.spawnTracer(start, end, spec.tracerColor);
      this.sound.playGunshot(ev.weaponId, start, this.collision.isIndoors(start.x, start.y, start.z));
      const av = this.remoteAvatars.get(ev.shooterId);
      if (av) {
        av.mesh.triggerMuzzleFlash();
        av.lastFiredTime = performance.now() * 0.001;
      }
    };
    this.network.onRemoteDamage = (ev) => {
      const attacker = this.network.remotePlayers.get(ev.attackerId);
      const src = attacker ? new THREE.Vector3(attacker.x, attacker.y + 1.5, attacker.z) : null;
      this.player.takeDamage(ev.amount, src, ev.attackerName, ev.weaponName);
    };
    this.network.onRemotePickup = (spawnId) => {
      this.powers.markPickupConsumed(spawnId);
    };
    this.network.onRemoteHolo = (ev) => {
      this.powers.spawnHoloCloneEntity(
        ev.cloneId,
        ev.ownerId,
        new THREE.Vector3(ev.x, ev.y, ev.z),
        ev.yaw,
        ev.dirX,
        ev.dirZ,
        ev.duration
      );
    };
    this.network.onRemoteKill = (killer, victim, weapon, headshot) => {
      this.pushKillFeed(killer, victim, weapon, headshot);
    };
    this.network.onRemoteLeave = (id) => {
      const av = this.remoteAvatars.get(id);
      if (av) {
        this.scene.remove(av.mesh.root);
        this.remoteAvatars.delete(id);
      }
    };
  }

  private async startMatch(cfg: StartGameConfig): Promise<void> {
    this.sound.unlock();
    this.lastStartConfig = cfg;
    this.mode = cfg.mode;
    this.matchType = cfg.matchType;
    this.teamCount = cfg.teamCount;
    this.localTeam = 'alpha';
    this.teamScores = { alpha: 0, bravo: 0, charlie: 0 };
    this.matchTimeRemaining = MATCH_DURATION_SECONDS;
    this.matchEnded = false;
    this.playerName = cfg.playerName || 'VANGUARD-01';
    this.localKills = 0;
    this.localDeaths = 0;
    this.localCaptures = 0;
    this.killFeed = [];
    this.hud.updateKillFeed([]);
    this.hud.hideMatchEnd();

    this.applyQualityPreset(cfg.quality);
    this.player.touchControlsVisible = cfg.touchEnabled;
    this.hud.setTouchMode(cfg.touchEnabled);

    // Equip starter 2-weapon loadout (1 Primary + 1 Sidearm)
    this.weapons.setLoadout(cfg.starterPrimary, cfg.starterSidearm);
    this.powers.forceClearActive(this.getPowerContext());
    this.powers.equippedPowerId = 'flight';

    // Setup Capture the Flag bases if CTF mode
    this.ctf.setup(cfg.matchType === 'ctf', cfg.teamCount);

    // Spawn 100 total combatants (player + 99 team bots, or chosen count) evenly across 2 or 3 teams!
    this.bots.spawnTeamBots(cfg.totalCombatants, cfg.teamCount, cfg.matchType, 1, this.localTeam);

    // Spawn player at Team Alpha front courtyard facing Central Plaza
    const alphaBase = CaptureTheFlagManager.getTeamBasePos(this.localTeam, this.teamCount);
    const startSpawn = new THREE.Vector3(alphaBase.x, 0.35, alphaBase.z + 6);
    this.player.spawnAt(startSpawn, true);
    this.player.playing = true;
    this.inMatch = true;

    this.hud.showLobby(false);
    this.hud.showPause(false);

    const modeTag = `${cfg.matchType.toUpperCase()} • ${cfg.teamCount}T • ${cfg.totalCombatants}`;
    if (cfg.mode === 'solo') {
      this.network.disconnect();
      this.clearRemoteAvatars();
      this.hud.setNetworkStatus('offline', '', modeTag);
    } else {
      const code = cfg.roomCode || NetworkManager.generateRoomCode();
      await this.network.connectRoom(code, this.playerName);
    }

    // Pop up post-spawn 2-weapon Loadout Picker on every spawn!
    this.openPostSpawnLoadout();
  }

  private finishMatch(): void {
    if (this.matchEnded) return;
    this.matchEnded = true;
    this.player.loadoutPickerOpen = true;
    this.player.mouseFireDown = false;
    this.player.mouseAdsDown = false;
    this.player.exitPointerLock();

    const activeTeams = getActiveTeams(this.teamCount);
    let bestScore = -1;
    let winners: TeamId[] = [];
    for (const t of activeTeams) {
      const sc = this.teamScores[t];
      if (sc > bestScore) {
        bestScore = sc;
        winners = [t];
      } else if (sc === bestScore) {
        winners.push(t);
      }
    }
    const winnerTeam: TeamId | 'draw' = winners.length === 1 ? winners[0] : 'draw';
    const topPlayers = this.buildScoreboard().sort(
      (a, b) => (b.captures ?? 0) * 10 + b.kills - ((a.captures ?? 0) * 10 + a.kills) || a.deaths - b.deaths
    );

    this.sound.playPowerPickup();
    this.hud.showMatchEnd({
      matchType: this.matchType,
      teamCount: this.teamCount,
      localTeam: this.localTeam,
      winnerTeam,
      teamScores: { ...this.teamScores },
      localKills: this.localKills,
      localDeaths: this.localDeaths,
      localCaptures: this.localCaptures,
      topPlayers,
    });
  }

  private openPostSpawnLoadout(): void {
    this.player.loadoutPickerOpen = true;
    this.player.spawnProtection = 999; // Protected while choosing loadout
    this.player.mouseFireDown = false;
    this.player.mouseAdsDown = false;
    this.player.exitPointerLock();
    this.hud.showLoadoutPopup(this.weapons.equippedPrimaryId, this.weapons.equippedSidearmId);
  }

  private confirmSpawnLoadout(primaryId: import('./types').WeaponId, sidearmId: import('./types').WeaponId): void {
    this.weapons.setLoadout(primaryId, sidearmId);
    this.player.loadoutPickerOpen = false;
    this.player.spawnProtection = 2.5;
    this.sound.unlock();
    this.sound.playReload('end');
    const [pSpec, sSpec] = this.weapons.getEquippedSpecs();
    this.hud.showToast(`LOADOUT: ${pSpec.shortName} + ${sSpec.shortName} • JET-BOOST [E]`, 2.8);
    if (!this.player.touchControlsVisible && !this.phoneController.padConnected) {
      this.player.requestPointerLock();
    }
  }

  private resumeFromPause(): void {
    this.hud.showPause(false);
    this.sound.unlock();
    if (!this.player.touchControlsVisible) {
      this.player.requestPointerLock();
    }
  }

  private returnToLobby(): void {
    this.inMatch = false;
    this.matchEnded = false;
    this.player.playing = false;
    this.player.loadoutPickerOpen = false;
    this.hud.hideLoadoutPopup();
    this.hud.hideMatchEnd();
    this.player.exitPointerLock();
    this.powers.forceClearActive(this.getPowerContext());
    this.bots.clearBots();
    this.ctf.clear();
    this.network.disconnect();
    this.clearRemoteAvatars();
    this.hud.showLobby(true);
  }

  private clearRemoteAvatars(): void {
    for (const av of this.remoteAvatars.values()) {
      this.scene.remove(av.mesh.root);
    }
    this.remoteAvatars.clear();
  }

  private requestReload(): void {
    if (!this.inMatch || !this.player.alive) return;
    if (this.weapons.startReload()) {
      this.sound.playReload('start');
    }
  }

  private activateLocalPower(): void {
    if (!this.inMatch || !this.player.alive) return;
    this.powers.tryActivateEquipped(this.getPowerContext());
  }

  private performMelee(): void {
    if (!this.inMatch || !this.player.alive) return;
    if (!this.weapons.triggerMelee()) return;
    this.sound.playMelee();

    const eye = this.player.getEyePosition();
    const fwd = this.player.getForwardVector();

    // Check close-quarters melee hit against enemy bots & enemy remote players (no friendly fire!)
    for (const bot of this.bots.bots) {
      if (!bot.alive || bot.team === this.localTeam) continue;
      const center = new THREE.Vector3(bot.position.x, bot.position.y + 1.15, bot.position.z);
      const toBot = center.clone().sub(eye);
      const dist = toBot.length();
      if (dist <= 2.75 && toBot.normalize().dot(fwd) > 0.55) {
        const res = this.bots.damageBot(bot.id, 85, false, this.playerName, this.localTeam, 'MELEE', eye, true);
        this.sound.playHitMarker(res.killed ? 'kill' : res.shieldHit ? 'shield' : 'body');
        this.hud.triggerHitMarker(res.killed ? 'kill' : res.shieldHit ? 'shield' : 'body');
        if (res.killed) this.localKills++;
        return;
      }
    }

    for (const rp of this.network.remotePlayers.values()) {
      if (!rp.alive || rp.team === this.localTeam) continue;
      const center = new THREE.Vector3(rp.x, rp.y + 1.15, rp.z);
      const toPeer = center.clone().sub(eye);
      if (toPeer.length() <= 2.75 && toPeer.normalize().dot(fwd) > 0.55) {
        this.network.sendDamage({
          attackerId: this.network.localId,
          attackerName: this.playerName,
          targetId: rp.id,
          amount: 85,
          headshot: false,
          weaponName: 'MELEE',
        });
        this.sound.playHitMarker('body');
        this.hud.triggerHitMarker('body');
        return;
      }
    }
  }

  private handlePlayerShot(
    muzzleWorldPos: THREE.Vector3,
    spread: number
  ): void {
    const spec = this.weapons.getCurrentSpec();
    const eye = this.player.getEyePosition();
    const camFwd = this.player.getForwardVector();
    const camRight = new THREE.Vector3(Math.cos(this.player.yaw), 0, -Math.sin(this.player.yaw));
    const camUp = new THREE.Vector3().crossVectors(camRight, camFwd).normalize();

    // Play gunfire SFX + apply camera recoil + eject brass shell + muzzle smoke + USB pad haptic
    this.sound.playGunshot(spec.id, undefined, this.player.indoors);
    const recoilScale = THREE.MathUtils.lerp(1.0, 0.55, this.weapons.adsAmount);
    this.player.applyRecoil(spec.recoilPitch * recoilScale, spec.recoilYaw * recoilScale);
    this.effects.spawnShellCasing(muzzleWorldPos, camRight);
    this.effects.spawnMuzzleSmoke(muzzleWorldPos, camFwd);
    this.phoneController.sendHaptic('shot');

    let bestHitType: 'none' | 'body' | 'headshot' | 'shield' | 'kill' = 'none';
    const rankHit = (t: typeof bestHitType) => {
      const order = { none: 0, body: 1, shield: 2, headshot: 3, kill: 4 };
      if (order[t] > order[bestHitType]) bestHitType = t;
    };

    let primaryHitPoint: THREE.Vector3 | undefined;

    for (let p = 0; p < spec.pellets; p++) {
      const rx = (Math.random() - 0.5) * 2 * spread;
      const ry = (Math.random() - 0.5) * 2 * spread;
      const dir = camFwd
        .clone()
        .addScaledVector(camRight, rx)
        .addScaledVector(camUp, ry)
        .normalize();

      // 1. World raycast (if hitting a breakable glass window, shatter it and continue ray!)
      let worldHit = this.collision.raycast(eye, dir, spec.range, false);
      if (worldHit && worldHit.breakableWindowId !== undefined) {
        const brokenWin = this.collision.breakWindow(worldHit.breakableWindowId);
        if (brokenWin) {
          this.effects.spawnGlassShatter(brokenWin.center, brokenWin.size);
          this.sound.playImpact('glass', brokenWin.center);
        }
        // Re-cast cleanly through shattered window!
        worldHit = this.collision.raycast(eye, dir, spec.range, true);
      }

      const maxDist = worldHit ? worldHit.distance : spec.range;
      let hitEnd = worldHit
        ? worldHit.point.clone()
        : eye.clone().addScaledVector(dir, spec.range);

      // 2. Test ray against all Bots, Remote Players & Enemy Holo-Clones
      let closestTargetDist = maxDist;
      let hitTarget:
        | { kind: 'bot'; id: string; headshot: boolean; point: THREE.Vector3 }
        | { kind: 'remote'; id: string; headshot: boolean; point: THREE.Vector3 }
        | { kind: 'holo'; id: string; point: THREE.Vector3 }
        | null = null;

      // Check ENEMY AI bots only (no friendly fire!)
      for (let i = 0; i < this.bots.bots.length; i++) {
        const bot = this.bots.bots[i];
        if (!bot.alive || bot.team === this.localTeam) continue;
        const h = intersectCharacterRay(eye, dir, bot.position, bot.crouching, closestTargetDist);
        if (h) {
          closestTargetDist = h.distance;
          hitTarget = { kind: 'bot', id: bot.id, headshot: h.headshot, point: h.point };
        }
      }

      // Check Remote multiplayer players (no friendly fire!)
      for (const rp of this.network.remotePlayers.values()) {
        if (!rp.alive || rp.team === this.localTeam) continue;
        const av = this.remoteAvatars.get(rp.id);
        const pos = av ? av.displayPos : new THREE.Vector3(rp.x, rp.y, rp.z);
        const h = intersectCharacterRay(eye, dir, pos, rp.crouching, closestTargetDist);
        if (h) {
          closestTargetDist = h.distance;
          hitTarget = { kind: 'remote', id: rp.id, headshot: h.headshot, point: h.point };
        }
      }

      // Check Holo-Clones
      for (let i = 0; i < this.powers.holoClones.length; i++) {
        const hc = this.powers.holoClones[i];
        if (hc.ownerId === this.network.localId) continue;
        const h = intersectCharacterRay(eye, dir, hc.position, false, closestTargetDist);
        if (h) {
          closestTargetDist = h.distance;
          hitTarget = { kind: 'holo', id: hc.id, point: h.point };
        }
      }

      if (hitTarget) {
        hitEnd = hitTarget.point;
        if (hitTarget.kind === 'bot') {
          const dmg = spec.damage * (hitTarget.headshot ? spec.headshotMultiplier : 1);
          const res = this.bots.damageBot(
            hitTarget.id,
            dmg,
            hitTarget.headshot,
            this.playerName,
            this.localTeam,
            spec.shortName,
            eye,
            true
          );
          if (res.killed) {
            this.localKills++;
            rankHit('kill');
          } else if (res.shieldHit) {
            rankHit('shield');
          } else if (hitTarget.headshot) {
            rankHit('headshot');
          } else {
            rankHit('body');
          }
          this.effects.spawnImpact(hitTarget.point, dir.clone().negate(), res.shieldHit ? 'glass' : 'metal');
        } else if (hitTarget.kind === 'remote') {
          const dmg = spec.damage * (hitTarget.headshot ? spec.headshotMultiplier : 1);
          const rp = this.network.remotePlayers.get(hitTarget.id);
          const shieldHit = Boolean(rp && rp.shield > 0);
          const likelyKill = Boolean(rp && rp.shield <= 0 && rp.health - dmg <= 0);
          this.network.sendDamage({
            attackerId: this.network.localId,
            attackerName: this.playerName,
            targetId: hitTarget.id,
            amount: dmg,
            headshot: hitTarget.headshot,
            weaponName: spec.shortName,
          });
          if (likelyKill) {
            this.localKills++;
            if (this.matchType === 'tdm') this.teamScores[this.localTeam]++;
            rankHit('kill');
          } else if (shieldHit) {
            rankHit('shield');
          } else {
            rankHit(hitTarget.headshot ? 'headshot' : 'body');
          }
          this.effects.spawnImpact(hitTarget.point, dir.clone().negate(), shieldHit ? 'glass' : 'metal');
        } else {
          this.powers.damageHoloClone(hitTarget.id, spec.damage);
          rankHit('shield');
        }
      } else if (worldHit) {
        this.effects.spawnImpact(worldHit.point, worldHit.normal, worldHit.surface);
        if (p === 0) this.sound.playImpact(worldHit.surface, worldHit.point);
      }

      if (p === 0) primaryHitPoint = hitEnd;
      this.effects.spawnTracer(muzzleWorldPos, hitEnd, spec.tracerColor);
    }

    if (bestHitType !== 'none') {
      this.sound.playHitMarker(bestHitType);
      this.hud.triggerHitMarker(bestHitType);
      this.phoneController.sendHaptic(bestHitType === 'kill' ? 'kill' : 'hit');
    }

    // Broadcast primary shot to multiplayer peers
    this.network.sendFire({
      shooterId: this.network.localId,
      origin: [muzzleWorldPos.x, muzzleWorldPos.y, muzzleWorldPos.z],
      direction: [camFwd.x, camFwd.y, camFwd.z],
      weaponId: spec.id,
      hitPoint: primaryHitPoint ? [primaryHitPoint.x, primaryHitPoint.y, primaryHitPoint.z] : undefined,
    });
  }

  private pushKillFeed(killer: string, victim: string, weapon: string, headshot: boolean): void {
    this.killFeed.unshift({
      id: this.nextKillId++,
      killer,
      victim,
      weapon,
      headshot,
      timestamp: performance.now(),
    });
    if (this.killFeed.length > 6) this.killFeed.length = 6;
    this.hud.updateKillFeed(this.killFeed);
  }

  private buildScoreboard(): ScoreboardEntry[] {
    const list: ScoreboardEntry[] = [
      {
        id: this.network.localId,
        name: this.playerName,
        team: this.localTeam,
        kills: this.localKills,
        deaths: this.localDeaths,
        captures: this.localCaptures,
        isBot: false,
        isLocal: true,
        ping: this.network.connected ? this.network.pingMs : 0,
        activePower: this.powers.activePowerId,
      },
    ];
    for (const rp of this.network.remotePlayers.values()) {
      list.push({
        id: rp.id,
        name: rp.name,
        team: rp.team || 'bravo',
        kills: rp.kills,
        deaths: rp.deaths,
        captures: 0,
        isBot: false,
        isLocal: false,
        activePower: rp.activePower,
      });
    }
    for (const bot of this.bots.bots) {
      list.push({
        id: bot.id,
        name: bot.name,
        team: bot.team,
        kills: bot.kills,
        deaths: bot.deaths,
        captures: bot.captures,
        isBot: true,
        isLocal: false,
        activePower: bot.activePower,
      });
    }
    return list;
  }

  private updateRemoteAvatars(dt: number, reconActive: boolean): void {
    // Create / interpolate remote player meshes
    for (const [id, rp] of this.network.remotePlayers.entries()) {
      let av = this.remoteAvatars.get(id);
      if (!av) {
        const teamColor = TEAM_CONFIGS[rp.team || 'bravo'].color;
        const mesh = new CharacterMesh({ accentColor: teamColor });
        mesh.root.position.set(rp.x, rp.y, rp.z);
        this.scene.add(mesh.root);
        av = {
          mesh,
          displayPos: new THREE.Vector3(rp.x, rp.y, rp.z),
          displayYaw: rp.yaw,
          lastFiredTime: -10,
        };
        this.remoteAvatars.set(id, av);
      }

      const prevX = av.displayPos.x;
      const prevZ = av.displayPos.z;
      av.displayPos.lerp(new THREE.Vector3(rp.x, rp.y, rp.z), Math.min(1, dt * 15));
      av.displayYaw = lerpAngle(av.displayYaw, rp.yaw, Math.min(1, dt * 15));

      const speed = Math.hypot(av.displayPos.x - prevX, av.displayPos.z - prevZ) / Math.max(0.001, dt);
      av.mesh.root.visible = rp.alive;
      av.mesh.root.position.copy(av.displayPos);
      av.mesh.root.rotation.y = av.displayYaw;
      av.mesh.setShieldActive(rp.shield > 0);
      av.mesh.setStealthOpacity(rp.stealthAlpha);
      av.mesh.setThermalHighlight(reconActive);
      av.mesh.updateAnimation(dt, speed, rp.crouching, rp.pitch);
    }

    // Remove departed players
    for (const [id, av] of this.remoteAvatars.entries()) {
      if (!this.network.remotePlayers.has(id)) {
        this.scene.remove(av.mesh.root);
        this.remoteAvatars.delete(id);
      }
    }
  }

  private loop = (now: number): void => {
    requestAnimationFrame(this.loop);
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));

    // FPS counter
    this.fpsFrames++;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.currentFrameMs = (this.fpsAccum / this.fpsFrames) * 1000;
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    if (!this.inMatch) {
      // Live orbiting tactical skyline view behind Main Lobby
      this.lobbyOrbitAngle += dt * 0.12;
      const radius = 84;
      this.camera.position.set(
        Math.cos(this.lobbyOrbitAngle) * radius,
        36 + Math.sin(this.lobbyOrbitAngle * 1.4) * 5,
        Math.sin(this.lobbyOrbitAngle) * radius
      );
      this.camera.lookAt(0, 10, -12);
      this.weapons.viewmodelRoot.visible = false;

      // Inform paired phone controller that laptop is in lobby so user can deploy from phone!
      if (this.phoneController.padConnected) {
        this.phoneController.sendTelemetry(dt, {
          inMatch: false,
          weaponName: this.weapons.getCurrentSpec().shortName,
          mag: this.weapons.getAmmoState().mag,
          reserve: this.weapons.getAmmoState().reserve,
          hp: 100,
          armor: 50,
          shield: 0,
          powerName: 'LOBBY READY',
          powerReady: false,
          kills: 0,
          deaths: 0,
        });
      }
    } else {
      // Hide 3D gun mesh cleanly when looking through the full-screen 6x Sniper / 3.5x Marksman Scope!
      this.weapons.viewmodelRoot.visible = this.player.alive && !this.weapons.isMagnifiedScopeActive();
      this.updateMatch(dt);
    }

    // Update golden-hour shadow camera aligned with atmospheric sunDirection
    const focus = this.inMatch ? this.player.position : new THREE.Vector3(0, 0, 0);
    const snap = 4;
    const sx = Math.round(focus.x / snap) * snap;
    const sz = Math.round(focus.z / snap) * snap;
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position
      .copy(this.sunDirection)
      .multiplyScalar(170)
      .add(this.sunLight.target.position);
    this.sunLight.target.updateMatrixWorld();

    // Dynamic hit chromatic aberration decay on CoD Tactical Color Grade pass
    if (this.colorGradePass) {
      if (this.hitChromaticTimer > 0) {
        this.hitChromaticTimer = Math.max(0, this.hitChromaticTimer - dt);
        this.colorGradePass.uniforms['uChromatic'].value = 0.0007 + (this.hitChromaticTimer / 0.25) * 0.0055;
      } else {
        this.colorGradePass.uniforms['uChromatic'].value = 0.0007;
      }
    }

    // Run explicit Frustum + Distance Chunk Culling BEFORE rendering!
    this.culler.update(this.camera);

    // Reset renderer stats manually so EffectComposer post-processing preserves true draw call & triangle counts
    this.renderer.info.reset();

    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Publish lightweight telemetry for HUD & verification
    const perf: PerformanceStats = {
      fps: this.currentFps,
      frameMs: this.currentFrameMs,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      visibleChunks: this.culler.stats.visibleChunks,
      totalChunks: this.culler.stats.totalChunks,
      culledChunks: this.culler.stats.culledChunks,
    };
    (window as unknown as { __METRO_OPS_STATS__?: PerformanceStats }).__METRO_OPS_STATS__ = perf;

    if (this.inMatch) {
      this.pushHudFrame(dt, perf);
    }
  };

  private updateMatch(dt: number): void {
    if (this.matchEnded) return;

    // 8:00 Match Countdown Timer -> unlimited respawns until 0:00!
    this.matchTimeRemaining = Math.max(0, this.matchTimeRemaining - dt);
    if (this.matchTimeRemaining <= 0) {
      this.finishMatch();
      return;
    }

    const spec = this.weapons.getCurrentSpec();

    // Auto-respawn at Team Base when timer hits zero -> open post-spawn 2-weapon Loadout Picker Popup!
    if (!this.player.alive && this.player.respawnTimer <= 0) {
      const sp = this.bots.getTeamSpawnPoint(this.localTeam);
      this.player.spawnAt(sp, true);
      this.weapons.resetAllAmmo();
      this.openPostSpawnLoadout();
    }

    // 1. Update player physics & FPS camera
    const { horizontalSpeed } = this.player.update(
      dt,
      this.collision,
      this.camera,
      spec.moveSpeedMultiplier,
      this.weapons.adsAmount,
      spec.adsFov
    );

    // Jet-boost exhaust particles
    if (this.player.isThrustingFlight) {
      this.jetParticleAccum += dt;
      if (this.jetParticleAccum > 0.04) {
        this.jetParticleAccum = 0;
        this.effects.spawnJetExhaust(this.player.position);
      }
    }

    // 2. Update spatial audio listener
    this.sound.updateListener(
      this.player.getEyePosition(),
      this.player.getForwardVector(),
      this.player.indoors
    );

    // 3. Update Weapons & Fire (including MW Tactical Sprint tilt!)
    const { fired, needReloadClick } = this.weapons.update(
      dt,
      this.player.isFireHeld(),
      this.player.isAdsHeld(),
      horizontalSpeed,
      this.player.crouching,
      this.player.grounded,
      this.player.sprinting,
      () => this.sound.playReload('end')
    );

    if (fired) {
      this.handlePlayerShot(fired.muzzleWorldPos, fired.spread);
    } else if (needReloadClick) {
      this.requestReload();
    }

    // 4. Update Collectible Powers, Active Abilities & Holo-Clones
    this.powers.update(dt, this.getPowerContext(), this.collision);

    // 5. Update 100-Combatant Team AI Bots (instanced rendering, bot-vs-bot & CTF objectives)
    const reconActive = this.powers.reconRemaining > 0;
    this.bots.update(
      dt,
      this.collision,
      this.camera.position,
      this.player.position,
      this.player.getEyePosition(),
      this.localTeam,
      this.player.alive,
      this.player.stealthActive,
      horizontalSpeed,
      this.player.loadoutPickerOpen,
      this.powers,
      this.ctf,
      reconActive
    );

    // 5b. Update Capture the Flag flags (local player + all 99 bots)
    if (this.ctf.active) {
      const flagActors: FlagCarrierActor[] = [
        {
          id: this.network.localId,
          name: this.playerName,
          team: this.localTeam,
          position: this.player.position,
          alive: this.player.alive && !this.player.loadoutPickerOpen,
          isLocalPlayer: true,
        },
      ];
      for (const rp of this.network.remotePlayers.values()) {
        if (!rp.alive) continue;
        const av = this.remoteAvatars.get(rp.id);
        flagActors.push({
          id: rp.id,
          name: rp.name,
          team: rp.team || 'bravo',
          position: av ? av.displayPos : new THREE.Vector3(rp.x, rp.y, rp.z),
          alive: true,
        });
      }
      for (let i = 0; i < this.bots.bots.length; i++) {
        const b = this.bots.bots[i];
        if (!b.alive) continue;
        flagActors.push({
          id: b.id,
          name: b.name,
          team: b.team,
          position: b.position,
          alive: true,
        });
      }
      this.ctf.update(dt, flagActors);
    }

    // 6. Update Multiplayer Sync & Remote Avatars
    this.network.sendStateTick(dt, {
      name: this.playerName,
      team: this.localTeam,
      x: this.player.position.x,
      y: this.player.position.y,
      z: this.player.position.z,
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      crouching: this.player.crouching,
      weaponId: this.weapons.currentWeaponId,
      health: this.player.health,
      armor: this.player.armor,
      shield: this.player.shield,
      alive: this.player.alive,
      activePower: this.powers.activePowerId,
      stealthAlpha: this.player.stealthActive ? 0.22 : 1.0,
      indoors: this.player.indoors,
      kills: this.localKills,
      deaths: this.localDeaths,
    });
    this.updateRemoteAvatars(dt, reconActive);

    // 7. Update Pooled VFX (tracers, decals, smoke, sunlit dust, glass shards, shells)
    this.effects.update(dt, this.player.position);

    // 8. Stream live companion telemetry to USB-paired Phone Controller
    const ammoState = this.weapons.getAmmoState();
    const powerSnap = this.powers.getHudSnapshot();
    const [primarySpec, sidearmSpec] = this.weapons.getEquippedSpecs();
    this.phoneController.sendTelemetry(dt, {
      inMatch: true,
      loadoutOpen: this.player.loadoutPickerOpen,
      primaryId: primarySpec.id,
      primaryName: primarySpec.shortName,
      sidearmId: sidearmSpec.id,
      sidearmName: sidearmSpec.shortName,
      activeSlot: this.weapons.activeSlot,
      weaponName: spec.shortName,
      mag: ammoState.mag,
      reserve: ammoState.reserve,
      hp: this.player.health,
      armor: this.player.armor,
      shield: this.player.shield,
      powerName: powerSnap.activePower?.shortName || powerSnap.equippedPower?.shortName || 'NO MODULE',
      powerReady: Boolean(powerSnap.equippedPower),
      kills: this.localKills,
      deaths: this.localDeaths,
    });

    // Pointer lock prompt visibility (hidden when mobile touch, loadout popup, OR USB phone controller is active!)
    this.hud.setPointerPromptVisible(
      !this.player.pointerLocked &&
        this.player.alive &&
        !this.player.loadoutPickerOpen &&
        !this.phoneController.padConnected
    );
  }

  private pushHudFrame(dt: number, perf: PerformanceStats): void {
    const now = performance.now() * 0.001;
    const spec = this.weapons.getCurrentSpec();
    const ammo = this.weapons.getAmmoState();
    const horizSpeed = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    const spread = this.weapons.getCurrentSpread(horizSpeed, this.player.crouching, this.player.grounded);

    // Build radar friendlies, enemies & Recon thermal targets (cap recon tags to nearest 14 enemies for crisp HUD!)
    const friendlies: { x: number; z: number }[] = [];
    const enemies: { x: number; z: number; alert: boolean; color?: string }[] = [];
    const reconTargets: ReconTargetMarker[] = [];

    for (let i = 0; i < this.bots.bots.length; i++) {
      const bot = this.bots.bots[i];
      if (!bot.alive) continue;
      if (bot.team === this.localTeam) {
        friendlies.push({ x: bot.position.x, z: bot.position.z });
      } else {
        const dist = this.player.position.distanceTo(bot.position);
        enemies.push({
          x: bot.position.x,
          z: bot.position.z,
          alert: now - bot.lastFiredTime < 3.5 || dist < 24,
          color: TEAM_CONFIGS[bot.team].hexColor,
        });
        if (dist < 110 && reconTargets.length < 14) {
          reconTargets.push({ id: bot.id, name: bot.name, worldPos: bot.position });
        }
      }
    }
    for (const [id, rp] of this.network.remotePlayers.entries()) {
      if (!rp.alive) continue;
      const av = this.remoteAvatars.get(id);
      const pos = av ? av.displayPos : new THREE.Vector3(rp.x, rp.y, rp.z);
      if (rp.team === this.localTeam) {
        friendlies.push({ x: pos.x, z: pos.z });
      } else {
        enemies.push({
          x: pos.x,
          z: pos.z,
          alert: av ? now - av.lastFiredTime < 3.5 : false,
          color: TEAM_CONFIGS[rp.team || 'bravo'].hexColor,
        });
        reconTargets.push({ id, name: rp.name, worldPos: pos });
      }
    }

    const [primarySpec, sidearmSpec] = this.weapons.getEquippedSpecs();
    const scopedOverlay = this.weapons.isMagnifiedScopeActive();
    const scopeLabel =
      spec.scopeType === 'sniper' ? `6.0× ${spec.shortName}` : `3.5× ${spec.shortName}`;
    const carriedFlag = this.ctf.getCarriedFlagBy(this.network.localId);

    this.hud.updateFrame(dt, {
      hp: this.player.health,
      armor: this.player.armor,
      shield: this.player.shield,
      maxShield: this.player.maxShield,
      kills: this.localKills,
      deaths: this.localDeaths,
      zoneName: this.player.currentZoneName,
      indoors: this.player.indoors,
      alive: this.player.alive,
      respawnTimer: this.player.respawnTimer,
      lastKiller: this.lastKillerText,
      weaponId: spec.id,
      weaponName: spec.shortName,
      primarySpec,
      sidearmSpec,
      activeSlot: this.weapons.activeSlot,
      scopedOverlay,
      scopeLabel,
      mag: ammo.mag,
      reserve: ammo.reserve,
      isReloading: this.weapons.isReloading,
      reloadProgress: this.weapons.reloadProgress,
      spread,
      adsAmount: this.weapons.adsAmount,
      powerHud: this.powers.getHudSnapshot(),
      perf,
      matchType: this.matchType,
      teamCount: this.teamCount,
      teamScores: this.teamScores,
      matchTimeRemaining: this.matchTimeRemaining,
      flags: this.ctf.getHudSnapshots(),
      carryingEnemyFlagTeam: carriedFlag ? carriedFlag.team : null,
      playerPos: this.player.position,
      playerYaw: this.player.yaw,
      friendlies,
      enemies,
      pickups: this.powers.pickups,
      reconTargets,
      camera: this.camera,
    });
  }
}

/**
 * Ray-vs-Operator hitbox test (head box for headshot bonus + torso/legs box)
 */
function intersectCharacterRay(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  feetPos: THREE.Vector3,
  crouching: boolean,
  maxDist: number
): { distance: number; headshot: boolean; point: THREE.Vector3 } | null {
  const height = crouching ? 1.24 : 1.78;
  const headMinY = feetPos.y + (crouching ? 0.92 : 1.42);
  const headMaxY = feetPos.y + height;

  // Test head AABB first
  const headT = rayAABB(
    origin,
    dir,
    feetPos.x - 0.24,
    headMinY,
    feetPos.z - 0.24,
    feetPos.x + 0.24,
    headMaxY,
    feetPos.z + 0.24
  );
  if (headT !== null && headT < maxDist) {
    return {
      distance: headT,
      headshot: true,
      point: origin.clone().addScaledVector(dir, headT),
    };
  }

  // Test torso/legs AABB
  const bodyT = rayAABB(
    origin,
    dir,
    feetPos.x - 0.4,
    feetPos.y,
    feetPos.z - 0.4,
    feetPos.x + 0.4,
    headMinY + 0.04,
    feetPos.z + 0.4
  );
  if (bodyT !== null && bodyT < maxDist) {
    return {
      distance: bodyT,
      headshot: false,
      point: origin.clone().addScaledVector(dir, bodyT),
    };
  }
  return null;
}

function rayAABB(
  o: THREE.Vector3,
  d: THREE.Vector3,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number
): number | null {
  const invX = Math.abs(d.x) > 1e-8 ? 1 / d.x : 1e30;
  const invY = Math.abs(d.y) > 1e-8 ? 1 / d.y : 1e30;
  const invZ = Math.abs(d.z) > 1e-8 ? 1 / d.z : 1e30;

  const t1 = (minX - o.x) * invX;
  const t2 = (maxX - o.x) * invX;
  const t3 = (minY - o.y) * invY;
  const t4 = (maxY - o.y) * invY;
  const t5 = (minZ - o.z) * invZ;
  const t6 = (maxZ - o.z) * invZ;

  const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4), Math.min(t5, t6));
  const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4), Math.max(t5, t6));
  if (tmax < 0 || tmin > tmax) return null;
  return tmin > 0.01 ? tmin : tmax > 0.01 ? tmax : null;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
