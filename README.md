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
npm run dev      # development server
npm test         # simulation unit tests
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

## Layout

- `src/sim/` — simulation with no React or rendering (only three.js math
  types), unit-tested with Vitest (`*.test.js`):
  - `asteroid.js`, `terrain.js` — the body: radius, gravitational parameter,
    analytic terrain.
  - `kepler.js` — two-body motion: universal-variable propagation (all
    conics, including straight up and down), orbit shape, path sampling.
  - `player.js` — player physics at a fixed 120 Hz step. Walking and thrust
    are integrated numerically; coasting follows the exact Kepler orbit.
  - `predict.js` — where a coast meets the ground.
  - `orbit.js` — orbital elements for display.
- `src/scene/` — React Three Fiber view: terrain LOD meshes, the first-person
  camera (`Player.jsx`), trajectory markers and map overlays
  (`Trajectory.jsx`), the map camera and the HUD. They read the simulation
  through `game.js` and never own physics state.

Conventions: +Y is the asteroid's north pole; longitude increases eastward,
the direction of right-handed rotation about +Y (from +X towards −Z).
Gravity is inverse-square (point mass). Its strength keeps the prototype's
surface gravity of about 4.8 m/s², far above what a real 1 km rock would have
(about 6e-4 m/s²); see `muFromDensity` in `src/sim/asteroid.js`.
