import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 3001);
const wss = new WebSocketServer({ port: PORT });

/** @type {Map<string, Set<import('ws').WebSocket>>} */
const rooms = new Map();

/** @type {Map<string, { host: import('ws').WebSocket | null, pad: import('ws').WebSocket | null }>} */
const controllerPairs = new Map();

function broadcast(roomCode, data, excludeWs = null) {
  const peers = rooms.get(roomCode);
  if (!peers) return;
  const raw = typeof data === 'string' ? data : JSON.stringify(data);
  for (const client of peers) {
    if (client !== excludeWs && client.readyState === 1) {
      client.send(raw);
    }
  }
}

function getOrCreatePair(code) {
  let pair = controllerPairs.get(code);
  if (!pair) {
    pair = { host: null, pad: null };
    controllerPairs.set(code, pair);
  }
  return pair;
}

function sendSafe(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
  }
}

wss.on('connection', (ws) => {
  let currentRoom = null;
  let playerId = null;
  let ctrlCode = null;
  let ctrlRole = null; // 'host' | 'pad'

  ws.on('message', (buffer) => {
    const rawStr = buffer.toString();
    let msg;
    try {
      msg = JSON.parse(rawStr);
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      sendSafe(ws, { type: 'pong', t: msg.t });
      return;
    }

    // === USB / LOCAL PHONE-AS-CONTROLLER RELAY ===
    if (msg.type === 'ctrl_host_join') {
      const code = String(msg.code || 'PAD1').toUpperCase().slice(0, 12);
      ctrlCode = code;
      ctrlRole = 'host';
      const pair = getOrCreatePair(code);
      pair.host = ws;
      sendSafe(ws, { type: 'ctrl_host_ready', code, padConnected: Boolean(pair.pad && pair.pad.readyState === 1) });
      if (pair.pad && pair.pad.readyState === 1) {
        sendSafe(pair.pad, { type: 'ctrl_paired', code });
      }
      console.log(`[METRO-OPS CTRL] Laptop host listening on pair code ${code}`);
      return;
    }

    if (msg.type === 'ctrl_pad_join') {
      const code = String(msg.code || 'PAD1').toUpperCase().slice(0, 12);
      ctrlCode = code;
      ctrlRole = 'pad';
      const pair = getOrCreatePair(code);
      pair.pad = ws;
      const hostOnline = Boolean(pair.host && pair.host.readyState === 1);
      sendSafe(ws, { type: 'ctrl_paired', code, hostOnline });
      if (hostOnline) {
        sendSafe(pair.host, { type: 'ctrl_pad_connected', code, device: msg.device || 'USB Phone Pad' });
      }
      console.log(`[METRO-OPS CTRL] Phone controller paired on code ${code} (hostOnline=${hostOnline})`);
      return;
    }

    if (msg.type === 'ctrl_input' && ctrlCode && ctrlRole === 'pad') {
      const pair = controllerPairs.get(ctrlCode);
      if (pair?.host) {
        sendSafe(pair.host, rawStr);
      }
      return;
    }

    if ((msg.type === 'ctrl_haptic' || msg.type === 'ctrl_telemetry') && ctrlCode && ctrlRole === 'host') {
      const pair = controllerPairs.get(ctrlCode);
      if (pair?.pad) {
        sendSafe(pair.pad, rawStr);
      }
      return;
    }

    // === MULTIPLAYER GAME ROOMS ===
    if (msg.type === 'join') {
      const code = String(msg.roomCode || 'METRO1').toUpperCase().slice(0, 12);
      playerId = String(msg.playerId || '');
      if (currentRoom && rooms.has(currentRoom)) {
        rooms.get(currentRoom).delete(ws);
      }
      currentRoom = code;
      if (!rooms.has(code)) rooms.set(code, new Set());
      rooms.get(code).add(ws);
      sendSafe(ws, { type: 'welcome', clientId: playerId, roomCode: code });
      console.log(`[METRO-OPS WS] Player ${playerId} joined room ${code} (${rooms.get(code).size} peers)`);
      return;
    }

    if (!currentRoom) return;
    broadcast(currentRoom, rawStr, ws);
  });

  ws.on('close', () => {
    if (currentRoom && rooms.has(currentRoom)) {
      const set = rooms.get(currentRoom);
      set.delete(ws);
      if (playerId) {
        broadcast(currentRoom, { type: 'leave', playerId });
      }
      if (set.size === 0) {
        rooms.delete(currentRoom);
      }
    }

    if (ctrlCode) {
      const pair = controllerPairs.get(ctrlCode);
      if (pair) {
        if (ctrlRole === 'host' && pair.host === ws) {
          pair.host = null;
          if (pair.pad) sendSafe(pair.pad, { type: 'ctrl_host_disconnected' });
        } else if (ctrlRole === 'pad' && pair.pad === ws) {
          pair.pad = null;
          if (pair.host) sendSafe(pair.host, { type: 'ctrl_pad_disconnected' });
        }
        if (!pair.host && !pair.pad) {
          controllerPairs.delete(ctrlCode);
        }
      }
    }
  });
});

console.log(`[VANGUARD: METRO OPS] Multiplayer & USB Phone Controller WS relay on ws://localhost:${PORT}`);
