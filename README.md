# SekiroSlop

A browser-based 3D real-time multiplayer sword-combat arena built with Three.js, React Three Fiber, and Colyseus, featuring timed deflects, posture breaks, 14 combat arts, 4 arenas, mobile touch controls, and a client-side offline mode.

Live demo: [https://sekiroslop-eight.vercel.app/](https://sekiroslop-eight.vercel.app/)

![SekiroSlop 3D sword combat arena](client/public/assets/sekiroslop-hero.jpg)

## The problem

Real-time 3D melee combat in a web browser has tight responsiveness requirements. Sending every movement and swing through a remote server without client prediction makes controls feel sluggish, while trusting the client blindly breaks multiplayer fairness. On top of that, free-tier WebSocket servers sleep when idle, leaving visitors stuck at a loading screen if the backend is offline or waking up.

## The solution

SekiroSlop splits its codebase into a three-workspace TypeScript monorepo (`shared`, `server`, `client`) so arena geometry, collision bounds, and combat timings stay identical across client prediction and server authority:

1. Timed guard and posture mechanics reward parrying incoming strikes within a narrow deflect window, building opponent posture until a stagger opens a riposte.
2. Four playable modes (`Co-op Waves`, `Boss Rush`, `3v3 Team Battle`, and `Mythic FFA`) run across four 3D arenas (`Sunlit Colosseum`, `Moonlit Sakura`, `Aurora Sanctuary`, and `Sunlit Sakura Garden`).
3. Play Offline mode runs a local 30Hz arena simulation in the browser with AI enemies and bots whenever the player wants solo practice or when the multiplayer server is unavailable.
4. Cross-platform input supports desktop pointer-lock mouse-look alongside a mobile landscape 3-finger claw touch HUD with per-button layout customization.

## Technical architecture

SekiroSlop uses a shared-contract monorepo deployed as a static React/Three.js client on Vercel and a Dockerized Node.js/Colyseus WebSocket server on Railway.

```mermaid
flowchart LR
    Client["Browser Client (React + Three.js / R3F)"] -->|"WebSocket + REST (Colyseus / Express)"| Server["Authoritative Game Server (Node.js + Colyseus)"]
    Client -->|"Server offline or solo mode"| Offline["Offline Arena Engine (30Hz Browser Simulation)"]
    Shared["@sekiroslop/shared (Types, Constants, Arena Colliders)"] --> Client
    Shared --> Server
    Shared --> Offline
```

1. `@sekiroslop/shared` holds the single source of truth for combat timings, enemy archetypes, power-ups, wave plans, arena map metadata, and collision clamping (`clampToArena`) used identically on client and server.
2. `@sekiroslop/server` runs an Express HTTP server (`/` and `/health` with security headers, CORS controls, and per-IP rate limiting) alongside a Colyseus `WebSocketTransport` hosting `ColosseumRoom`.
3. `@sekiroslop/client` renders the 3D scene in React Three Fiber, runs immediate local movement/dodge prediction, reconciles against authoritative snapshots, and falls back to `OfflineArenaEngine` when playing offline.

For a file-by-file map of the monorepo, see [Codebase architecture](CODEBASE.md).

## Multiplayer simulation and client prediction

```mermaid
flowchart TD
    Input["Player input (Keyboard, Mouse, or Touch HUD)"] --> Predict["Immediate client prediction (Movement, Jump, Flight, Dodge)"]
    Input -->|"Sequenced input message"| ServerTick["Server 30Hz simulation tick (ColosseumRoom)"]
    ServerTick --> AI["Enemy & 3v3 Bot AI (Steering, Telegraphs, Attacks)"]
    ServerTick --> Combat["CombatEngine (Hit windows, Timed deflects, Posture breaks)"]
    Combat --> Sync["Colyseus schema state sync + Combat events"]
    Sync --> Reconcile["Client reconciliation & VFX / Sound / Hit-stop"]
    Predict --> Reconcile
```

1. The server steps physics, enemy steering, projectile flight, and active melee hit windows at a fixed 30Hz interval (`SERVER_TICK_MS = 33`), validating numeric inputs (`NaN`/`Infinity` guards, sequence monotonicity, cooldowns, and host permissions) on every incoming message.
2. When a player moves or dodges, `LocalPlayerController` applies immediate client prediction at display framerate and reconciles against server position updates using input sequence numbers, skipping mid-dodge corrections so dashes stay smooth.
3. Combat events (`swing`, `deflect`, `block`, `hit`, `stagger`, `kill`, and combat art casts) are broadcast by the server to trigger synchronized slash arcs, sparks, WebAudio sound effects, camera shake, and brief hit-stop.

## Technology stack

| Layer | Technologies | Role in the project |
| --- | --- | --- |
| Monorepo | npm Workspaces, TypeScript | Shares types, combat specs, and arena math across client and server |
| 3D & UI Client | React 19, Three.js, React Three Fiber, `@react-three/drei`, Vite 8 | 3D arena rendering, procedural animations, VFX, HUD, and mobile touch controls |
| Multiplayer & Backend | Node.js, Colyseus 0.18, `@colyseus/schema`, Express 5, `cors` | Authoritative 30Hz rooms, binary delta state sync, room codes, and health endpoints |
| Audio & Input | WebAudio API, Pointer Lock API, Touch Events | Synthesized blade/deflect audio, desktop mouse-look, and customizable mobile claw HUD |
| Deployment & Testing | Vercel, Railway (Docker), `tsx` test suites | Static frontend hosting, containerized WebSocket server, and server unit/e2e tests |

## Engineering decisions and trade-offs

1. Sharing arena colliders and combat constants in `@sekiroslop/shared` prevents drift between client prediction and server hit/movement checks, at the cost of rebuilding `shared` before `client` and `server` builds.
2. Running authoritative hit detection and cooldown enforcement on the Colyseus server prevents client-side stat tampering, while client-side prediction keeps movement responsive over network latency.
3. Implementing a browser-side `OfflineArenaEngine` against the exact same snapshot and event interface used by `useColosseumRoom` lets players enter solo waves, boss rush, 3v3 bots, or FFA immediately even if the remote WebSocket server is sleeping or unreachable.
4. Enforcing input validation (finite-number checks on movement/dodge vectors, cooldown-gated combat art previews, control-character stripping in chat/names, and HTTP rate limiting) protects rooms against malformed payloads and spam.

## My contribution

I designed and built SekiroSlop across all three workspaces:

- Shared combat specifications, 4-arena map registry, and deterministic collider math in `@sekiroslop/shared`.
- Authoritative Colyseus room lifecycle, 30Hz simulation loop, timed deflect/posture-break combat engine, wave/boss-rush progression, 3v3 bot AI, and HTTP/WebSocket input validation in `@sekiroslop/server`.
- Three.js / React Three Fiber 3D scene composition, procedural combat animations, client-side prediction and reconciliation, WebAudio sound engine, mobile 3-finger claw touch HUD, and the browser-side `OfflineArenaEngine` in `@sekiroslop/client`.

Core rendering, WebSocket transport, and state-serialization primitives come from Three.js, React Three Fiber, Colyseus, and Express.

## Running locally

Prerequisites: Node.js 20+ and npm 10+.

```bash
npm install
npm run dev
```

- Client dev server: `http://localhost:5173`
- Colyseus WebSocket server: `ws://localhost:2567` (optional when using **Play Offline** in the lobby)

Build and test commands:

```bash
npm run build
npm run test:server
```

## Links

- Live application: [https://sekiroslop-eight.vercel.app/](https://sekiroslop-eight.vercel.app/)
- Repository: [https://github.com/Ichiroulol/sekiroslop](https://github.com/Ichiroulol/sekiroslop)
