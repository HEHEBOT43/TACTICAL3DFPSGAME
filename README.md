# VANGUARD: METRO OPS

**VANGUARD: METRO OPS** is a browser-based, first-person 3D tactical urban shooter built with **Three.js**, **TypeScript**, and **Vite**, designed to run smoothly at 60 FPS across desktop, tablet, and mobile browsers. Players open the same web app to jump into **Solo Warfare** (with up to 99 team-based AI bots) or **Multiplayer Rooms** via room code or shareable link.

---

## Key Features

### 1. Large-Scale Team Modes (2 or 3 Teams • Up to 100 Combatants)
- **Two Game Modes**:
  - **Team Deathmatch (TDM)** — Eliminate opposing squads across streets, building interiors, overpasses, and rooftops. Highest team score when the clock hits `0:00` wins.
  - **Capture the Flag (CTF)** — Infiltrate enemy bases marked by glowing sky beacons, grab their flag, and escort it back to your team's base.
- **2-Team & 3-Team Battles**: Play **2 Teams** (Alpha vs Bravo, e.g. `50v50`) or **3 Teams** (Alpha vs Bravo vs Charlie, e.g. `34v33v33`) with no friendly fire.
- **8-Minute Matches & Unlimited Respawns**: Every match runs for `08:00` with unlimited respawns for both players and AI bots until time expires, followed by a match-end debrief screen.
- **Scale Presets**: Choose **100 (Full War)**, **60 (Medium)**, or **30 (Light)** total combatants.

### 2. Enterable Modern City & 60 FPS Performance
- **532m × 532m Urban District**: Features asphalt avenues, crosswalks, parked vehicles and barricades for cover, alleyways, a Central Tactical Plaza, and an Elevated Highway Overpass with walkable ramps.
- **9 Enterable Multi-Story Buildings**: Open doorways, walkable switchback stairwells, interior rooms, breakable glass windows, and accessible rooftops for seamless street-to-CQB-to-rooftop combat.
- **Optimized Rendering**:
  - Merged static block geometry (`mergeGeometries`) + instanced street props.
  - Frustum & distance chunk culling (`ChunkCuller`) with live `F3` / `FPS` telemetry overlay.
  - **Instanced 100-Soldier Renderer** (`InstancedOperatorRenderer`): Renders all animated soldiers in just 8 `InstancedMesh` draw calls with time-sliced AI target scanning.
  - Procedural 512×512 PBR textures (albedo, normal, roughness), golden-hour Rayleigh/Mie atmospheric sky, PMREM IBL reflections, and selectable Quality Presets (`Performance`, `Balanced HD`, `Ultra HD`).

### 3. Modern Tactical Arsenal (Strict 2-Weapon Loadout)
Carry **1 Primary + 1 Sidearm** at a time, with a **Post-Spawn Loadout Picker** appearing on every spawn and respawn:
- **Primaries (Slot 1)**:
  - `M4A1-T` — Balanced full-auto assault rifle with holographic sight
  - `AK-74M` — High-impact heavy assault rifle
  - `MP7-C` — Fast close-quarters SMG for building clearing
  - `M870` — 8-pellet tactical breaching shotgun
  - `AX-50` — Bolt-action sniper rifle with full-screen **6.0× Mil-Dot Scope**
  - `MK14-EBR` — Semi-auto marksman rifle with **3.5× Tactical Scope**
- **Sidearms (Slot 2)**:
  - `P320-X` — Suppressed precision pistol
  - `DEAGLE .50` — High-damage heavy hand cannon
  - `G18-AUTO` — Full-auto machine pistol

### 4. Six Collectible Tactical Powers
Glowing power modules spawn across rooftops, building interiors, and street choke points:
- **Jet-Boost (Flight)**: Vertical jetpack thrust to scale rooftops and flank over buildings.
- **Enhanced Speed**: High-speed tactical sprint with dynamic FOV boost.
- **Power Shield**: Energy overshield absorbing incoming gunfire with hit-ripple feedback.
- **Holo-Clone**: Deploys a holographic decoy to bait enemy fire.
- **Recon Scan**: Sonar/thermal pulse highlighting enemy positions through walls and cover.
- **Active Camo (Stealth)**: Semi-transparent optical camouflage with reduced enemy detection.

### 5. Cross-Device Controls & Phone-as-Controller Pairing
- **Desktop**: Pointer-lock Mouse & Keyboard + native HTML5 Gamepad API support.
- **Mobile & Tablet**: Responsive on-screen dual-thumb controls with tactical SVG icons (inspired by PUBG / CoD Mobile).
- **Phone-as-Controller Mode (`/?controller=CODE`)**: Turn any iPhone or Android phone into a wireless or USB gamepad with gyro aim, haptic feedback, and live weapon/health telemetry. Scan the offline-generated **QR Code** in the **PHONE PAD** tab (or Pause Menu) to pair instantly.

