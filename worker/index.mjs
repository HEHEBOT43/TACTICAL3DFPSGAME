import { DurableObject } from 'cloudflare:workers';

/**
 * Per-room / per-controller Durable Object WebSocket Hibernation Relay.
 * Handles both live Multiplayer Rooms (/ws?room=CODE) and Phone-as-Controller pairing (/ws?ctrl=CODE).
 */
export class MetroOpsRelay extends DurableObject {
  async fetch(request) {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role: null, playerId: null, code: null });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const rawStr = typeof message === 'string' ? message : new TextDecoder().decode(message);
    let msg;
    try {
      msg = JSON.parse(rawStr);
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      this.sendSafe(ws, { type: 'pong', t: msg.t });
      return;
    }

    const att = ws.deserializeAttachment() || { role: null, playerId: null, code: null };
    const peers = this.ctx.getWebSockets();

    // === PHONE-AS-CONTROLLER PAIRING & RELAY ===
    if (msg.type === 'ctrl_host_join') {
      const code = String(msg.code || 'PAD1').toUpperCase().slice(0, 12);
      ws.serializeAttachment({ role: 'ctrl_host', playerId: null, code });
      const padWs = peers.find((p) => p !== ws && p.deserializeAttachment()?.role === 'ctrl_pad');
      this.sendSafe(ws, { type: 'ctrl_host_ready', code, padConnected: Boolean(padWs) });
      if (padWs) {
        this.sendSafe(padWs, { type: 'ctrl_paired', code, hostOnline: true });
      }
      return;
    }

    if (msg.type === 'ctrl_pad_join') {
      const code = String(msg.code || 'PAD1').toUpperCase().slice(0, 12);
      ws.serializeAttachment({ role: 'ctrl_pad', playerId: null, code });
      const hostWs = peers.find((p) => p !== ws && p.deserializeAttachment()?.role === 'ctrl_host');
      this.sendSafe(ws, { type: 'ctrl_paired', code, hostOnline: Boolean(hostWs) });
      if (hostWs) {
        this.sendSafe(hostWs, {
          type: 'ctrl_pad_connected',
          code,
          device: msg.device || 'Phone Gamepad',
        });
      }
      return;
    }

    if (msg.type === 'ctrl_input') {
      for (const peer of peers) {
        if (peer !== ws && peer.deserializeAttachment()?.role === 'ctrl_host') {
          this.sendSafe(peer, rawStr);
        }
      }
      return;
    }

    if (msg.type === 'ctrl_haptic' || msg.type === 'ctrl_telemetry') {
      for (const peer of peers) {
        if (peer !== ws && peer.deserializeAttachment()?.role === 'ctrl_pad') {
          this.sendSafe(peer, rawStr);
        }
      }
      return;
    }

    // === MULTIPLAYER ROOMS ===
    if (msg.type === 'join') {
      const code = String(msg.roomCode || 'METRO1').toUpperCase().slice(0, 12);
      const playerId = String(msg.playerId || '');
      ws.serializeAttachment({ role: 'room_player', playerId, code });
      this.sendSafe(ws, { type: 'welcome', clientId: playerId, roomCode: code });
      return;
    }

    if (att.role === 'room_player' || msg.type === 'state' || msg.type === 'fire' || msg.type === 'damage' || msg.type === 'pickup' || msg.type === 'holo' || msg.type === 'kill') {
      for (const peer of peers) {
        if (peer !== ws) {
          this.sendSafe(peer, rawStr);
        }
      }
    }
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() || {};
    const peers = this.ctx.getWebSockets();
    if (att.role === 'room_player' && att.playerId) {
      const leaveMsg = JSON.stringify({ type: 'leave', playerId: att.playerId });
      for (const peer of peers) {
        if (peer !== ws) this.sendSafe(peer, leaveMsg);
      }
    } else if (att.role === 'ctrl_host') {
      const msg = JSON.stringify({ type: 'ctrl_host_disconnected' });
      for (const peer of peers) {
        if (peer !== ws && peer.deserializeAttachment()?.role === 'ctrl_pad') {
          this.sendSafe(peer, msg);
        }
      }
    } else if (att.role === 'ctrl_pad') {
      const msg = JSON.stringify({ type: 'ctrl_pad_disconnected' });
      for (const peer of peers) {
        if (peer !== ws && peer.deserializeAttachment()?.role === 'ctrl_host') {
          this.sendSafe(peer, msg);
        }
      }
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }

  sendSafe(ws, payload) {
    try {
      ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
    } catch {
      // Ignore closed sockets
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/ws') {
      const room = url.searchParams.get('room');
      const ctrl = url.searchParams.get('ctrl');
      const key = ctrl
        ? `ctrl:${ctrl.toUpperCase().slice(0, 12)}`
        : room
          ? `room:${room.toUpperCase().slice(0, 12)}`
          : 'room:DEFAULT';
      const stub = env.METRO_RELAY.getByName(key);
      return stub.fetch(request);
    }

    // Fallback to Workers Static Assets with strict unlisted/anti-indexing headers
    const resp = await env.ASSETS.fetch(request);
    const headers = new Headers(resp.headers);
    headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet, noimageindex');
    headers.set('Referrer-Policy', 'no-referrer');
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers,
    });
  },
};
