import {
  NetDamageEvent,
  NetFireEvent,
  NetHoloCloneEvent,
  NetTransportMode,
  PowerId,
  RemotePlayerState,
  TeamId,
  WeaponId,
} from '../types';

export interface LocalSyncPayload {
  name: string;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  weaponId: WeaponId;
  health: number;
  armor: number;
  shield: number;
  alive: boolean;
  activePower: PowerId | null;
  stealthAlpha: number;
  indoors: boolean;
  kills: number;
  deaths: number;
}

type WireMessage =
  | { type: 'welcome'; clientId: string; roomCode: string }
  | { type: 'join'; roomCode: string; playerId: string; name: string }
  | { type: 'leave'; playerId: string }
  | { type: 'state'; state: RemotePlayerState }
  | { type: 'fire'; event: NetFireEvent }
  | { type: 'damage'; event: NetDamageEvent }
  | { type: 'pickup'; spawnId: string; collectorId: string }
  | { type: 'holo'; event: NetHoloCloneEvent }
  | { type: 'kill'; killerName: string; victimName: string; weaponName: string; headshot: boolean }
  | { type: 'ping'; t: number }
  | { type: 'pong'; t: number };

export class NetworkManager {
  public readonly localId: string;
  public roomCode = '';
  public transport: NetTransportMode = 'offline';
  public connected = false;
  public pingMs = 0;

  public readonly remotePlayers = new Map<string, RemotePlayerState>();

  private ws: WebSocket | null = null;
  private bc: BroadcastChannel | null = null;
  private sendAccum = 0;
  private pingAccum = 0;

  public onStatusChange?: (mode: NetTransportMode, roomCode: string, statusText: string) => void;
  public onRemoteFire?: (ev: NetFireEvent) => void;
  public onRemoteDamage?: (ev: NetDamageEvent) => void;
  public onRemotePickup?: (spawnId: string) => void;
  public onRemoteHolo?: (ev: NetHoloCloneEvent) => void;
  public onRemoteKill?: (killer: string, victim: string, weapon: string, headshot: boolean) => void;
  public onRemoteLeave?: (playerId: string) => void;

  constructor() {
    this.localId = `op_${Math.random().toString(36).slice(2, 9)}`;
  }

  public static generateRoomCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 6; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  public getShareableLink(): string {
    const url = new URL(window.location.href);
    if (this.roomCode) {
      url.searchParams.set('room', this.roomCode);
    }
    return url.toString();
  }

  public disconnect(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    if (this.bc) {
      this.sendRaw({ type: 'leave', playerId: this.localId });
      this.bc.close();
      this.bc = null;
    }
    this.remotePlayers.clear();
    this.connected = false;
    this.transport = 'offline';
    this.roomCode = '';
  }

