# shear — game mechanics design (draft)

Status: draft, December 2026. Decisions taken so far are in
[section 11](#11-decisions), with the ones still open and a recommendation
for each. Multiplayer is described in [section 12](#12-multiplayer-a-science-collaboration).

**Scale.** The game is meant to be large: many campaigns running in
parallel, a shared multiplayer universe, years of play. Its content is the
universe itself (real catalogs of stars and galaxies, real orbits) rather
than hand-made zones, which is what makes that scale reachable for a small
team.

## 1. The game in one paragraph

You wake up on a small icy world at the edge of the solar system with almost
nothing: a body, a little power, a crude eye. Everything you will ever know
about the universe has to come through instruments you build from the ice
and rock under your feet. You start by watching stars drift past as your
world turns, and end by measuring how
dark energy behaves, with the same chain of methods the Dark Energy Survey
uses: calibrated images, source extraction, PSF modelling, metacalibration
shears, photometric redshifts, two-point functions and a blinded likelihood
analysis. The sky is real and the images are physical: every star, galaxy,
point-spread function and noise pattern you see comes from equations, not
art, so the quality of your hardware and your analysis decides what you can
learn.

## 2. Pillars

1. **The sky is real, the images are physical.** Real stars at real
   positions and brightnesses; galaxies drawn from realistic distributions;
   every image made by the chain photons → optics → PSF → detector → noise.
   No hand-painted effects. If something looks wrong, it is because the
   instrument is wrong.
2. **Knowledge is the progression.** You do not unlock tech with points. You
   unlock it by *measuring* something: a parallax, a period-luminosity
   relation, a Hubble diagram, a shear response. A result is only accepted
   when it passes the same validation tests a real analysis would.
3. **Systematics are the enemy, and the gameplay.** The interesting decisions
   are about bias: what you cut, how you model the PSF, how you calibrate
   shears. Mistakes do not stop you; they quietly bias your answer, and the
   game's diagnostics are how you find them.
4. **Quiet, physical exploration** (the Rodina inspiration). Seamless
   movement from walking on regolith to orbit to other bodies, minimal and
   mostly diegetic UI, solitude, a sense of scale. Moving around has
   scientific reasons: resources, observing sites, baselines.
5. **A platform, not a single puzzle.** Analyses are built from reusable
   stages with typed data products, so supernova cosmology, BAO, clusters or
   CMB lensing can be added as new campaigns without new engines.

## 3. Who you are

**Recommendation: a self-assembling probe (a "seed").** It explains the
fiction cleanly: you can survive vacuum, you build by processing regolith,
your limits are power, material and compute rather than air and food, and
"being born on a small world" is literal. It also keeps the game about
science rather than survival. The origin of the seed (who sent it, and why it
cares about dark energy) is a narrative thread revealed late, possibly tied
to the archive of real survey data (section 8).

Your starting body has: one wide-angle "eye" (a camera with a few-centimetre
aperture), a slow fabricator, a small solar panel and a battery, a cold-gas
thruster with very little propellant, and a modest computer. Every one of
those is upgradeable and every upgrade has physical meaning.

## 4. Core loops

### 4.0 What makes it a game and not a list

Following steps in the expected order is not play. So:

- **Goals, not steps.** You are told what is wanted, never how. The game
  checks results, not methods, and there is more than one way.
- **By hand once, then a machine does it.** What you have done with your
  hands you may automate, by building the automaton.
- **Mistakes make stories**, and never end the game: what you can break you
  can put back.
- **Things, not windows.** You work on objects in the world, with the world
  around you.

**Circuits.** The first of these systems is the jetpack's board
(`src/sim/circuit.ts`). Take the pack off (G), kneel at it (E): sensors,
knobs, amplifiers and jets, joined by cables that carry −10 to +10 volts and
glow with it. Hovering is no rule of the game. It is one loop, wired three
times: what the stick asks for, less what the speed sensor has, times fifty,
to the jets. Pull the sensor's cable off and the jets no longer stop you:
every second of thrust stays, and a minute of it is orbit. Nobody says so.
Turn the gain too far and it shakes, as any loop does whose gain outruns its
delay; two parts that feed each other blink. The factory layout is one
button away, and whoever strands themselves in orbit is set down below.

**Tiles (on trial, `?test`).** Your hands are enough to fly with. Tiles are
for where they are not: a place you cannot go. The other side of the board
(V) is a sheet of cells that runs Wireworld (`src/sim/tiles.ts`): pulses go
along copper, one cell a beat. Pads on the left send them in (when it sets
out, by the clock, when you press T), and one that comes to a pad on the
right is an order: a metre that way, or close the claw. Gates let them past
only while there is ground below, a wall ahead, or something in the claw. The
tiles hold the sticks; the circuit on the front still does the flying. Send
the pack off and watch the tiles run as it goes. R calls it back, as often as
you like.

The trial is two blocks of clear ice with a chip at the foot of a shaft too
narrow for you, one of them round a corner. Pulses under way when a gate
shuts still arrive, so a pack overshoots; nobody says why, but the tiles show
it. What the trial has to tell us: do people send it off again and again
because they want to? Only then do tiles go into the game proper.

The same parts are to run other things later: crates, shutters, the
telescope. The board is data in the world (`Pack`), so boards can be shared.

**The opening (planned).** The ship that brought the observatory's camera was
hit on its way down, and its cases lie along its track. Four chips, as the
mosaic has: one near the door, on foot, and at once a first picture, three
quarters black; one on a ledge, by jetpack; one frozen into nitrogen ice by
the wreck, by thinking, and with it the wreck flies again; one on the far
side of the world, by ship. The jetpack is quick and close to the ground; the
ship is heavy and obeys only momentum. Orbit by jetpack stays, for those who
find out how.

### 4.1 The minute-to-minute loop: explore and gather

Walk, hop and fly over your world to find what you need:

| Resource | Where | What it is for |
| --- | --- | --- |
| Water ice (bedrock) | everywhere under the surface; exposed in fresh craters | structures, mirror substrates, mounts |
| Rock and metals | crater central peaks and ejecta of the largest impacts | frames, electronics |
| Nitrogen and methane ices | nitrogen in the lowland plains, methane frost on peaks | propellant, cooling for detectors |
| Tholins (organics) | the dark red equatorial belt | carbon for composites and coatings |
| Rare elements (Si purity, Ge, In…) | rare deposits; later, other bodies | detectors, sensors, filters |
| Power | a radioisotope generator, as on New Horizons (sunlight at 35 AU is 1/1,200 of Earth's) | everything; the budget, not day and night, limits you |

Movement is physical (already implemented): Kepler orbits, real escape speed,
ground contact that keeps momentum. The jetpack answers at once and holds you
where you let go, at any height, because a circuit in it does: see 4.0.

### 4.2 The session loop: observe → process → learn → build

1. **Plan an observation.** Pick a target or field, a filter, an exposure
   time, a time window (your world's rotation and the Sun's position decide
   what is visible and when).
2. **Observe.** Real time or warped time. The instrument produces a raw
   image: bias, dark current, flat-field pattern, cosmic-ray hits, saturated
   stars, tracking smear if your mount is poor.
3. **Process.** Run it through the pipeline stages you have built (section
   7), tuning each and reading its diagnostics.
4. **Learn.** A validated result becomes *knowledge*, which unlocks designs
   (better optics, new detectors, new analyses) and opens new questions.
5. **Build.** Spend material, power and fabrication time on the new designs.
   Better instruments make better data, which makes harder measurements
   possible.

### 4.3 The long loop: campaigns

A campaign is a sequence of measurements towards one landmark result (a
distance ladder, the acceleration of the expansion, the dark-energy
equation of state). Several run at once (section 6): a parallax needs a
long arc of your world's orbit, so it runs in the background while you
work on something else.

## 5. The three scarce things

Astronomy's real currency is **observing time**, and the game should feel
that.

- **Time.** Game time runs with a warp control (Kepler orbits make warping
  exact). Some measurements need long baselines: a parallax needs years
  of your world's orbit (a year of about 205 Earth years at 35 AU; the
  baseline grows by about 1 AU per Earth year), a supernova light
  curve needs weeks, a survey needs many nights. Time is not a timer you
  lose to; it is a budget you plan.
- **Energy.** Solar power, batteries for the night side, heat from
  electronics raising dark current. Cooling a detector costs energy and
  volatiles.
- **Compute and storage.** Image simulations, covariance from mocks,
  likelihood sampling: each costs compute time, which is also built
  hardware. This makes analysis choices (how many mocks, how fine a
  sampler) real trade-offs.

Material is the fourth, but it is the most ordinary one; it should never be
the bottleneck for long.

## 6. Progression: a knowledge graph

Progression is a graph, not a line. Each node is a measurement; its
prerequisites are instruments and earlier knowledge; several campaigns
progress in parallel and feed each other (the photometric redshifts built
for lensing also serve clustering; the distance ladder serves supernovae).
New players get a guided first path; after that the graph is open.

The graph has three broad regions, which also form the default story arc:
the real history of how we learned the universe is accelerating, then the
open question of what is accelerating it. They are described below as
acts, but nothing forces finishing one before starting the next.

### Act I — the sky (stars)

You can see: bright stars, the Sun, planets, the Milky Way, zodiacal light.

- First light: assemble a small telescope and take a first image. Learn
  bias, dark and flat calibration because the raw frame is ugly.
- **Astrometry and photometry**: match your detections to the bright stars
  you can name; calibrate magnitudes. Your first catalog.
- **Parallax**: your world orbits the Sun at about 35 AU, a far bigger
  baseline than Earth's once enough of the orbit has passed (about 1 AU
  per Earth year, 35 AU over a quarter orbit). A star at 100 pc moves
  10 mas per AU of baseline, measurable
  with a 20 cm telescope (Airy FWHM about 0.64″ at 600 nm) once your
  centroiding and astrometric calibration are good. Distances to nearby
  stars unlock the physics of stellar luminosity.
- **Variable stars**: Cepheid period-luminosity relation, calibrated with
  parallaxes. The first rung of the distance ladder. Playable: the 0.9 m
  follows Cepheids by itself while you use the 4 m for something else, and
  the 4 m then finds those of the galaxy IC 1613.

- **Colours**: the mosaic camera and its four filters. A deep field in
  colour, and the distances of thousands of galaxies from their colours
  alone (photometric redshifts), tested on an old spectroscopic survey.
  Playable as True Colours; it opens the way to Acts II and III.

Landmark: *the distance ladder*. Unlocks larger apertures, filters, a
cooled CCD, tracking mounts.

### Act II — the universe (galaxies and expansion)

You can see: galaxies, their colours and sizes, clusters.

- **Spectroscopy**: build a spectrograph; measure redshifts of bright
  galaxies.
- **Hubble's law** from Cepheid distances plus redshifts.
- **Type Ia supernovae**: a time-domain search, light-curve fitting,
  standardisation. The Hubble diagram bends: the expansion is accelerating.

Landmark: *acceleration*. Dark energy enters the game as a named mystery.
Unlocks the survey camera, wide-field optics, multi-band filters, large
storage.

### Act III — dark energy (weak lensing)

It begins with one cluster of galaxies (the campaign What You Cannot See,
playable): the shapes of ten thousand faint galaxies behind it give a map of
its dark matter and its mass, as Tyson, Valdes & Wenk first did in 1990 with
4 m telescopes. Every method of the survey that follows is learned here, on a
signal large enough to see in one field.

Then you build a survey and measure cosmic shear (the campaign The Shape of
Everything, playable): the DES chain, stage by stage (section 7). Prove your
method on one deep field, set the 4 m to photograph up to 755 square degrees
in Fornax by itself, slice the galaxies by distance, correlate them, fit, and
break the seal. It ends with S₈ to 2 to 4 % and Ωₘ to a quarter of its value; let w vary, and it
comes out to ± 0.4. That is what lensing alone can say, here as in reality:
to tell a changing dark energy from Einstein's constant you will need
supernovae and the sound waves of the young universe as well (campaigns to
come), all in the same hidden universe.

**What stands in for what.** The pictures of the survey's thousands of
fields are not made: they would take a browser days. The player's own deep
field is photographed and measured pixel by pixel, and every survey field is
taken to do as well as it did (`src/content/stages/survey-shear.ts` says what
that leaves out). A real player-run facility (section 12) could make them.

The ending is the result. A biased or overconfident answer is a valid,
playable ending (the game tells you after unblinding, the way reality
eventually does). Precision and accuracy both count. In multiplayer this is
a collaboration's result, not one player's (section 12).

## 7. Analysis as gameplay

Each stage is a **workbench**: an in-world terminal showing input data,
method parameters, and diagnostics. The player tunes, runs, and inspects.
The game always knows the truth (it generated the sky), so it can measure the
player's bias, but it only reveals it through the same tests a real team
would use, until unblinding.

| Stage | What the player does | Diagnostics that catch mistakes | Real counterpart |
| --- | --- | --- | --- |
| Detrending | bias, dark and flat frames; cosmic-ray masking | residual patterns, hot pixels, row noise | instrument signature removal |
| Astrometric and photometric calibration | match to reference stars, fit WCS and zero points | residual maps vs position and colour | Gaia-referenced calibration |
| Source extraction | background mesh, detection threshold, deblending | completeness from injected fake sources; false detections from the negated image | SExtractor; Balrog injection |
| Star–galaxy separation | select the stellar locus on a size–magnitude plot | contamination vs depth | DES morphological classifiers |
| PSF model (playable) | choose PSF stars, interpolation order across the field | reserved-star residuals by distance from the axis; later whisker plots, ρ-statistics | PSFEx, PIFF |
| Shape measurement | fit galaxy shapes; noise and model bias appear | shear vs PSF ellipticity (leakage) | ngmix |
| Metacalibration (playable) | shear each image by ±1 %, measure the response R, add the selection response from your cuts | multiplicative bias m and additive c on image simulations with injected shear | Huff & Mandelbaum; Sheldon & Huff; DES Y3 |
| Photometric redshifts | multi-band photometry, tomographic bins, calibrate with your spectroscopic sample | n(z) mean shifts against spec-z; colour outliers | SOMPZ, clustering redshifts |
| Two-point functions (playable) | ξ± per bin pair, angular binning, scale cuts | B-modes (COSEBIs, playable); later PSF cross-correlations | TreeCorr |
| Covariance (now worked out from the best universe, not yet a stage) | jackknife, or mocks at compute cost | covariance convergence, χ² of nulls | mock-based covariances |
| Inference (playable: Λ or w) | model space (ΛCDM, wCDM, w₀wₐ), priors, intrinsic alignments, sampler | posterior predictive checks, parameter-shift tests | CosmoSIS, emulators |
| **Unblinding** (playable) | an irreversible ritual once the null tests pass | the truth | DES blinding procedure |

Design rules for the workbenches:

- **Every parameter is a real one.** No invented knobs.
- **Diagnostics are plots a cosmologist would recognise**, made legible with
  short, in-world annotations and thresholds ("leakage α should be
  consistent with zero").
- **Progress is gated by tests, not by tuning the hidden truth.** A stage
  passes when its validation passes (for example |m| below 1 % on the image
  simulations). Passing tests does not guarantee an unbiased result, just as
  in reality.
- **Shortcuts exist and cost you later.** You can skip the selection
  response or use a low-order PSF model; the final answer will be biased by
  the amount physics says it should be.

### 7.1 Where the analysis happens: control room, data centre, facility

Work is done at places you walk into, never in a window that opens over the
view:

1. **The control room** of the old observatory (done), on the ground floor
   under a 4-metre telescope in its dome, after the Mayall and the Blanco: restore its power at the breaker and sit at a console (E). Its
   two monitors, in the room, drive the telescope (the sky over the dome and
   a finder to point with on the left, the camera, focuser and programmes on
   the right), or do the analysis (your data and the product you pick on the
   left, the stage you run, with its inputs, parameters, diagnostics and
   plots, on the right). Consoles are the only place to do either. Turn between them with ←/→ or a click.
   The other consoles' monitors show your telescope, your objectives, your
   focus curve and your products; the wall screen the image you are
   looking at. The telescope and the dome turn to each target before the exposure, as real ones do.
2. **The data centre** (next): racks you power and cool, which is where
   the heavy stages run (image simulations, covariances from mocks,
   sampling); compute is a built, physical thing (section 5).
3. **The facility** (multiplayer, section 12): the shared machine room,
   persistent, the in-game Perlmutter.

The consoles are always there, slow and small as they are: they need nobody
else's machines.

## 8. The universe: real data, simulated for now

**Decision: the data should be real; it is simulated until the real
pipeline is in place.** "Real" here means real catalogs used as the sky
model, imaged physically through the player's own instruments. Real DES
pixels came from DECam, not from the player's telescope, so they cannot be
the player's images; real catalogs (positions, fluxes, profiles, shapes,
redshifts) can be re-imaged through any instrument the player builds.

The sky is one interface (`SkyModel`: what is in this patch of sky, down to
this depth) with two implementations: a generator (now) and real catalogs
served in HEALPix tiles (later). Everything downstream (image synthesis,
pipeline stages) is the same for both.

What changes when the sky is real:

- Real galaxy shapes already carry our universe's lensing, so a shear
  measurement on re-imaged real galaxies measures the real signal, with
  the player's noise and PSF on top. Image simulations with injected shear
  still validate the method exactly, because they are made by the same
  machinery.
- The final answer becomes our universe's answer. Blinding still works
  inside the game (the workbenches hide the cosmology until unblinding),
  but the published value is known to anyone who reads the literature.
- Simulated universes remain useful: tutorials, image simulations,
  validation, and optional "other universe" modes with a hidden truth.

Sources, roughly in order of need: Gaia (bright to faint stars, about 1.8
billion), the Hipparcos and bright-star catalogs, solar-system ephemerides,
DES and Legacy Surveys galaxy catalogs (photometry, morphology), DES shear
catalogs, spectroscopic redshifts (DESI and others) for calibration. Raw
DECam images can still appear late as an archive to study.

The simulated sky, until then:

- **Bright sky**: real catalogs (Hipparcos or Gaia bright subsets) with
  real colours; Sun and planets from ephemerides seen from your world's
  orbit; Milky Way background from star-count models; zodiacal light.
- **Deep sky**: galaxies drawn from realistic luminosity functions and
  redshift distributions, with Sérsic profiles, colours from template SEDs
  through your real filter curves, and clustering from a lognormal density
  field.
- **Lensing**: a convergence and shear field computed from a lognormal
  realisation with the save's true cosmology, lensing every background
  galaxy.
- **A hidden true cosmology** for the simulated universe
  (`src/sim/sky/structure.ts`), drawn from a
  prior wide enough to include evolving dark energy (current data, DESI BAO
  combined with supernovae including DES-SN5YR, show a mild preference for
  it).

Image formation in the renderer, per pixel: photon rate from the source's
SED × filter × throughput × aperture area; convolution with the PSF
(Airy pattern for your aperture, optical aberrations from your mirror
quality, pointing jitter from your mount and your world's rotation); pixel
response; Poisson noise, read noise, dark current, cosmic rays, saturation
and bleed trails. There is no atmosphere, so no seeing: the PSF is yours,
and so are its systematics.

## 9. The home world as a place

An icy dwarf planet a little smaller than Pluto (decision 11.2). Things that
make it interesting, all from real physics:

- **Rotation** sets day and night, which part of the sky is visible, and the
  thermal cycle. Near the poles part of the sky never sets; near the equator
  you see all of it over a rotation. **Choosing an observatory site** is a
  physical decision.
- **Seasons are extreme**: the spin axis is tilted about 117° to the orbit (like
  Pluto's), so over the long year each pole has decades of daylight and
  decades of night, and where the Sun stands overhead moves far north and
  south. Nitrogen ice migrates with it.
- **Ices lie where physics puts them**: nitrogen ice flows, so it fills basins
  and deep craters to a level, with a flat top and a ragged shore, and covers
  about a tenth of the globe; methane freezes on high peaks and, where there is
  methane, on slopes turned from the Sun; dark red tholins cover an equatorial
  belt; cliffs and fresh craters expose water-ice bedrock. Loose material rests
  at its angle of repose, in aprons at the feet of the mountains.
- **Landing is forgiving**: after a flight the suit grips the ground at
  touchdown and slides to a stop instead of bouncing. An amber ring on the
  ground marks where you will come down, with an arc for the last 10 s.
- **A thin atmosphere**: about 10 Pa of nitrogen in vapour equilibrium with
  the ice at 40 K (ten times Pluto's), with a blue haze that glows towards
  the Sun. Too thin to blur a telescope (seeing is negligible), but it
  scatters a little light, more at low altitudes.
- **Low gravity is a mechanic**: 0.6 m/s², a sixteenth of Earth's. Running
  over a crest lifts you off; escape takes 1.16 km/s, a low orbit 0.82 km/s,
  so orbit is a late milestone for a real vehicle.
- **Hazards**: micrometeorite impacts (damage, but also fresh metal),
  solar particle events (hot pixels and detector damage, a real
  systematic), thermal stress on mirrors (aberrations that vary with time
  of day).
- **Other bodies** (later): transfers to moons and nearby Kuiper-belt objects for rare
  materials and, for some measurements, longer baselines. The Kepler code
  makes transfer orbits and time warp exact; a ship is the late-game
  vehicle, as in Rodina.

## 10. A platform for more analyses

A **campaign** is data, not code:

- a directed graph of stages, each consuming and producing typed data
  products (Image, Catalog, PSFModel, ShapeCatalog, RedshiftDistribution,
  TwoPointVector, Covariance, Posterior);
- the instruments and knowledge it requires;
- the truth it can be scored against;
- the knowledge it grants.

Every result of a stage is a **data product** with a content-derived id and
its provenance (implemented in `src/sim/products.ts`): the id hashes what
the product is and how it was made (kind, stage, stage version and
parameters, input ids, data), not who made it or when. Two players who run
the same stage with the same parameters on the same inputs produce the same
id, which is how the game recognises independent reproduction.

Act I and II measurements (parallax, Cepheids, supernovae) are campaigns too.
Later ones can reuse most stages: galaxy clustering and BAO (spectroscopic
survey), cluster counts, CMB lensing cross-correlations, 3×2pt combining
shear with clustering.

## 11. Decisions

Taken:

- **Real data**, simulated for now (section 8).
- **Campaigns run in parallel** on a knowledge graph (section 6).
- **Multiplayer**, as a science collaboration, in phases (section 12). The
  simulation is already structured for it.
- **Peer-to-peer real-time play, with a player-run facility** that keeps
  the persistent state and is the in-game supercomputer (section 12).
- **A facility can be offline, like NERSC going down**: you keep working on
  your own consoles with whatever you have locally (section 12).
- **A facility runs either as a headless server or launched from the
  browser** (section 12).
- **Large scale**: the universe is the content.
- **One universe per server**: everyone on a server shares the same sky,
  the same bodies and the same truth, and works on the same measurements.
  Different servers may hold different universes. Whether a collaboration
  has its own home world or several share one is still open.
- **The home world is a Pluto-class dwarf planet** (decision 11.2).
- **Art direction: exact data, exaggerated presentation** (decision 11.7).

Still open:

### 11.1 Who is the player?

Options: a self-assembling probe; a stranded human; deliberately
unexplained. **Recommendation: the probe** (section 3). It removes
life-support systems that would compete with the science for attention.

### 11.2 How big is the starting body? (decided)

**A Pluto-class dwarf planet**: radius 1,100 km, density 2,000 kg/m³,
surface gravity 0.61 m/s², escape speed 1.16 km/s, a 9.5-hour day, an
orbit at about 35 AU (`src/sim/home.ts`). Made up, but every number is the
kind New Horizons measured at Pluto.

The options considered, for uniform bodies of about 2,000 kg/m³:

| Body radius | Surface gravity | Escape speed | Feel |
| --- | --- | --- | --- |
| 1 km (first prototype) | 5.6 × 10⁻⁴ m/s² | 1.1 m/s | a jump leaves it; tethers essential |
| 50 km | 2.8 × 10⁻² m/s² | 59 m/s | walkable with care; orbit by jetpack |
| 470 km (Ceres) | 0.28 m/s² | 520 m/s | almost planet-like |
| **1,100 km (chosen)** | **0.61 m/s²** | **1,160 m/s** | **a world: horizons, ranges, plains** |

Why: a world big enough to have landscapes (mountain ranges, ice plains,
craters tens of kilometres wide) and to hold a thin atmosphere for billions
of years (its escape speed is over six times the thermal speed of nitrogen
at 40 K, the Jeans criterion; tested), which gives a sky with a haze and
the colours of Pluto's surface. Walking is ordinary; orbit becomes a
late-game vehicle milestone rather than a jetpack trick. The terrain is
analytic and rendered with a quadtree whose finest vertices are 0.2 m
apart (textures carry on to millimetres), so a large world costs no more memory than a small one.

### 11.3 Time in a shared world

Time warp cannot be per player when players share a world. **Recommendation:**
single-player keeps free warp; a shared facility runs a clock that is always
accelerated (for example one rotation of the world in tens of real minutes), and
long observations are jobs that finish in that clock's time, the way real
observatories schedule them. Parallel campaigns are what keep players busy
while a parallax baseline accumulates.

### 11.4 How hard is the science?

Options: tuned for non-cosmologists, with explanations and sensible defaults
everywhere; tuned for people who know the field, close to real decisions;
or both, with an "analysis rigour" setting that controls which diagnostics
are required and how large the image simulations are. **Recommendation:
both**, defaults first, depth on demand.

### 11.5 Tone

Cozy (failure costs only time and material) or survival (power and damage
can end a run). **Recommendation: cozy with stakes**: no death, but real
setbacks (a damaged detector, a lost night, a drifted orbit) that make
planning matter.

### 11.7 Art direction (decided)

The game looks as the place would look: colours as measured, light in real
units, shadows as black as they are without air. Two looks can be chosen in
the settings, natural (the default) and vivid, the bolder and more saturated
painting the game began with.
**The rule**: the simulation and every data product stay exact; only the
presentation may exaggerate, and only through named factors in
`src/scene/style.ts` (colour saturation, haze brightness and aerial
perspective, glare, the colour grade, the brightness of the night and the
Milky Way as a dark-adapted eye perceives them). In the natural look all but
the last two and a mild grade are 1. Images taken by in-game instruments are
never stylised: they come from the physics alone.

### 11.6 Real facility names

Naming facilities after real machines (Perlmutter, Frontier, Aurora) is a
nice homage, but could read as endorsement by their operators.
**Recommendation:** operators name their own facility; ship with fictional
defaults, and use real names only with permission.

## 12. Multiplayer: a science collaboration

Real cosmology is done by collaborations of hundreds of people (DES has about
400). The game's social structure is that, not a fantasy guild:

| MMO structure | In shear |
| --- | --- |
| Guild | a collaboration, with working groups (instruments, PSF, shear, photo-z, inference) |
| Class or role | specialisation: hardware builder, observer, pipeline expert, theorist |
| Raid | a megaproject: dozens of players building one survey camera, as the DES consortium built DECam |
| World event | a collaboration-wide unblinding |
| Loot and achievements | data products others use and cite; authorship on results |
| Quest review | internal review: other players reproduce a result (same product id) before it is accepted |

### Architecture: peer-to-peer play, a player-run facility

**Decision:** real-time play is peer-to-peer. One player can start a
**facility**: a long-running process that keeps the persistent state and is,
inside the game, the collaboration's computing centre (a supercomputer like
NERSC's Perlmutter, named after Saul Perlmutter, who shared the Nobel prize
for discovering the accelerating expansion). One facility is one server,
and so one universe.

The facility is diegetic. Its real hardware is the in-game supercomputer: a
stronger host machine means more compute for the collaboration. Players
apply for **allocations**, submit jobs to its **queue**, and store data
products on it, as real collaborations do at computing centres.

Who is authoritative for what:

| State | Authority | How it travels |
| --- | --- | --- |
| A player's own movement | that player's client (`stepWorld` on their machine) | peer-to-peer (WebRTC data channels), snapshots only on thrust or landing; coasting players are extrapolated exactly (`src/sim/snapshot.ts`) |
| Things two players touch at once (carrying, docking, shared machines) | the facility, or the player who owns the object | through the facility |
| Inventories, structures, resource deposits, claims | the facility | transactions to the facility, which applies or rejects them |
| Knowledge, campaign progress, accepted results | the facility | as above |
| The world clock | the facility | clients sync to it; world time is a formula of real time, so bodies' rotation and orbits need no messages |
| Data products | content-addressed, so nobody needs to be trusted for integrity | stored on the facility, cached by clients, shared peer-to-peer |
| Static universe data (catalogs, terrain seeds) | none: it is data | CDN or object storage, mirrored by the facility |

The facility also does the plumbing peer-to-peer needs, so nothing else has
to be hosted:

- **Relay, signalling and directory**: carrying player-to-player messages
  (at first), who is online, where, and which peers to connect to. Peers connect only to players nearby (interest management),
  because a full mesh of browser connections stops scaling at around ten
  peers.
- **Relay fallback**, once direct connections exist: about one connection
  in ten cannot go peer-to-peer through home routers and firewalls.
- **Validation**: it runs the same `src/sim` code, so it can check that
  reported movement is physically possible (speeds, propellant) and reject
  impossible transactions. Science results are validated by reproduction:
  other players recomputing the same product id.

**When the facility is down**, it is like NERSC going down: you keep
working at your own consoles with whatever you have locally. Your client keeps
its own copy of what you carry and what you have downloaded (data products,
catalog tiles), runs stages on local compute, and keeps playing with anyone
it can still reach. What only the facility provides waits: shared storage,
the job queue and allocations, and changes to the shared world (deposits,
structures, accepted results). When it returns, local data products sync
without conflicts (they are content-addressed), and changes made to the
world while it was away are sent as transactions it checks and accepts or
rejects. Resource deposits should therefore be deterministic from the
universe seed, so the facility can tell whether a rock really held what a
player says they mined.

**Two ways to run a facility, one codebase:**

1. **Headless server**: a single binary or container (Node, running
   `src/sim`), on a player's own computer, a rented machine or a real
   cluster, behind HTTPS (browsers need a secure context for the features
   the game uses). Like a Minecraft server, and like the nfsu2.xyz server
   below. This is the one for persistent worlds.
2. **Launched from the browser**: the same facility code in a worker, for
   single player (a private facility) and for quick co-op. A browser cannot
   accept incoming connections, so other players reach it peer-to-peer over
   WebRTC, with a small public rendezvous service for the handshake (and a
   TURN relay for the connections that cannot go direct). It lives as long
   as its tab, keeps its world in the browser's storage, and can be moved to
   a headless server at any time because the world is plain data.

**Transport, learning from nfsu2.xyz.** The browser port of *Need for Speed:
Underground 2* runs a large online free roam from one self-hostable server
(its code, [th0mk/nfsu2-web](https://github.com/th0mk/nfsu2-web), was
archived in November 2026; the live site may since differ). Browsers cannot
open UDP sockets, so each holds a single WebSocket to a "virtual LAN switch"
in the server: every player gets a virtual address, and the game's own
player-to-player traffic is relayed through the switch without the server
looking inside. A hub tells each player who is nearest (up to 32 peers,
updated twice a second), and snapshots go player to player through the
switch. The server also serves the page, has no accounts (a keyphrase claims
a name and keeps cloud saves), lets the operator kick and ban, checks race
times against physical limits, and ships as one binary with TLS options
(Caddy, its own certificate, or a Cloudflare Tunnel for hosts behind home
routers).

For shear this suggests: messages are addressed player to player (logically
peer-to-peer), but at first they travel through a relay in the facility,
which works through every router and firewall with no extra services. Direct
WebRTC connections are an optimisation added later, falling back to the
relay. A browser-launched facility is the exception: it has no relay of its
own, so it needs WebRTC from the start.

The world is plain, versioned data (`src/sim/world.ts`), so a facility can
be backed up, moved to another host, or handed to another player.

Remaining requirements on the code:

- **Cross-browser determinism** for anything verified by reproduction:
  pipeline stages that produce data products run in WebAssembly (bit-exact
  across engines), or round their outputs before hashing.
- **SHA-256** ids on the facility; the client hash is fast but not
  cryptographic.
- **Transport and storage behind interfaces**, so in-browser, Node and
  hosted facilities share everything else.

### Phases

1. **Single player** until the "First Light" slice is fun, with the
   facility already a separate module running in the browser.
2. **Co-op**: 2–4 players, one of them hosting the facility from the
   browser (WebRTC) or as a headless server (relay).
3. **Persistent shared universe**: always-on facilities run by the
   community, accounts, collaborations, allocations and queues, a results and
   publications layer.

## 13. What this means for the code

Done so far:

- TypeScript throughout. The simulation (`src/sim/`) is plain data and
  pure functions with no browser dependencies; content (`src/content/`)
  registers itself one file per item. About 95 tests, including contract
  tests every new stage, instrument and campaign must pass.
- World state, ticks, inputs and commands, save files with schema versions
  and migrations; a client runner with interpolation and single-player time
  warp; snapshots with orbit extrapolation; content-addressed data products
  with provenance and QA.
- Astronomy: celestial frames, the home world's heliocentric orbit and
  spin, the Sun from the orbit. Physics in the body's inertial frame, so
  the ground turns under the stars.
- The home world: terrain with craters (size-frequency and depth from
  measured laws), ridged mountain ranges and ices by height and latitude; a
  nitrogen atmosphere from vapour pressure, with a haze from single
  scattering.
- The sky: real stars to V = 8 (HYG), simulated fainter stars to V = 15
  behind one `SkyModel` interface; image synthesis from photons to ADU.
- The First Light slice (section 14), playable in the browser.

Next: see `docs/workstreams.md` for the parallel workstreams, their files and
acceptance criteria.

## 14. First milestone: "First Light" (playable)

What exists:

1. A black sky with the real catalog's stars (correct positions, magnitudes,
   blackbody colours), eye adaptation (about V = 6.5 at night, V = 3 with
   sunlit ground in view), the Sun as the only light, day and night from the
   home world's 9.5-hour rotation; a new player wakes in the morning.
2. An abandoned telescope to find by its distress beacon (signal strength
   and bearing on the HUD): a 4-metre telescope in its dome, long dark.
   Claim it (F), throw the breaker (E) to light the control room and its
   screens, climb to the observing floor to clean its dusty mirror with
   carbon-dioxide snow (C), and find focus by hand (frames at several
   focuser settings, a focus curve at the console). It is the one
   instrument: a prime-focus camera at f/2.95 (1024² CCD, 7.2′ field, 0.42″
   pixels) driven from the control room's consoles: bias, flat,
   dark and science frames, with a horizon limit and a 30° Sun-avoidance
   limit.
3. Raw frames synthesised physically: stars to V = 25 and galaxies to
   i = 25.5, Airy PSF with aberrations and jitter,
   zodiacal background, vignetting and pixel response, dark current and hot
   pixels, cosmic-ray tracks, Poisson noise, saturation with bleeding, read
   noise, bias pattern, 16-bit ADC; the mount's reported pointing is off by
   about half an arcminute.
4. Analysis at the consoles, with six stages: focus curve, master bias, master flat, detrending
   with cosmic-ray rejection, source extraction (matched filter, fake-star
   completeness, false detections from the negative image), and astrometric
   and photometric calibration against a guide-star catalog (V < 20).
5. The First Light campaign: eleven steps checked against the world and the
   player's products, granting the first knowledge.

Checked by the end-to-end tests: every stage passes its own checks on a 30 s
frame, the mount's pointing error is found to a fifth of a pixel (0.08″), the
photometric zero point lies within 0.15 mag of what the optics predict, stars
to V = 20 come out at their magnitudes within 0.1, and the focus curve finds
best focus to within 0.04 mm (stars about 1 % larger than their sharpest).

Next for this slice: resources and fabrication, so the camera is something
you build rather than something you are given; products that survive a
reload; image synthesis off the main thread.
