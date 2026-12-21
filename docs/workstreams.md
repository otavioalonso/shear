# Workstreams

Work that can proceed in parallel, each with the files it owns, the
contracts it relies on, and how to know it is done. Read `AGENTS.md` first.

A workstream owns its files: two workstreams never edit the same file
except the shared contracts listed in `AGENTS.md`, and changes to those are
coordinated. Content (stages, instruments, campaigns) is one file per item,
so many people can add content at once without conflicts.

Status: First Light (deploy a camera, calibration frames, a star field,
detrending, source extraction, astrometric and photometric calibration) is
playable end to end. Everything below builds on it.

## Sky and data

### S1. Real faint stars (Gaia tiles)
- **Goal:** replace the simulated stars fainter than V = 8 with real ones.
- **Owns:** `tools/data/` (new script), `public/data/gaia/` (tiles),
  `src/sim/sky/tiles.ts` (new), the `SkyModel` factory in `src/sim/sky/model.ts`.
- **Plan:** a build script that downloads Gaia DR3 (G, BP−RP, proper motion,
  parallax) for G < 15 and writes HEALPix tiles (about 10⁷ stars, compact
  binary); a tile loader with caching; V from G and BP−RP with a published
  transformation; keep the synthetic generator for anything deeper.
- **Done when:** `sky.stars(...)` returns real stars to G = 15 where tiles
  are loaded, the First Light end-to-end test still passes, a test checks
  counts and colours in a known field, and the data README states the
  licence (Gaia data: ESA/Gaia/DPAC, CC BY-SA 3.0 IGO).
- **Depends on:** nothing.

### S2. Galaxies and the hidden cosmology
- **Goal:** the deep sky for Act III: galaxies with realistic sizes, shapes,
  colours and redshifts, lensed by a shear field from the universe's hidden
  cosmology.
- **Owns:** `src/sim/sky/galaxies.ts`, `src/sim/cosmology/` (new), a
  `galaxies(q)` method added to `SkyModel` (contract extension).
- **Plan:** luminosity function and n(z); Sérsic profiles with size–magnitude
  relations; intrinsic ellipticities; a lognormal convergence field with the
  power spectrum of the hidden cosmology (w₀, wₐ, Ωₘ, σ₈ drawn per universe);
  render through `optics/synthesize.ts` (profile ⊗ PSF).
- **Done when:** tests check the number counts per magnitude against
  published deep counts, the shear power spectrum of a big patch against
  theory, and that lensing is reproducible per seed.

### S3. Solar system
- **Goal:** planets, the Moon-less sky of the main belt, other asteroids as
  places to go.
- **Owns:** `src/sim/astro/planets.ts`, `src/scene/Planets.tsx`.
- **Plan:** Keplerian elements with secular rates (JPL approximate
  ephemerides) for the planets, rendered with correct brightness and phase.
- **Done when:** positions match JPL's tables to the stated accuracy in a test.

## Instruments and images

### I1. Optics and detector realism
- **Owns:** `src/sim/optics/` (except the `Instrument` contract), new
  filters in `src/sim/sky/photometry.ts`.
- **Plan:** polychromatic PSF integrated over the filter; field-dependent
  aberrations; colour terms (stars of different temperatures through real
  filter curves); dark frames used by the pipeline (a master-dark stage);
  charge-transfer and brighter-fatter effects later.
- **Done when:** each effect has a test against its formula, and the First
  Light test still passes.

### I2. More instruments and upgrades
- **Owns:** `src/content/instruments/` (new files only).
- **Plan:** a sequence from the seed camera to a survey camera (apertures,
  detectors, cooled sensors, filter wheels), each like real hardware.
- **Done when:** contract tests pass; each instrument's limiting magnitude
  in a 30 s exposure is stated in its comment and checked by a test.

### I3. Performance: workers and storage
- **Owns:** `src/ui/jobs.ts`, `src/ui/store-idb.ts` (IndexedDB touches
  browser APIs, so it lives outside `src/sim/`), `src/workers/`.
