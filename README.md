# shear

A game about being born on an asteroid, building up instruments, and working
all the way from raw images to a measurement of dark energy.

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

## Layout

- `src/sim/` — simulation with no React or rendering (only three.js math
  types): the asteroid and its terrain function, player physics at a fixed
  120 Hz step, trajectory prediction and orbital elements. Unit-tested with
  Vitest (`*.test.js`).
- `src/scene/` — React Three Fiber view: terrain LOD meshes, the player camera
  and prediction markers, the HUD. It reads the simulation and never owns
  physics state.

Conventions: +Y is the asteroid's north pole; longitude increases eastward,
the direction of right-handed rotation about +Y (from +X towards −Z).
Gravity is currently a constant-magnitude radial field.