### 6. Procedural Spatial Web Audio
Zero external audio files required—gunshots (with indoor echo vs outdoor crack), sniper reports, reloads, footsteps, glass shattering, hit markers, and power SFX are synthesized in real time via the Web Audio API with 3D distance attenuation.

---

## Controls

| Action | Desktop Key | Mobile / Phone Pad |
| :--- | :--- | :--- |
| Move | `W` `A` `S` `D` | Left Virtual Joystick |
| Sprint | `Shift` | Push Left Stick Up to Sprint Lock |
| Jump / Jet-Boost | `Space` | Jump Icon Button |
| Crouch | `C` / `Ctrl` | Crouch Icon Button |
| Fire | `Left Mouse` | Top-Left / Bottom-Right Bullet Button |
| Aim Down Sights / Scope | `Right Mouse` | Top-Right Scope Button |
| Reload | `R` | Reload Icon Button |
| Activate Power | `E` / `Q` / `F` | Power Core Icon Button |
| Switch Weapon (Slot 1 / 2) | `1` / `2` | Weapon Switch / Silhouette Cards |
| Melee Strike | `V` | Knife Icon Button |
| Scoreboard | `Tab` | — |
| FPS & Culling Telemetry | `F3` | `FPS` HUD Button |
| Pause / Settings | `Esc` | `MENU` HUD Button |

---

## Getting Started (Local Development)

### Prerequisites
- [Node.js](https://nodejs.org/) v18+

### Install & Run
```bash
npm install
```

Start the Vite dev server (game frontend):
```bash
npm run dev
```

*(Optional)* Start the local WebSocket relay server for LAN multiplayer rooms & Phone-as-Controller pairing:
```bash
npm run server
```

*(Optional — Windows + Android USB Cable)* Forward local ports over ADB for zero-latency USB Phone Controller play:
```bash
npm run phone-usb
```

### Production Build
```bash
npm run build
npm run preview
```

---

## Project Structure

```text
vanguard-metro-ops/
├── index.html                  # App shell & root containers
├── public/robots.txt           # Unlisted / no-crawl directive
├── server/index.mjs            # Local Node.js WebSocket relay (multiplayer + phone pad)
├── worker/index.mjs            # Cloudflare Worker + Durable Object WebSocket relay
├── scripts/connect-phone-usb.ps1 # Windows ADB USB port-forwarding helper
└── src/
    ├── main.ts                 # Entry point (routes game vs ?controller= phone pad)
    ├── controller/             # Phone-as-Controller web app (gyro, haptics, SVG pad)
    ├── styles/hud.css          # Homescreen, HUD, scope, touch & modal styles
    └── game/
        ├── GameEngine.ts       # Core Three.js loop, combat, scoring & match lifecycle
        ├── types.ts            # Shared types, team configs, quality presets
        ├── ai/BotManager.ts    # 99-bot team AI, combat, CTF objectives & respawns
        ├── audio/SoundEngine.ts # Procedural Web Audio spatial SFX engine
        ├── entities/           # InstancedOperatorRenderer & CharacterMesh
        ├── graphics/           # Procedural PBR textures, PostFX, Sky & VFX pools
        ├── modes/              # CaptureTheFlagManager (bases, beacons, flags)
        ├── net/                # NetworkManager (WS + BroadcastChannel) & PhoneControllerHost
        ├── player/             # PlayerController (FPS physics, recoil, pointer lock)
        ├── powers/             # Extensible modular power system (6 abilities)
        ├── ui/                 # HUDManager (homescreen, minimap, HUD, modals) & TacticalIcons
        ├── weapons/            # WeaponDefinitions (9 weapons) & WeaponSystem (3D viewmodels)
        └── world/              # CityGenerator, CollisionWorld & ChunkCuller
```

---

## Deployment Architecture

The app is structured for **Cloudflare Workers with Static Assets + Durable Objects** (`worker/index.mjs`):
- Static assets (`dist/`) are served directly from Cloudflare's edge with `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet, noimageindex` and `Referrer-Policy: no-referrer` headers for unlisted hosting.
- WebSocket connections at `/ws?room=CODE` (Multiplayer Rooms) and `/ws?ctrl=CODE` (Phone-as-Controller pairing) are routed to a per-room/per-controller `MetroOpsRelay` Durable Object using the WebSocket Hibernation API.