- **Status:** first pass done. Exposures are read out and stages run in a
  pool of up to two workers (`src/workers/client.ts`); derived products are
  kept in IndexedDB, raw frames are recomputed from their saved jobs. Open:
  the workbench image view still stretches a 1024² frame on the main thread
  (~50 ms); a worker could cache inputs it already holds instead of
  receiving a copy per run (matters for 50-frame stacks).
- **Plan:** run image synthesis and stages in Web Workers (pure functions,
  so they move unchanged); store products in IndexedDB so they survive
  reloads; keep the `ProductStore` interface.
- **Done when:** the frame rate does not drop while an exposure is read out
  or a stage runs, and products survive a reload.

### I4. Deterministic numerics
- **Owns:** `src/sim/math/` (new).
- **Plan:** products verified by other players must be bit-identical across
  browsers; replace transcendental functions in stages with deterministic
  implementations, or round results before hashing, or compile stages to
  WebAssembly.
- **Done when:** a test pins product ids for fixed inputs, and the approach
  is documented in `AGENTS.md`.

## Analysis content

### A1. Act I campaigns: parallax, proper motion, variable stars
- **Owns:** new files in `src/content/stages/` and `src/content/campaigns/`.
- **Plan:** multi-epoch astrometry over the asteroid's year (needs time warp
  for long baselines), a parallax fit, the Cepheid period–luminosity relation.
  Uses real Hipparcos parallaxes and proper motions already in the catalog.
- **Done when:** the campaign completes in a test using simulated epochs, and
  the measured parallaxes match the catalog within their errors.

### A2. Weak-lensing stages
- **Depends on:** S2.
- **Owns:** new files in `src/content/stages/`.
- **Plan:** star–galaxy separation, PSF modelling with ρ-statistics, shape
  measurement, metacalibration (shear responses including selection),
  image simulations to measure m and c, tomographic binning.
- **Done when:** on image simulations with known shear, |m| < 1 % and the
  contract tests pass.

### A3. Two-point statistics and inference
- **Depends on:** A2 (can start on mock catalogs).
- **Plan:** ξ± with a tree code, covariance from mocks, an emulated theory,
  a sampler, blinding and the unblinding step.

## World and play

### W1. Resources and fabrication
- **Owns:** `src/sim/resources/` (new), new command types in `world.ts`
  (contract extension), `src/ui/Inventory.tsx` (new).
- **Plan:** deposits deterministic from the universe seed, mining,
  inventories, building instruments from recipes, power from sunlight.
- **Done when:** the world tests cover mining and building, and a deposit
  cannot be mined twice.

### W2. The facility (multiplayer)
- **Owns:** `server/` (new, Node), `src/net/` (new).
- **Plan:** a headless facility running `src/sim` with the world, a
  WebSocket relay between players, authority over commands, product storage,
  the job queue; then the browser-launched facility over WebRTC.
- **Done when:** two browsers share one world, see each other move, and one
  player's products reach the other.

### W3. Rendering and art
- **Owns:** `src/scene/` (except `Player.tsx`'s simulation calls), new assets.
- **Plan:** regolith materials and normal detail, real terrain shading
  (no ambient light on an airless body: a headlamp for the night side),
  structure models, the Milky Way from star counts, a faint outline of the
  night side in the map view.
- **Done when:** screenshots in a pull request, no change to simulation results.

### W4. Onboarding and UI
- **Owns:** `src/ui/`.
- **Plan:** a first-minute tutorial, explanations behind every diagnostic,
  plots that read like a scientist's notebook, accessibility.

## Open design questions

See `docs/game-design.md` section 11. Two raised by First Light:
- The spawn point is the asteroid's north pole, currently in polar day (the
  Sun 68° up, all the time). Physically right, but the first science
  exposure must point away from the Sun. Choose a spawn latitude, or make
  this a lesson.
- The asteroid's size and gravity (decision 11.2) change walking, orbits and
  where telescopes can be built.
