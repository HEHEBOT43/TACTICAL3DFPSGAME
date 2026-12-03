import * as THREE from 'three';
import { getActiveTeams, MatchType, NavNode, PowerId, TEAM_CONFIGS, TeamCount, TeamId, WeaponId } from '../types';
import { CollisionWorld } from '../world/CollisionWorld';
import { InstancedOperatorRenderer, RenderableOperator } from '../entities/InstancedOperatorRenderer';
import { ActiveHoloClone, PowerManager } from '../powers/PowerManager';
import { PowerRegistry } from '../powers/Powers';
import { CaptureTheFlagManager } from '../modes/CaptureTheFlagManager';
import { WEAPON_MAP } from '../weapons/WeaponDefinitions';

export interface BotAgent extends RenderableOperator {
  id: string;
  name: string;
  team: TeamId;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  armor: number;
  shield: number;
  alive: boolean;
  respawnTimer: number;
  crouching: boolean;
  weaponId: WeaponId;
  activePower: PowerId | null;
  powerTimer: number;
  kills: number;
  deaths: number;
  captures: number;

  // RenderableOperator fields
  animPhase: number;
  speed: number;
  muzzleFlashTimer: number;
  hasShield: boolean;
  stealthed: boolean;

  // Navigation & staggered AI state
  path: number[];
  pathIndex: number;
  repathTimer: number;
  strafeDir: number;
  strafeTimer: number;
  fireCooldown: number;
  burstRemaining: number;
  burstPause: number;
  spotTimer: number;
  lastAlertPos: THREE.Vector3 | null;
  lastFiredTime: number;

  // Cached target from staggered scan
  cachedTargetKind: 'none' | 'player' | 'bot' | 'holo';
  cachedTargetId: string;
  cachedTargetPos: THREE.Vector3 | null;
}

const CALLSIGN_PREFIXES = [
  'VIPER', 'GHOST', 'REAPER', 'ATLAS', 'KESTREL', 'SPECTRE', 'NOMAD', 'ROOK',
  'HAWK', 'COBRA', 'APEX', 'WRAITH', 'TITAN', 'ECHO', 'SABER', 'NOVA',
  'FROST', 'BLAZE', 'ONYX', 'FALCON', 'JACKAL', 'RAVEN', 'ORION', 'LYNX',
];

const BOT_WEAPONS: WeaponId[] = ['m4a1', 'mp7', 'ak74', 'm870', 'mk14', 'p320'];

export class BotManager {
  public readonly bots: BotAgent[] = [];
  private botById = new Map<string, BotAgent>();
  private renderer: InstancedOperatorRenderer;
  private navNodes: NavNode[];
  private spawnPoints: THREE.Vector3[];

  private activeTeams: TeamId[] = ['alpha', 'bravo'];
  private teamCount: TeamCount = 2;
  private matchType: MatchType = 'tdm';
  private frameTick = 0;

  public onBotFire?: (
    bot: BotAgent,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    hitPlayer: boolean,
    hitHoloId: string | null,
    endPoint: THREE.Vector3,
    playFx: boolean
  ) => void;
  public onBotEliminated?: (
    killerName: string,
    killerTeam: TeamId,
    bot: BotAgent,
    weaponName: string,
    headshot: boolean,
    showInFeed: boolean
  ) => void;

  constructor(scene: THREE.Scene, navNodes: NavNode[], spawnPoints: THREE.Vector3[]) {
    this.renderer = new InstancedOperatorRenderer(scene);
    this.navNodes = navNodes;
    this.spawnPoints = spawnPoints;
  }

