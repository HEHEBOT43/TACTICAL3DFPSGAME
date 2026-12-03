export interface PhoneControllerPacket {
  moveX: number; // -1..1
  moveY: number; // -1..1
  sprint: boolean;
  lookDx: number; // incremental aim delta X
  lookDy: number; // incremental aim delta Y
  fire: boolean;
  ads: boolean;
  jump: boolean;
  action?:
    | 'reload'
    | 'power'
    | 'crouch'
    | 'melee'
    | 'weapon_next'
    | 'weapon_1'
    | 'weapon_2'
    | 'deploy_solo'
    | 'confirm_loadout';
}

export interface ControllerTelemetry {
  inMatch?: boolean;
  loadoutOpen?: boolean;
  primaryId?: string;
  primaryName?: string;
  sidearmId?: string;
  sidearmName?: string;
  activeSlot?: 1 | 2;
  weaponName: string;
  mag: number;
  reserve: number;
  hp: number;
  armor: number;
  shield: number;
  powerName: string;
  powerReady: boolean;
  kills: number;
  deaths: number;
}

export type HapticKind = 'shot' | 'hit' | 'kill' | 'damage' | 'power';

/**
 * Laptop-side receiver for a USB-cable / local-network paired Phone Gamepad.
 * Connects over WebSocket (/ws) AND same-origin BroadcastChannel simultaneously so
 * USB ADB reverse, USB tethering, LAN Wi-Fi, and local-tab preview all work seamlessly.
 */
export class PhoneControllerHost {
  public readonly pairCode: string;
  public padConnected = false;
  public padDeviceName = '';
  public transport: 'ws' | 'broadcast' | 'none' = 'none';
  public detectedLanIps: string[] = [];

  private ws: WebSocket | null = null;
  private bc: BroadcastChannel | null = null;
  private reconnectTimer: number | null = null;
  private telemetryAccum = 0;

  public onConnectionChange?: (connected: boolean, deviceName: string) => void;
  public onInfoUpdated?: () => void;
  public onInputPacket?: (packet: PhoneControllerPacket) => void;

  constructor() {
    const saved = sessionStorage.getItem('metro_ops_ctrl_code');
    if (saved) {
      this.pairCode = saved;
    } else {
      const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
      let c = '';
      for (let i = 0; i < 4; i++) c += chars[Math.floor(Math.random() * chars.length)];
      this.pairCode = c;
      sessionStorage.setItem('metro_ops_ctrl_code', c);
    }

    this.fetchLanIps();
    this.startListening();

    // Keep host WebSocket warm on Cloudflare Durable Objects
    window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'ping', t: performance.now() }));
      }
    }, 20000);
  }

  private async fetchLanIps(): Promise<void> {
    try {
      const resp = await fetch('/api/host-info');
      if (resp.ok) {
        const data = (await resp.json()) as { ips?: string[] };
        if (Array.isArray(data.ips)) {
          this.detectedLanIps = data.ips;
          this.onInfoUpdated?.();
        }
      }
    } catch {
      // Static build without dev middleware; fallback to window.location.host
    }
  }

  public getUsbLocalhostUrl(): string {
    if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return `${window.location.origin}/?controller=${this.pairCode}`;
    }
    const port = window.location.port ? `:${window.location.port}` : '';
    return `${window.location.protocol}//localhost${port}/?controller=${this.pairCode}`;
  }

  public getLanControllerUrl(): string {
    if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return `${window.location.origin}/?controller=${this.pairCode}`;
    }
    const port = window.location.port ? `:${window.location.port}` : '';
    const bestIp =
      this.detectedLanIps.find((ip) => ip.startsWith('192.168.') && !ip.endsWith('.1')) ||
      this.detectedLanIps[0] ||
      window.location.hostname;
    return `${window.location.protocol}//${bestIp}${port}/?controller=${this.pairCode}`;
  }

  private startListening(): void {
    // 1. BroadcastChannel for instant local-tab testing
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`vanguard_ctrl_${this.pairCode}`);
      this.bc.onmessage = (ev) => {
        this.handleMessage(ev.data, 'broadcast');
      };
    }

    // 2. WebSocket relay for real USB cable (ADB reverse / USB tethering) & Wi-Fi phones
    this.connectWs();
  }

  private connectWs(): void {
    const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_WS_URL;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const baseWs = envUrl || `${proto}//${window.location.host}/ws`;
    const sep = baseWs.includes('?') ? '&' : '?';
    const wsUrl = `${baseWs}${sep}ctrl=${encodeURIComponent(this.pairCode)}`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'ctrl_host_join', code: this.pairCode }));
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          this.handleMessage(msg, 'ws');
        } catch {
          // ignore malformed
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = window.setTimeout(() => this.connectWs(), 3000);
      };
      ws.onerror = () => {
        // silent reconnect
      };
    } catch {
      // ignore if offline
    }
  }

  private handleMessage(msg: Record<string, unknown>, source: 'ws' | 'broadcast'): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ctrl_host_ready') {
      if (msg.padConnected) {
        this.padConnected = true;
        this.transport = source;
        this.padDeviceName = 'Phone Gamepad';
        this.onConnectionChange?.(true, this.padDeviceName);
      }
    } else if (msg.type === 'ctrl_pad_connected' || msg.type === 'ctrl_pad_join') {
      this.padConnected = true;
      this.transport = source;
      this.padDeviceName = String(msg.device || 'Phone Gamepad');
      if (source === 'broadcast' && this.bc) {
        this.bc.postMessage({ type: 'ctrl_paired', code: this.pairCode, hostOnline: true });
      }
      this.onConnectionChange?.(true, this.padDeviceName);
    } else if (msg.type === 'ctrl_pad_disconnected') {
      this.padConnected = false;
      this.onConnectionChange?.(false, '');
    } else if (msg.type === 'ctrl_input' && msg.input) {
      if (!this.padConnected) {
        this.padConnected = true;
        this.transport = source;
        this.padDeviceName = 'Phone Gamepad';
        this.onConnectionChange?.(true, this.padDeviceName);
      }
      this.onInputPacket?.(msg.input as PhoneControllerPacket);
    }
  }

  public sendHaptic(kind: HapticKind): void {
    if (!this.padConnected) return;
    const payload = { type: 'ctrl_haptic', kind };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
    if (this.bc) {
      this.bc.postMessage(payload);
    }
  }

  public sendTelemetry(dt: number, data: ControllerTelemetry): void {
    if (!this.padConnected) return;
    this.telemetryAccum += dt;
    if (this.telemetryAccum < 0.16) return;
    this.telemetryAccum = 0;
    const payload = { type: 'ctrl_telemetry', data };
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
    if (this.bc) {
      this.bc.postMessage(payload);
    }
  }
}
