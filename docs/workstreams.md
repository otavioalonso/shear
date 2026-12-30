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
- **Done:** galaxies to i = 25.5 with published counts, redshifts, sizes and
  ellipticities (LSST Science Book; Miller et al. 2013), bulge and disc drawn
  through the telescope's blur (`src/sim/optics/galaxy.ts`), and simulated
  stars to V = 25. Their colours in g, r, i, z come from measured spectra of
  six types, redshifted (`colours.data.ts`, built by
  `tools/data/build_colours.py`). Eight deep fields hold an old redshift
  survey (`fields.ts`). Ten real clusters of galaxies with their published
  masses (`clusters.ts`, from Sereno's LC² compilation) bend, stretch and
  magnify everything behind them (`lensing.ts`, NFW halos in
  `cosmology/nfw.ts`).
- **Done (the hidden universe):** every universe has its own Ωm, S8, h, w0,
  wa and intrinsic alignment, from its seed (`sky/structure.ts`). Matter in
  26 lognormal shells shears every galaxy in one patch of 28° × 28° in
  Fornax (`sky/patch.ts`), in the player's own pictures and in the survey
  alike. The theory (`cosmology/power.ts`, `shear.ts`: Eisenstein & Hu,
  halofit, Limber) agrees with CAMB within 3 to 5 % in matter power and 1 to
  3 % in shear power, and the maps with the theory within 2 %.
- **Not yet:** clustering (galaxies do not gather where the matter is), shear
  outside the patch, spiral arms, and the bright named galaxies from a real
  catalog (OpenNGC). Clusters use a fixed H0 = 70, Ωm = 0.3, that of their
  published masses.

### S3. Solar system
- **Goal:** planets (seen from 35 AU, the giants are bright points and the
  inner planets never stray far from the Sun), moons and other Kuiper-belt
  objects as places to go.
- **Owns:** `src/sim/astro/planets.ts`, `src/scene/Planets.tsx`.
- **Plan:** Keplerian elements with secular rates (JPL approximate
  ephemerides) for the planets, rendered with correct brightness and phase.
- **Done when:** positions match JPL's tables to the stated accuracy in a test.

## Instruments and images

### I1. Optics and detector realism
- **Owns:** `src/sim/optics/` (except the `Instrument` contract), new
  filters in `src/sim/sky/photometry.ts`.
- **Done:** g, r, i, z as the SDSS camera measured them, and star and galaxy
  colours in them; several chips and several filters to an instrument
  (`Instrument.chips`, `filters`).
- **Plan:** polychromatic PSF integrated over the filter; field-dependent
  aberrations; star colours that vary at a given B − V (giants, metals: now
  every star is a dwarf on one line); dark frames used by the pipeline (a master-dark stage);
  charge-transfer and brighter-fatter effects later.
- **Done when:** each effect has a test against its formula, and the First
  Light test still passes.

### I2. More instruments and upgrades
- **Owns:** `src/content/instruments/` (new files only).
- **Done:** the 4 m's old camera, the 0.9 m's, and the 4 m's mosaic.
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
  the console's image view still stretches a 1024² frame on the main thread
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
- **Done:** the parallax campaign, with the 4-metre telescope from the home
  world. Precise windowed centroids and star–galaxy separation
  (`astrometry`, SPREAD_MODEL), a five-parameter fit against the background
  stars, whose own proper motions are solved for too (`parallax`), and
  skipping ahead in time while everyone rests (the `wait` command, Z).
  Targets: 18 faint dwarfs within 7.1 pc with Gaia astrometry
  (`tools/data/build_nearby_stars.py`). Eight epochs over eight years (8.6
  AU of the orbit) give DX Cancri's parallax as 295 ± 8 mas in the test;
  Gaia has 279.
- **Done (variable stars):** the `standard-candles` campaign, beside whatever
  the 4 m does. The 0.9 m runs a programme (`src/sim/programme.ts`: many
  stars, many visits, unevenly spaced so that periods have no aliases); its
  frames are reduced by themselves (`src/content/reduce.ts`). Stages:
  `light-curve` (ensemble photometry), `period` (a trimmed Fourier fit on
  trial periods), `period-luminosity` (Gaia parallaxes, in the space of
  parallax so that faint stars do not bias it), `galaxy-distance` (IC 1613,
  with the 4 m). Real Cepheids (`public/data/variables`). Tested against the
  published relation and distance. The photometry this needed (deblending,
  fractional aperture pixels, a sky level without rounding) holds constant
  stars to 3–5 mmag.
- **Next:** proper motions; telling the player which targets the orbit bends
  across (it bends towards the Sun, so stars far from that line show most).
- **Plan:** multi-epoch astrometry over an arc of the orbit (needs time warp
  for long baselines), a parallax fit. Uses the real parallaxes and proper motions in the catalog.
- **Done when:** the campaign completes in a test using simulated epochs, and
  the measured parallaxes match the catalog within their errors.

### A3. Colours and photometric redshifts
- **Done:** the True Colours campaign (`true-colours.ts`): `colour-image`
  (Lupton et al. 2004), `colours` (matched catalog, checked on the stellar
  locus) and `photo-z` (template fitting with a magnitude prior: Benítez
  2000), tested against the true redshifts: scatter about 0.06 (1 + z) at
  i < 23, with 14 % failures.
- **Next:** more templates than nature's (the sky's galaxies are made of the
  same six spectra that the fit uses, so its errors are only noise and
  confusion; real surveys are limited by templates that do not match);
  self-calibrating the zero points on the locus; stacked exposures.

