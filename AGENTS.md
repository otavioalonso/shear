# Working on shear

Instructions for anyone, human or agent, adding to this repository. Read
`docs/game-design.md` for what the game is, and `docs/workstreams.md` for the
work that is open and who owns which files.

## The rules that matter most

1. **Physics and data are real.** Every visual or measured effect comes from
   an equation or a real catalog, with units, and a comment saying which. No
   hand-tuned fudge factors; if a simplification is needed, say so in the
   comment (what is left out and how large it is).
2. **The simulation is pure.** Code in `src/sim/` and `src/content/` has no
   React, no rendering, no DOM, no network, no clocks, and no `Math.random`.
   Randomness comes from seeded generators (`src/sim/random.ts`), seeded from
   the universe, a job id or a stage run. The same inputs must give the same
   outputs: that is what lets players reproduce each other's results and a
   facility verify them.
3. **State is plain data.** The world (`src/sim/world.ts`) is JSON. Change its
   shape only with a schema bump and a migration in `MIGRATIONS`, plus a test
   that loads the old shape.
4. **Content registers itself.** Add a file; never edit a shared list. See
   "Adding content" below.
5. **Tests prove the physics.** A new effect comes with a test that checks it
   against a known value (a formula, a published number, the hidden truth of
   a simulation), not just that the code runs.
6. **Style is presentation only.** The view may exaggerate (saturated
   colour, brighter haze, bigger glare) only through named factors in
   `src/scene/style.ts`. Nothing in `src/sim/` or `src/content/` reads it,
   and images taken by in-game instruments are never stylised.
7. **Light goes through `src/scene/render/`.** There are no three.js lights:
   lamps are added with `addLamp` (candela, and the space they shine in),
   standard materials are lit by `render/lit.ts`, and what casts shadows and
   then moves calls `renderer.shadowsChanged`. A material with its own
   `onBeforeCompile` calls `patchLit` first.

## Commands

```bash
npm install
npm run dev         # http://localhost:5173, ?fresh to ignore the browser save
npm test            # Vitest: unit, contract and end-to-end tests
npm run typecheck
npm run lint
npm run build       # typecheck, then production build
```

All four of test, typecheck, lint and build must pass before you push; CI
runs them on every push and pull request.

## Layout

```
src/sim/            the simulation (pure TypeScript, three.js maths types only)
  astro/            constants, time, celestial frames, heliocentric orbits, the Sun
  sky/              sky model (real catalog + simulated stars), photometry, projection
  optics/           instruments, PSF, image synthesis
  pipeline/         stage contract, image ops, product store, observation products
  progress/         campaign contract
  world.ts          world state, commands, serialisation
  player.ts kepler.ts predict.ts orbit.ts body.ts terrain.ts ...
src/content/        game content, one item per file, registered automatically
  stages/           analysis stages (+ <id>.example.ts for the contract tests)
  instruments/      cameras and telescopes
  campaigns/        campaigns (sequences of measurements)
  products.ts       product kinds and their data shapes
  registry.ts       collects the folders above
src/scene/          React Three Fiber view (reads the world, never owns state)
  render/           lighting, shadows and the image pipeline (see docs/workstreams.md, W7)
src/ui/             overlays: the consoles' screens, menus, objectives; IndexedDB product store
src/workers/        pipeline workers: exposures and stages off the main thread
src/testing/        test fixtures (catalog loader, First Light data set)
public/data/        shipped data (see each folder's README for licences)
tools/data/         scripts that build public/data from upstream sources
docs/               design and workstreams
```

Dependencies point one way: `scene` and `ui` → `content` → `sim`. Nothing in
`sim` imports from `content`, `scene` or `ui`.

## Adding content

### A pipeline stage

1. Create `src/content/stages/<id>.ts` exporting `stage: Stage`
   (`src/sim/pipeline/stage.ts`). Give it a kebab-case `id`, a `version`
   (bump it whenever the algorithm changes: it is part of every product id),
   a player-facing `description`, typed `inputs` (product kinds, counts,
   `accepts` filters), `params` with physical units, defaults and ranges, and
   `outputKinds`.
2. `run(inputs, params, ctx)` must be deterministic. Use `ctx.random` for
   randomness, `ctx.sky` for the sky, `ctx.instrument(id)` for instruments.
   Return outputs, diagnostics a pipeline scientist would look at, and
   `passed`: the validation that gates progress. Stages run in a Web Worker
   and products are saved in IndexedDB, so output data must be plain data:
   numbers, strings, arrays, objects and typed arrays; no functions or class
   instances.
3. Create `src/content/stages/<id>.example.ts` exporting `example()`, which
   returns valid inputs (build them from `src/testing/fixtures.ts`, extending
   the fixtures if needed). `src/content/contracts.test.ts` then checks your
   stage's shape and determinism automatically.
4. Add a test of what the stage measures against the truth (see
   `src/content/first-light.test.ts`).
5. New product kind? Add it to `KIND` and describe its data shape in
   `src/content/products.ts`. Changing an existing shape is a contract change:
   coordinate it (see below).

### An instrument

Create `src/content/instruments/<id>.ts` exporting `instrument: Instrument`
(`src/sim/optics/instrument.ts`), with real-world parameters and a comment on
what real hardware it resembles. The contract test checks physical sanity.

### A campaign

Create `src/content/campaigns/<id>.ts` exporting `campaign: Campaign`
(`src/sim/progress/campaign.ts`). Steps are predicates over the world and
the player's data products, never over hidden truth. Whatever it `requires`
must be granted by another campaign.

### Data

Real data goes in `public/data/<name>/` with a README stating source, licence
and how it was built, and the build script in `tools/data/`. Check the licence
allows redistribution before adding anything. Large data (over a few MB) is
served as tiles, not committed whole.

## Contracts: change with care

These files are shared by many workstreams. Extending them (a new optional
field, a new command type) is fine; changing or removing anything needs
every user updated in the same change, and a note in the pull request:

- `src/sim/world.ts` (state shape, commands, schema)
- `src/sim/pipeline/stage.ts`, `src/sim/products.ts`, `src/sim/pipeline/store.ts`
- `src/sim/sky/model.ts` (`SkyModel`), `src/sim/optics/instrument.ts`
- `src/sim/progress/campaign.ts`, `src/content/products.ts`

## Conventions

- TypeScript, strict. SI units unless the name or a comment says otherwise
  (astronomy keeps its own: degrees for RA/Dec in requests, arcseconds for
  pixel scales, magnitudes, AU, Julian dates).
- Frames: the scene and physics use a body's inertial frame (+Y spin pole);
  terrain, longitudes and structures use the body-fixed frame. See
  `src/sim/body.ts` and `src/sim/astro/frames.ts`.
- Comments explain the physics and the why, in plain sentences; cite the
  formula or source.
- Player-facing text is short, concrete and in-world.
- One concern per pull request; keep it reviewable.