  /**
   * Connects to multiplayer room via WebSocket relay (/ws or VITE_WS_URL),
   * seamlessly falling back to BroadcastChannel same-origin live multi-tab sync
   * if no external WebSocket backend is running yet.
   */
  public async connectRoom(roomCode: string, playerName: string): Promise<NetTransportMode> {
    this.disconnect();
    this.roomCode = roomCode.trim().toUpperCase() || NetworkManager.generateRoomCode();

    // Update browser URL cleanly so user can copy/share link directly
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.roomCode);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors in sandboxed iframes
    }

    this.onStatusChange?.('offline', this.roomCode, `Connecting room ${this.roomCode}...`);

    const wsOk = await this.tryWebSocket(this.roomCode, playerName);
    if (wsOk) {
      this.transport = 'websocket';
      this.connected = true;
      this.onStatusChange?.('websocket', this.roomCode, `Live Server • Room ${this.roomCode}`);
      return 'websocket';
    }

    // Seamless fallback: BroadcastChannel for instant zero-backend same-origin multi-tab play
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`vanguard_metro_room_${this.roomCode}`);
      this.bc.onmessage = (ev) => {
        this.handleWireMessage(ev.data as WireMessage);
      };
      this.transport = 'broadcast';
      this.connected = true;
      this.pingMs = 1;
      this.sendRaw({ type: 'join', roomCode: this.roomCode, playerId: this.localId, name: playerName });
      this.onStatusChange?.(
        'broadcast',
        this.roomCode,
        `Local Tab Sync (No WS Server) • Room ${this.roomCode}`
      );
      return 'broadcast';
    }

    this.transport = 'offline';
    this.connected = false;
    this.onStatusChange?.('offline', this.roomCode, `Offline Solo Fallback • Room ${this.roomCode}`);
    return 'offline';
  }

  private tryWebSocket(roomCode: string, playerName: string): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };

      const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const baseWs = envUrl || `${proto}//${window.location.host}/ws`;
      const sep = baseWs.includes('?') ? '&' : '?';
      const wsUrl = `${baseWs}${sep}room=${encodeURIComponent(roomCode)}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        done(false);
        return;
      }

      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        done(false);
      }, 1500);

      ws.onopen = () => {
        this.ws = ws;
        ws.send(JSON.stringify({ type: 'join', roomCode, playerId: this.localId, name: playerName }));
        done(true);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as WireMessage;
          this.handleWireMessage(msg);
        } catch {
          // ignore invalid packets
        }
      };

      ws.onerror = () => {
        done(false);
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.connected = false;
          this.onStatusChange?.('offline', this.roomCode, 'Disconnected from server');
        }
      };
    });
  }

  private sendRaw(msg: WireMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else if (this.bc) {
      this.bc.postMessage(msg);
    }
  }

  private handleWireMessage(msg: WireMessage): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'state') {
      if (msg.state.id === this.localId) return;
      msg.state.lastUpdate = performance.now();
      this.remotePlayers.set(msg.state.id, msg.state);
    } else if (msg.type === 'leave') {
      if (this.remotePlayers.delete(msg.playerId)) {
        this.onRemoteLeave?.(msg.playerId);
      }
    } else if (msg.type === 'fire') {
      if (msg.event.shooterId !== this.localId) {
        this.onRemoteFire?.(msg.event);
      }
    } else if (msg.type === 'damage') {
      if (msg.event.targetId === this.localId) {
        this.onRemoteDamage?.(msg.event);
      }
    } else if (msg.type === 'pickup') {
      if (msg.collectorId !== this.localId) {
        this.onRemotePickup?.(msg.spawnId);
      }
    } else if (msg.type === 'holo') {
      if (msg.event.ownerId !== this.localId) {
        this.onRemoteHolo?.(msg.event);
      }
    } else if (msg.type === 'kill') {
      this.onRemoteKill?.(msg.killerName, msg.victimName, msg.weaponName, msg.headshot);
    } else if (msg.type === 'pong') {
      this.pingMs = Math.max(1, Math.round(performance.now() - msg.t));
    }
  }

  public sendStateTick(dt: number, payload: LocalSyncPayload): void {
    if (!this.connected) return;
    this.sendAccum += dt;
    if (this.sendAccum >= 0.05) {
      this.sendAccum = 0;
      const state: RemotePlayerState = {
        id: this.localId,
        ...payload,
        lastUpdate: performance.now(),
      };
      this.sendRaw({ type: 'state', state });
    }

    if (this.transport === 'websocket') {
      this.pingAccum += dt;
      if (this.pingAccum >= 2.5) {
        this.pingAccum = 0;
        this.sendRaw({ type: 'ping', t: performance.now() });
      }
    }

    // Prune stale peers (e.g. closed tabs without clean unload)
    const now = performance.now();
    for (const [id, rp] of this.remotePlayers.entries()) {
      if (now - rp.lastUpdate > 6500) {
        this.remotePlayers.delete(id);
        this.onRemoteLeave?.(id);
      }
    }
  }

  public sendFire(ev: NetFireEvent): void {
    if (!this.connected) return;
    this.sendRaw({ type: 'fire', event: ev });
  }

  public sendDamage(ev: NetDamageEvent): void {
    if (!this.connected) return;
    this.sendRaw({ type: 'damage', event: ev });
  }

  public sendPickup(spawnId: string): void {
    if (!this.connected) return;
    this.sendRaw({ type: 'pickup', spawnId, collectorId: this.localId });
  }

  public sendHoloClone(ev: NetHoloCloneEvent): void {
    if (!this.connected) return;
    this.sendRaw({ type: 'holo', event: ev });
  }

  public sendKillFeed(killerName: string, victimName: string, weaponName: string, headshot: boolean): void {
    if (!this.connected) return;
    this.sendRaw({ type: 'kill', killerName, victimName, weaponName, headshot });
  }
}