  public getTeamSpawnPoint(team: TeamId): THREE.Vector3 {
    const base = CaptureTheFlagManager.getTeamBasePos(team, this.teamCount);
    // Pick a valid city nav node near the team's base so 50 operators fan out naturally!
    const candidates: NavNode[] = [];
    for (let i = 0; i < this.navNodes.length; i++) {
      const n = this.navNodes[i];
      if (n.y > 1.2) continue; // Prefer ground-level spawns
      const d = Math.hypot(n.x - base.x, n.z - base.z);
      if (d < 120) candidates.push(n);
    }
    if (candidates.length > 0) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      return new THREE.Vector3(
        pick.x + (Math.random() - 0.5) * 8,
        Math.max(0.3, pick.y),
        pick.z + (Math.random() - 0.5) * 8
      );
    }
    return new THREE.Vector3(
      base.x + (Math.random() - 0.5) * 26,
      0.35,
      base.z + (Math.random() - 0.5) * 26
    );
  }

  public spawnTeamBots(
    totalCombatants: number,
    teamCount: TeamCount,
    matchType: MatchType,
    humanCount: number,
    localPlayerTeam: TeamId
  ): void {
    this.clearBots();
    this.teamCount = teamCount;
    this.matchType = matchType;
    this.activeTeams = getActiveTeams(teamCount);

    const botCount = Math.max(0, Math.min(120, totalCombatants - Math.max(1, humanCount)));

    // Balance teams evenly accounting for local player on localPlayerTeam
    const teamCounts: Record<TeamId, number> = { alpha: 0, bravo: 0, charlie: 0 };
    teamCounts[localPlayerTeam] = Math.max(1, humanCount);

    for (let i = 0; i < botCount; i++) {
      // Pick the active team with the fewest operators
      let pickTeam = this.activeTeams[0];
      for (const t of this.activeTeams) {
        if (teamCounts[t] < teamCounts[pickTeam]) pickTeam = t;
      }
      teamCounts[pickTeam]++;

      const sp = this.getTeamSpawnPoint(pickTeam);
      const prefix = CALLSIGN_PREFIXES[i % CALLSIGN_PREFIXES.length];
      const num = String(i + 1).padStart(2, '0');
      const teamTag = TEAM_CONFIGS[pickTeam].shortName[0];

      const bot: BotAgent = {
        id: `bot_${i + 1}`,
        name: `[${teamTag}] ${prefix}-${num}`,
        team: pickTeam,
        position: sp,
        velocity: new THREE.Vector3(),
        yaw: Math.atan2(sp.x, sp.z),
        pitch: 0,
        health: 100,
        maxHealth: 100,
        armor: 35,
        shield: 0,
        alive: true,
        respawnTimer: 0,
        crouching: false,
        weaponId: BOT_WEAPONS[i % BOT_WEAPONS.length],
        activePower: null,
        powerTimer: 0,
        kills: 0,
        deaths: 0,
        captures: 0,
        animPhase: Math.random() * Math.PI * 2,
        speed: 0,
        muzzleFlashTimer: 0,
        hasShield: false,
        stealthed: false,
        path: [],
        pathIndex: 0,
        repathTimer: 0.2 + Math.random() * 2.5,
        strafeDir: Math.random() > 0.5 ? 1 : -1,
        strafeTimer: 1.5,
        fireCooldown: 0.5 + Math.random() * 0.5,
        burstRemaining: 3,
        burstPause: 0,
        spotTimer: 0,
        lastAlertPos: null,
        lastFiredTime: -10,
        cachedTargetKind: 'none',
        cachedTargetId: '',
        cachedTargetPos: null,
      };
      this.bots.push(bot);
      this.botById.set(bot.id, bot);
    }
  }

  public clearBots(): void {
    this.bots.length = 0;
    this.botById.clear();
    this.renderer.clear();
  }

  public damageBot(
    botId: string,
    amount: number,
    headshot: boolean,
    attackerName: string,
    attackerTeam: TeamId,
    weaponName: string,
    attackerPos: THREE.Vector3,
    isLocalAttacker = false
  ): { killed: boolean; shieldHit: boolean } {
    const bot = this.botById.get(botId);
    if (!bot || !bot.alive) return { killed: false, shieldHit: false };
    // No friendly fire!
    if (bot.team === attackerTeam) return { killed: false, shieldHit: false };

    let rem = amount;
    let shieldHit = false;
    if (bot.shield > 0) {
      shieldHit = true;
      const abs = Math.min(bot.shield, rem);
      bot.shield -= abs;
      rem -= abs;
      if (bot.shield <= 0) bot.hasShield = false;
    }
    if (rem > 0 && bot.armor > 0) {
      const a = Math.min(bot.armor, rem * 0.4);
      bot.armor -= a;
      rem -= a;
    }
    bot.health = Math.max(0, bot.health - rem);
    bot.lastAlertPos = attackerPos.clone();

    if (bot.health <= 0) {
      bot.alive = false;
      bot.deaths++;
      bot.respawnTimer = 4.0 + Math.random() * 2.0; // Unlimited respawn until 0:00!
      bot.activePower = null;
      bot.shield = 0;
      bot.hasShield = false;
      bot.stealthed = false;
      bot.cachedTargetKind = 'none';
      bot.cachedTargetPos = null;
      this.onBotEliminated?.(attackerName, attackerTeam, bot, weaponName, headshot, isLocalAttacker);
      return { killed: true, shieldHit };
    }
    return { killed: false, shieldHit };
  }

  private findNearestNode(pos: THREE.Vector3): number {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.navNodes.length; i++) {
      const n = this.navNodes[i];
      const dx = n.x - pos.x;
      const dy = (n.y - pos.y) * 2.5;
      const dz = n.z - pos.z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  private computePath(startId: number, goalId: number): number[] {
    if (startId === goalId || this.navNodes.length === 0) return [goalId];
    const open = new Set<number>([startId]);
    const cameFrom = new Map<number, number>();
    const gScore = new Map<number, number>([[startId, 0]]);
    const fScore = new Map<number, number>();

    const heuristic = (a: number, b: number) => {
      const na = this.navNodes[a];
      const nb = this.navNodes[b];
      return Math.hypot(na.x - nb.x, (na.y - nb.y) * 1.5, na.z - nb.z);
    };
    fScore.set(startId, heuristic(startId, goalId));

    let iterations = 0;
    while (open.size > 0 && iterations++ < 64) {
      let current = -1;
      let bestF = Infinity;
      for (const id of open) {
        const f = fScore.get(id) ?? Infinity;
        if (f < bestF) {
          bestF = f;
          current = id;
        }
      }
      if (current === goalId) {
        const totalPath = [current];
        while (cameFrom.has(current)) {
          current = cameFrom.get(current)!;
          totalPath.unshift(current);
        }
        return totalPath;
      }

      open.delete(current);
      const curNode = this.navNodes[current];
      const curG = gScore.get(current) ?? Infinity;
      for (const nb of curNode.neighbors) {
        const tentativeG = curG + heuristic(current, nb);
        if (tentativeG < (gScore.get(nb) ?? Infinity)) {
          cameFrom.set(nb, current);
          gScore.set(nb, tentativeG);
          fScore.set(nb, tentativeG + heuristic(nb, goalId));
          open.add(nb);
        }
      }
    }
    return [goalId];
  }

  private pickObjectiveGoalPos(bot: BotAgent, ctf: CaptureTheFlagManager, playerPos: THREE.Vector3): THREE.Vector3 {
    // 1. If carrying an enemy flag in CTF -> sprint straight back to own team base!
    if (this.matchType === 'ctf' && ctf.active) {
      const carried = ctf.getCarriedFlagBy(bot.id);
      if (carried) {
        return CaptureTheFlagManager.getTeamBasePos(bot.team, this.teamCount);
      }
      // 55% assault an enemy flag, 45% defend own base or fight in Central Plaza
      const enemyTeams = this.activeTeams.filter((t) => t !== bot.team);
      if (Math.random() < 0.58 && enemyTeams.length > 0) {
        const targetTeam = enemyTeams[Math.floor(Math.random() * enemyTeams.length)];
        const flag = ctf.flags.get(targetTeam);
        if (flag) return flag.pos.clone();
      } else if (Math.random() < 0.45) {
        return CaptureTheFlagManager.getTeamBasePos(bot.team, this.teamCount);
      }
    }

    // 2. TDM / Skirmish: converge on Central Plaza, Overpass, Enterable Buildings & nearby skirmishes
    if (Math.random() < 0.35) {
      return new THREE.Vector3((Math.random() - 0.5) * 90, 0.3, (Math.random() - 0.5) * 90);
    }
    if (Math.random() < 0.25) {
      return playerPos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 45, 0, (Math.random() - 0.5) * 45));
    }
    const rndNode = this.navNodes[Math.floor(Math.random() * this.navNodes.length)];
    return new THREE.Vector3(rndNode.x, rndNode.y, rndNode.z);
  }

  public update(
    dt: number,
    collision: CollisionWorld,
    cameraPos: THREE.Vector3,
    playerPos: THREE.Vector3,
    playerEye: THREE.Vector3,
    playerTeam: TeamId,
    playerAlive: boolean,
    playerStealthed: boolean,
    playerSpeed: number,
    playerInLoadoutMenu: boolean,
    powers: PowerManager,
    ctf: CaptureTheFlagManager,
    reconActive: boolean
  ): void {
    const now = performance.now() * 0.001;
    this.frameTick++;
    const scanSlice = this.frameTick % 10;
    let fxBudgetThisFrame = 4; // Cap simultaneous bot tracers/gunshots per frame for buttery audio & 60 FPS!

    const tmpEye = new THREE.Vector3();
    const tmpTarget = new THREE.Vector3();
    const tmpDir = new THREE.Vector3();

    for (let i = 0; i < this.bots.length; i++) {
      const bot = this.bots[i];

      if (!bot.alive) {
        bot.respawnTimer -= dt;
        if (bot.respawnTimer <= 0) {
          const sp = this.getTeamSpawnPoint(bot.team);
          bot.position.copy(sp);
          bot.velocity.set(0, 0, 0);
          bot.health = bot.maxHealth;
          bot.armor = 35;
          bot.shield = 0;
          bot.hasShield = false;
          bot.stealthed = false;
          bot.alive = true;
          bot.path = [];
          bot.lastAlertPos = null;
          bot.spotTimer = 0;
          bot.cachedTargetKind = 'none';
          bot.cachedTargetPos = null;
        }
        continue;
      }

      if (bot.muzzleFlashTimer > 0) bot.muzzleFlashTimer = Math.max(0, bot.muzzleFlashTimer - dt);

      // Active power expiry on bot
      if (bot.activePower) {
        bot.powerTimer -= dt;
        if (bot.powerTimer <= 0) {
          bot.activePower = null;
          bot.shield = 0;
          bot.hasShield = false;
          bot.stealthed = false;
        }
      }

      const distToCamSq =
        (bot.position.x - cameraPos.x) ** 2 + (bot.position.z - cameraPos.z) ** 2;
      const isNearPlayer = distToCamSq < 95 * 95;
      tmpEye.set(bot.position.x, bot.position.y + 1.56, bot.position.z);

      // 1. Staggered Target Acquisition (~10 bots scan per frame -> zero CPU spike even with 99 bots!)
      if (i % 10 === scanSlice) {
        let bestDist = Infinity;
        let bestKind: BotAgent['cachedTargetKind'] = 'none';
        let bestId = '';
        let bestPos: THREE.Vector3 | null = null;

        // Check Holo-Clones first (bait!)
        for (let h = 0; h < powers.holoClones.length; h++) {
          const hc = powers.holoClones[h];
          const d = Math.hypot(hc.position.x - bot.position.x, hc.position.z - bot.position.z);
          if (d < 62 && d < bestDist) {
            tmpTarget.set(hc.position.x, hc.position.y + 1.25, hc.position.z);
            if (collision.hasLineOfSight(tmpEye, tmpTarget)) {
              bestDist = d;
              bestKind = 'holo';
              bestId = hc.id;
              bestPos = tmpTarget.clone();
            }
          }
        }

        // Check local player (ONLY if enemy team, alive, and not inside Spawn Loadout Menu!)
        if (
          bestKind === 'none' &&
          bot.team !== playerTeam &&
          playerAlive &&
          !playerInLoadoutMenu
        ) {
          const detectRange = playerStealthed ? 14 : 74;
          const d = tmpEye.distanceTo(playerEye);
          if (d < detectRange && d < bestDist && collision.hasLineOfSight(tmpEye, playerEye)) {
            bestDist = d;
            bestKind = 'player';
            bestId = 'local';
            bestPos = playerEye.clone();
          }
        }

        // Check ENEMY TEAM BOTS for live 100-soldier Battlefield urban warfare!
        if (bestKind === 'none') {
          const scanRange = isNearPlayer ? 62 : 48;
          // Sample up to 24 other bots cleanly to keep O(1) scan cost per bot
          const stride = Math.max(1, Math.floor(this.bots.length / 24));
          const offset = (this.frameTick + i) % stride;
          for (let j = offset; j < this.bots.length; j += stride) {
            const other = this.bots[j];
            if (!other.alive || other.team === bot.team) continue;
            if (other.stealthed) continue;
            const dx = other.position.x - bot.position.x;
            const dz = other.position.z - bot.position.z;
            const d2 = dx * dx + dz * dz;
            if (d2 > scanRange * scanRange) continue;
            const d = Math.sqrt(d2);
            if (d >= bestDist) continue;
            tmpTarget.set(other.position.x, other.position.y + 1.45, other.position.z);
            if (!isNearPlayer || collision.hasLineOfSight(tmpEye, tmpTarget)) {
              bestDist = d;
              bestKind = 'bot';
              bestId = other.id;
              bestPos = tmpTarget.clone();
            }
          }
        }

        bot.cachedTargetKind = bestKind;
        bot.cachedTargetId = bestId;
        bot.cachedTargetPos = bestPos;

        // Check nearby power pickup collection
        for (let pIdx = 0; pIdx < powers.pickups.length; pIdx++) {
          const p = powers.pickups[pIdx];
          if (!p.available) continue;
          const d2 = (bot.position.x - p.spawn.x) ** 2 + (bot.position.z - p.spawn.z) ** 2;
          if (d2 < 2.3 * 2.3 && Math.abs(bot.position.y - p.spawn.y) < 2.0) {
            const cfg = PowerRegistry.getConfig(p.spawn.powerId);
            powers.markPickupConsumed(p.spawn.id);
            bot.activePower = p.spawn.powerId;
            bot.powerTimer = cfg.duration;
            if (p.spawn.powerId === 'shield') {
              bot.shield = 95;
              bot.hasShield = true;
            } else if (p.spawn.powerId === 'stealth') {
              bot.stealthed = true;
            }
            break;
          }
        }
      }

      // Refresh live position of cached target
      let liveTargetPos: THREE.Vector3 | null = null;
      let targetBot: BotAgent | null = null;
      let targetHolo: ActiveHoloClone | null = null;
      if (bot.cachedTargetKind === 'player') {
        if (playerAlive && !playerInLoadoutMenu && bot.team !== playerTeam) {
          liveTargetPos = playerEye;
        } else {
          bot.cachedTargetKind = 'none';
        }
      } else if (bot.cachedTargetKind === 'bot') {
        const tb = this.botById.get(bot.cachedTargetId);
        if (tb && tb.alive && tb.team !== bot.team) {
          targetBot = tb;
          liveTargetPos = tmpTarget.set(tb.position.x, tb.position.y + 1.4, tb.position.z);
        } else {
          bot.cachedTargetKind = 'none';
        }
      } else if (bot.cachedTargetKind === 'holo') {
        const hc = powers.holoClones.find((h) => h.id === bot.cachedTargetId);
        if (hc) {
          targetHolo = hc;
          liveTargetPos = tmpTarget.set(hc.position.x, hc.position.y + 1.25, hc.position.z);
        } else {
          bot.cachedTargetKind = 'none';
        }
      }

      // 2. Movement & Combat Logic
      const carryingFlag = this.matchType === 'ctf' && ctf.getCarriedFlagBy(bot.id) !== null;
      const speedBoost = bot.activePower === 'speed' ? 1.5 : 1.0;
      let wishX = 0;
      let wishZ = 0;

      // If carrying enemy flag, prioritize sprinting home even while skirmishing!
      if (liveTargetPos && !carryingFlag) {
        const dx = liveTargetPos.x - bot.position.x;
        const dy = liveTargetPos.y - tmpEye.y;
        const dz = liveTargetPos.z - bot.position.z;
        const horizDist = Math.hypot(dx, dz);
        const desiredYaw = Math.atan2(-dx, -dz);
        bot.yaw = lerpAngle(bot.yaw, desiredYaw, Math.min(1, dt * 8.0));
        bot.pitch = THREE.MathUtils.clamp(Math.atan2(dy, Math.max(0.1, horizDist)), -0.85, 0.85);

        bot.strafeTimer -= dt;
        if (bot.strafeTimer <= 0) {
          bot.strafeTimer = 1.2 + Math.random() * 1.4;
          bot.strafeDir = Math.random() > 0.5 ? 1 : -1;
          bot.crouching = Math.random() < 0.3;
        }

        const rightX = Math.cos(bot.yaw) * bot.strafeDir;
        const rightZ = -Math.sin(bot.yaw) * bot.strafeDir;
        const fwdX = -Math.sin(bot.yaw);
        const fwdZ = -Math.cos(bot.yaw);

        const moveSpeed = (bot.crouching ? 2.6 : 4.3) * speedBoost;
        const idealDist = bot.weaponId === 'm870' ? 11 : bot.weaponId === 'mp7' ? 19 : 30;
        const radial = horizDist > idealDist + 6 ? 0.55 : horizDist < idealDist - 5 ? -0.45 : 0;
        wishX = (rightX * 0.85 + fwdX * radial) * moveSpeed;
        wishZ = (rightZ * 0.85 + fwdZ * radial) * moveSpeed;

        // Fair reaction delay + burst fire
        bot.spotTimer += dt;
        if (bot.spotTimer >= 0.58) {
          if (bot.burstPause > 0) {
            bot.burstPause -= dt;
          } else {
            bot.fireCooldown -= dt;
            if (bot.fireCooldown <= 0) {
              bot.fireCooldown =
                bot.weaponId === 'm870' ? 1.05 : bot.weaponId === 'mk14' ? 0.5 : bot.weaponId === 'mp7' ? 0.17 : 0.23;
              bot.burstRemaining--;
              if (bot.burstRemaining <= 0) {
                bot.burstRemaining = 2 + Math.floor(Math.random() * 3);
                bot.burstPause = 1.05 + Math.random() * 0.85;
              }

              bot.muzzleFlashTimer = 0.06;
              bot.lastFiredTime = now;

              if (targetBot) {
                // Fast bot-vs-bot combat resolution!
                const spec = WEAPON_MAP[bot.weaponId];
                const hitChance = Math.max(0.14, 0.38 - horizDist * 0.004);
                if (Math.random() < hitChance) {
                  const res = this.damageBot(
                    targetBot.id,
                    spec.damage * 0.65,
                    Math.random() < 0.14,
                    bot.name,
                    bot.team,
                    spec.shortName,
                    tmpEye,
                    false
                  );
                  if (res.killed) {
                    bot.kills++;
                    ctf.dropFlagForCarrier(targetBot.id);
                  }
                }
                if (isNearPlayer && fxBudgetThisFrame > 0) {
                  fxBudgetThisFrame--;
                  tmpDir.subVectors(liveTargetPos, tmpEye).normalize();
                  this.onBotFire?.(bot, tmpEye.clone(), tmpDir.clone(), false, null, liveTargetPos.clone(), true);
                }
              } else {
                // Firing at local player or Holo-Clone with fair human-like spread
                const baseInacc =
                  bot.weaponId === 'm870' ? 0.145 : bot.weaponId === 'mp7' ? 0.135 : bot.weaponId === 'mk14' ? 0.105 : 0.118;
                const movePenalty = bot.cachedTargetKind === 'player' ? Math.min(0.085, playerSpeed * 0.009) : 0;
                const distPenalty = Math.min(0.055, horizDist * 0.0007);
                const inaccuracy = baseInacc + movePenalty + distPenalty;

                tmpDir.subVectors(liveTargetPos, tmpEye).normalize();
                tmpDir.x += (Math.random() - 0.5) * 2 * inaccuracy;
                tmpDir.y += (Math.random() - 0.5) * 2 * inaccuracy;
                tmpDir.z += (Math.random() - 0.5) * 2 * inaccuracy;
                tmpDir.normalize();

                const targetDist = tmpEye.distanceTo(liveTargetPos);
                const worldHit = collision.raycast(tmpEye, tmpDir, targetDist + 2);
                const hitDist = worldHit ? worldHit.distance : targetDist + 2;

                let hitPlayer = false;
                let hitHoloId: string | null = null;
                let endPoint = worldHit
                  ? worldHit.point.clone()
                  : tmpEye.clone().addScaledVector(tmpDir, targetDist);

                if (hitDist >= targetDist - 0.55) {
                  const closestPt = tmpEye.clone().addScaledVector(tmpDir, targetDist);
                  if (closestPt.distanceTo(liveTargetPos) < 0.42) {
                    endPoint = liveTargetPos.clone();
                    if (targetHolo) hitHoloId = targetHolo.id;
                    else if (bot.cachedTargetKind === 'player') hitPlayer = true;
                  }
                }

                const playFx = isNearPlayer && fxBudgetThisFrame > 0;
                if (playFx) fxBudgetThisFrame--;
                this.onBotFire?.(bot, tmpEye.clone(), tmpDir.clone(), hitPlayer, hitHoloId, endPoint, playFx);
              }
            }
          }
        }
      } else {
        bot.spotTimer = 0;
        bot.crouching = false;
        bot.repathTimer -= dt;
        if (bot.path.length === 0 || bot.pathIndex >= bot.path.length || bot.repathTimer <= 0) {
          bot.repathTimer = carryingFlag ? 2.5 : 5.5 + Math.random() * 4.5;
          const startNode = this.findNearestNode(bot.position);
          const goalPos = bot.lastAlertPos && !carryingFlag
            ? bot.lastAlertPos
            : this.pickObjectiveGoalPos(bot, ctf, playerPos);
          bot.lastAlertPos = null;
          const goalNode = this.findNearestNode(goalPos);
          bot.path = this.computePath(startNode, goalNode);
          bot.pathIndex = 0;
        }

        if (bot.path.length > 0 && bot.pathIndex < bot.path.length) {
          const wp = this.navNodes[bot.path[bot.pathIndex]];
          const dx = wp.x - bot.position.x;
          const dz = wp.z - bot.position.z;
          const dist2D = Math.hypot(dx, dz);
          if (dist2D < 2.5 && Math.abs(wp.y - bot.position.y) < 2.6) {
            bot.pathIndex++;
          } else if (dist2D > 0.05) {
            const moveSpeed = (carryingFlag ? 6.0 : 5.2) * speedBoost;
            wishX = (dx / dist2D) * moveSpeed;
            wishZ = (dz / dist2D) * moveSpeed;
            const desiredYaw = Math.atan2(-dx, -dz);
            bot.yaw = lerpAngle(bot.yaw, desiredYaw, Math.min(1, dt * 6.5));
            bot.pitch = THREE.MathUtils.lerp(bot.pitch, 0, Math.min(1, dt * 6));
          }
        }
      }

      bot.velocity.x = THREE.MathUtils.lerp(bot.velocity.x, wishX, Math.min(1, dt * 8));
      bot.velocity.z = THREE.MathUtils.lerp(bot.velocity.z, wishZ, Math.min(1, dt * 8));
      bot.velocity.y = Math.max(-24, bot.velocity.y - 20.5 * dt);

      const res = collision.resolveMovement(
        bot.position,
        bot.velocity,
        dt,
        0.44,
        bot.crouching ? 1.2 : 1.78,
        true
      );
      if (res.hitWall && !liveTargetPos) {
        if (res.grounded) bot.velocity.y = 5.5;
        bot.repathTimer = Math.min(bot.repathTimer, 0.3);
      }

      bot.speed = Math.hypot(bot.velocity.x, bot.velocity.z);
      if (bot.speed > 0.35) {
        bot.animPhase += dt * (4.5 + bot.speed * 1.1);
      }
    }

    // Batch render all living visible soldiers in just 8 draw calls!
    this.renderer.sync(this.bots, cameraPos, playerTeam, reconActive);
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