### A2. Weak-lensing stages
- **Depends on:** S2.
- **Owns:** new files in `src/content/stages/`.
- **Done:** the campaign What You Cannot See (`dark-matter.ts`): `psf-model`
  (a polynomial over the field for every Fourier mode, checked on reserved
  stars), `galaxy-shapes` (metacalibration with shape and selection
  response, `src/sim/pipeline/shapes.ts`, over several exposures at once),
  `shear-test` (image simulations, `shearsim.ts`) and `dark-matter-map`
  (Kaiser–Squires map, NFW fit, 45° test). Exposures in r and i keep
  cut-outs of their sources for this. Measured: m between −1 and +0.4 % on isolated
  galaxies in 300 s exposures; 3 ± 2 % with the crowding of the whole
  simulated sky; the masses of three clusters within 1.4σ of the true ones,
  with errors of 20 to 40 %.
- **Next:** neighbours modelled and subtracted instead of dropped, ρ-statistics
  and leakage tests for many fields, detection inside
  metacalibration (Sheldon et al. 2020), which should take out what crowding
  leaves.
- **Done when:** on image simulations with known shear, |m| < 1 % and the
  contract tests pass.

### A3. Two-point statistics and inference
- **Done:** the campaign The Shape of Everything (`cosmic-shear.ts`):
  `redshift-slices` (tomography, calibrated on spectra), `survey-shear`
  (every field of the survey, taken to do as well as the deep field did),
  `shear-correlations` (ξ± by Fourier transform, B-modes by COSEBIs:
  `src/sim/pipeline/correlations.ts`), `cosmology-fit` (sealed; a new theory
  for every step, `pipeline/sampler.ts`) and `unblinding`. Checked on
  simulated surveys of 760 square degrees: χ² of the correlations about
  theory 131.5 for 130 (120 surveys of one universe); S8 off by 0.96 of its own error, r.m.s.,
  over 32 universes with w = −1; errors 2 to 4 % in S8, by the recipe. Two
  things to know: the mean of the posterior lies a third of its error below
  the best fit (a projection effect; the unblinding shows both), and a fit
  with Λ in a universe of w = −0.65 puts S8 two errors low with no misfit to show for it.
- **Next:** survey fields that differ (depth, star images, stars in the way)
  and what that does to the B-modes; the player's own choice of covariance; w0 and wa together with supernovae and
  sound waves; galaxy clustering (3×2 point); a facility that makes the
  survey's pictures for real.

## World and play

### W1. Resources and fabrication
- **Owns:** `src/sim/resources/` (new), new command types in `world.ts`
  (contract extension), `src/ui/Inventory.tsx` (new).
- **Plan:** deposits deterministic from the universe seed, mining,
  inventories, building instruments from recipes, power from sunlight.
- **Done when:** the world tests cover mining and building, and a deposit
  cannot be mined twice.

