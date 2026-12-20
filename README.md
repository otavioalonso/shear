# shear

A game about being born on an asteroid, building up instruments, and working
all the way from raw images to a measurement of dark energy.

The game design (core loops, progression, how the analysis becomes
gameplay, open decisions) is drafted in [docs/game-design.md](docs/game-design.md).

The current prototype is the asteroid itself: a procedural body you can walk
on, jetpack off and put into orbit, with live orbital telemetry.

## Running

```bash
npm install
npm run dev        # development server; add ?fresh to the URL to ignore the local save
npm test           # simulation unit tests
npm run typecheck
npm run lint
npm run build
```

## Controls

| Input | Action |
| --- | --- |
| Click | capture the mouse for looking around |
| Mouse / arrow keys | look |
| W A S D | walk on the ground; lateral thrust in the air |
| Space | jetpack |
| M | toggle the map view (drag to rotate, scroll to zoom) |

The world autosaves in the browser every 10 seconds and when the page is
closed.

## Layout

TypeScript throughout.

- `src/sim/` — the simulation: plain-data state and pure functions, no
  browser or rendering dependencies, so the same code can run on a server.
  Unit-tested with Vitest (`*.test.ts`).
  - `world.ts` — `WorldState` (bodies, players, tick), `stepWorld(world,
    inputs)`, versioned serialisation for saves and the network.
  - `player.ts` — player physics at a fixed 120 Hz tick, input
    sanitising. Walking and thrust are integrated numerically; coasting
    follows the exact Kepler orbit.
  - `runner.ts` — drives a world from a render loop, with interpolation.
  - `snapshot.ts` — what a server would send about a player; exact
    extrapolation of coasting players.
  - `body.ts`, `asteroid.ts`, `terrain.ts` — bodies as plain parameters,
    analytic terrain built from them.
  - `kepler.ts` — two-body motion: universal-variable propagation (all
    conics, including straight up and down), orbit shape, path sampling.
  - `predict.ts` — where a coast meets the ground.
  - `orbit.ts` — orbital elements for display.
  - `products.ts`, `hash.ts` — data products with content ids and
    provenance.
- `src/scene/` — React Three Fiber view: terrain LOD meshes, the local
  player's client (`Player.tsx`: input, camera, prediction, HUD,
  autosave), trajectory markers and map overlays, the map camera. Views
  read the world and never own simulation state.

Conventions: +Y is the asteroid's north pole; longitude increases eastward,
the direction of right-handed rotation about +Y (from +X towards −Z).
Gravity is inverse-square (point mass). Its strength keeps the prototype's
surface gravity of about 4.8 m/s², far above what a real 1 km rock would have
(about 6e-4 m/s²); see `muFromDensity` in `src/sim/body.ts`.