### W8. Circuits and the jetpack (first test built)
- **Owns:** `src/sim/circuit.ts`, `src/sim/pack.ts`, `src/scene/Pack.tsx`,
  `src/scene/boardLayout.ts`; for the tiles `src/sim/tiles.ts`,
  `src/sim/lone-pack.ts`, `src/sim/ice-shaft.ts`, `src/scene/tileSheet.ts`,
  `src/ui/TileTest.tsx`.
- **Built:** the engine (thirteen kinds of part), a jetpack that flies by
  nothing but its board, and the board itself, worked on by hand.
- **On trial:** tiles that give a jetpack its orders when it is off on its
  own. `npm run dev`, then `?test`: a small world apart, saved apart
  (`&fresh` begins it again).
- **Next, if it is fun:** the four-chip opening and the ship
  (`docs/game-design.md`, 4.0), and boards in other things. Add a kind of
  part to `PARTS` and `stepBoard`; the board draws whatever is in `PARTS`
  and in `SPARES`.
- **Left out:** the noise and offset of real amplifiers, and the current a
  cable carries. Propellant is not counted yet (W1). A pack on its own has
  no friction and does not turn, and its feelers miss boulders.

### W2. The facility (multiplayer)
- **Owns:** `server/` (new, Node), `src/net/` (new).
- **Plan:** a headless facility running `src/sim` with the world, a
  WebSocket relay between players, authority over commands, product storage,
  the job queue; then the browser-launched facility over WebRTC.
- **Done when:** two browsers share one world, see each other move, and one
  player's products reach the other.

### W3. Rendering and art
- **Owns:** `src/scene/` (except `Player.tsx`'s simulation calls), new assets.
- **Done:** craters in the terrain (`src/sim/craters.ts`: power-law sizes,
  simple-crater profiles, size-dependent degradation, fresh bright
  material); smooth analytic normals and albedo vertex colours; lunar-Lambert
  regolith shading with fine relief near the viewer (`src/scene/regolith.ts`);
  black shadows around the player; eye adaptation at night; a headlamp (L).
- **Done (home world):** a Pluto-class dwarf planet (`src/sim/home.ts`):
  ridged mountain ranges, complex craters above 10 km, ices by height and
  latitude (`compositionAt`), a nitrogen atmosphere from vapour pressure
  (`src/sim/atmosphere.ts`) and its blue haze glow (`src/scene/Haze.tsx`,
  single scattering). Planet-scale rendering: chunk-local vertices (exact far
  from the body's centre), a periodic detail noise anchored near the camera,
  noise filtered to each chunk's vertex spacing, chunks built nearest first
  and swapped region by region so the ground never has holes
  (`displaySet`). Art direction in `src/scene/style.ts` (presentation only).
  A new player wakes in the morning (`morningSite`).
- **Done (the ground at the scale of a walk):** block mountains, craters from
  4 m, hummocks (`src/sim/relief.ts`); solid boulders (`src/sim/boulders.ts`,
  the measured D^-2.5 law) and small rocks in the same shapes; ground
  textures made in the browser (`src/scene/groundTextures.ts`): soil, stones,
  broken and pitted ice, frost on slopes turned from the Sun; the opposition
  surge; your footprints.
- **Done (ices, weathering, close-up depth):** nitrogen ice filled to a level
  (`iceLevelAt`, schema 8), bedrock judged from slopes over 24 m. The
  textures are laid in randomly shifted patches so they do not repeat
  (`patchOf` in `regolith.ts`); loose grit is settled to its angle of repose
  (`settle` in `groundTextures.ts`); on high and ultra the line of sight is
  followed into a map of heights within 24 m, with small shadows
  (`reliefSteps` in `settings.ts`). A stone's outline against what lies
  behind the mesh is still flat.
- **Next:** a Sputnik-Planitia-like nitrogen basin as a landmark; structure
  models; the Milky Way from star counts; a faint outline of the night side
  in the map view.
- **Done when:** screenshots in a pull request, no change to simulation results.

### W7. Look and feel
- **Done (the renderer, `src/scene/render/`):** its own lighting in place of
  three.js's (`lit.ts`): the Sun, only the lamps that are on and in the same
  space, light bounced off the ground, under the dome (an integrating sphere)
  and round the control room (a small radiosity solution, `roomLight.ts`,
  worked out in a worker and tested against the sphere's formula),
  reflections, haze. Shadows out to 40 km in one atlas, redrawn only when
  something has moved (`shadows.ts`). Ambient occlusion, temporal
  anti-aliasing and upscaling, glare, AgX, grain (`pipeline.ts`, `passes.ts`).
  The resolution follows the frame rate (`governor.ts`). The great mirror
  reflects the dome above it (`mirror.ts`); buildings are weathered
  (`weather.ts`). Photo mode (P): a still averaged over many frames, with a
  real lens's depth of field.
- **Done (speed):** static parts of buildings are joined by material
  (`mergeStatic.ts`); the ground is drawn outside React from meshes that are
  used again (`groundMeshes.ts`).
- **Done:**
  The Milky Way from a smooth Galaxy model with dust
  (`src/sim/sky/milkyway.ts`, calibrated to Pioneer 10: 23.3 mag/arcsec² at
  the poles, tested; drawn in perceived units, `src/scene/MilkyWay.tsx`).
  Aerial perspective from the haze model, mid-scale ground patchiness,
  small rocks with a measured size distribution (`src/scene/Rocks.tsx`).
  A title screen, a pause menu (Esc) with graphics settings
  (`src/scene/settings.ts`), bundled fonts, a crosshair, UI motion. Every
  exaggeration is a named factor in `src/scene/style.ts`.
- **Done (terrain in workers):** chunks are built by a pool of workers
  (`src/scene/chunkPool.ts`, `terrain.worker.ts`), nearest first, and only
  handed to the GPU by the main thread, which builds them itself where there
  are no workers.
- **Next:** a measurement on real graphics cards, weak ones above all; sound.

### W4. Interface
- **Owns:** `src/ui/`.
- **Done:** a first redesign (`src/ui/theme.css`): warm glass cards, one
  accent; a compass across the top with the beacon on it; a small
  position card, flight data only in flight; objectives as the current step
  with progress (J for all); controls behind H.
- **Done:** all observing is at the consoles (`src/ui/TelescopePanel.tsx`,
  `src/ui/SkyChart.tsx`; state in `src/ui/observing.ts`), and so is all analysis
  (`src/ui/AnalysisPanels.tsx`): no dialogs over the view.
- **Plan:** more of the redesign (the consoles' layout); a first-minute tutorial; explanations behind every
  diagnostic; plots that read like a scientist's notebook; accessibility.
  The image view's ~100 ms redraw (I3's report) belongs here too.

### W6. The observatory
- **Done:** a 4-metre-class observatory after the Mayall and the Blanco, as
  plain data in the world (`src/sim/observatory.ts`): a round tower on a
  foundation, the control room on the ground floor round the telescope's own
  pier, stairs to the observing floor, a catwalk, a dome with an open slit.
  Everything you can walk into is solid (`src/sim/solids.ts`: boxes, arcs of
  wall and floor, a dome with its slit; checked against brute-force
  geometry), and you can fly in through the slit. On stairs you keep your
  feet in spite of the low gravity (`keepFooting` in `player.ts`).
- **Done (pointing):** the mount's polar axis is on this world's pole. For a
  science frame the telescope and dome first turn to the target at 2° a
  second (`Job.slew`; the exposure starts when they are there), then follow
  it: `src/sim/mount.ts`, a pure function of the exposures and the time.
- **Done (view):** `src/scene/Building.tsx`, `Dome.tsx`, `BigTelescope.tsx`
  (horseshoe mount, Serrurier truss, f/2.7 mirror, prime-focus cage),
  physical light levels, work lights under the dome that go out for each
  exposure. Consoles with the workbench on their monitors (`seat.ts`).
- **Done (one telescope):** the small cameras are gone (schema 4). The
  4-metre mirror and its prime-focus camera
  (`src/content/instruments/prime-focus.ts`: f/2.95, 0.42″ pixels, 7.2′
  field, V = 24.5 at 5σ in 30 s) take every picture, from First Light to
  parallax. Its dusty mirror is cleaned with carbon-dioxide snow.
- **Done (the 0.9 m):** a second telescope in its own small dome 62 m away
  (schema 5), as smaller domes stand by the 4 m at Kitt Peak and Cerro
  Tololo: a Cassegrain camera (`cassegrain-09.ts`: f/7.5, 0.73″ pixels, 12.5′
  field) for the stars too bright for the big mirror. Locked until First
  Light is done (`Structure.requires`).
- **Done (the mosaic camera):** in a crate on the observing floor (schema 6,
  `Structure.cameras`), swapped with the old camera by hand (X). Four 2048²
  CCDs behind g, r, i, z filters, 29′ across, like the Big Throughput Camera
  that Bernstein and Tyson built for the Blanco. One command exposes in
  several filters, one job each; each exposure is split in three to reject
  cosmic rays, which are many here. Its own data system
  (`src/content/mosaic.ts`, in the workers) reduces every frame with the
  First Light stages; raw frames, 17 million pixels each, are not kept. An
  exposure takes about a minute of one core, a calibration set half that.
- **Done (the survey):** the mosaic camera tiles up to 57 × 57 fields by
  itself (`src/sim/survey.ts`, schema 9, `World.surveys`), the field that sets
  first always first; stop it and go on as you like. One record in the world,
  not thousands of jobs.
- **Next:** Reflections in the mirror. Closing the dome; a lift; the data centre (racks that need power and
  cooling, where heavy stages run); more building plans, from content files.

### A0. Hands-on calibration
- **Goal:** make the analysis hands-on without losing rigour. Automation is
  earned: each step is first done by hand, and the automatic stage unlocks
  after a few good manual solutions.
- **Done (plate solving):** the `plate-solve` stage takes your pairs (a new
  `pairs` parameter type) and fits a linear or quadratic plate solution,
  scored by its scatter, by leave-one-out prediction (overfitting shows),
  and by other known stars it confirms; tested against the true pointing
  (to 5″), overfitting, a wrong pair and too few pairs. The chart tool
  (`src/ui/PlateChart.tsx`) on the console's left monitor:
  drag and turn the chart, click star then detection, live whiskers and
  scores; the right monitor lists the pairs. First Light's last step must be
  solved by hand; it grants `plate-solving`, which unlocks the automatic
  stage (`Stage.requires`, a contract extension).
- **Next:** chart scale (other instruments), photometry by hand on an
  instrumental-versus-catalog plot, the mount's pointing model from solved
  fields, a personal star atlas; check knowledge in the facility, not only
  in the client.
- **Plate solving by hand:** drag, rotate and scale the known star chart
  over your image to find the field (star-hopping; a lost-in-space puzzle
  when the mount is far off); click detection–catalog pairs; the solution is
  fitted live with residual whiskers; reject outliers; choose the model
  (linear or with distortion); held-out stars score the fit, so overfitting
  costs. Photometry the same way, on an instrumental-versus-catalog plot.
- **Consequences:** solved fields build the mount's pointing model (as at
  real observatories), so it points better; better astrometry makes later
  parallaxes more precise. A personal star atlas fills in.

### W5. The abandoned telescope
- **Done:** the derelict (`src/sim/derelict.ts`), placed from the universe
  seed on the highest ground within 400 m of a spot 1.2–2 km from where the
  player wakes; its distress beacon (5 W at 406 MHz: Friis free-space loss
  plus knife-edge diffraction over the worst ridge, ITU-R P.526) shown as
  signal strength and bearing on the HUD; `claim`, `clean` and `focus`
  commands from within 15 m; dust that blocks its share of the aperture and
  a slipped focuser whose blur follows geometric optics
  (`src/sim/optics/condition.ts`), both recorded in each job so images stay
  reproducible; the `focus-curve` stage (moments of bright stars in raw
  frames, a parabola in FWHM², the minimum and its error), tested against
  the truth to a few micrometres. First Light starts from it (find, clean,
  focus).
- **Next:** a specular glint from its optics, to spot it from afar; more
  of its state (a misaligned mount that A0's pointing model fixes, a
  degraded detector); the story of who left it; in a shared world, one
  derelict per player or a race to claim it (W2).

## Open design questions

See `docs/game-design.md` section 11. Raised by the move to the home world:
- Power: sunlight at 35 AU is 1/1,200 of Earth's, so the starting power is a
  radioisotope generator (as on New Horizons). How much, and what it costs
  to add more, is a W1 question.
- Seasons: the axis is tilted 117°, so over the long year the latitude
  where the Sun is overhead moves far north and south. Single-player time
  warp crosses decades quickly; a shared facility's clock must not.
