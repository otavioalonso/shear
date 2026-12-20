# shear — game mechanics design (draft)

Status: first draft, December 2026. Open decisions are collected in
[section 11](#11-decisions-needed), each with a recommendation.

## 1. The game in one paragraph

You wake up on a small asteroid with almost nothing: a body, a little power, a
crude eye. Everything you will ever know about the universe has to come
through instruments you build from the rock under your feet. You start by
watching stars drift past as the asteroid turns, and end by measuring how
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
"being born on an asteroid" is literal. It also keeps the game about
science rather than survival. The origin of the seed (who sent it, and why it
cares about dark energy) is a narrative thread revealed late, possibly tied
to the archive in Act III (section 6).

Your starting body has: one wide-angle "eye" (a camera with a few-centimetre
aperture), a slow fabricator, a small solar panel and a battery, a cold-gas
thruster with very little propellant, and a modest computer. Every one of
those is upgradeable and every upgrade has physical meaning.

## 4. Core loops

### 4.1 The minute-to-minute loop: explore and gather

Walk, hop and fly over the asteroid to find what you need:

| Resource | Where | What it is for |
| --- | --- | --- |
| Silicates (regolith) | everywhere | structures, mirror substrates, mounts |
| Metals (Fe-Ni) | metal-rich patches, impactor fragments | frames, electronics, magnetic anchors |
| Volatiles (water ice) | permanently shadowed craters near the poles | propellant, cooling for detectors |
| Rare elements (Si purity, Ge, In…) | rare deposits; later, other bodies | detectors, sensors, filters |
| Power | sunlight (falls as 1/r² from the Sun) | everything; batteries carry you through night |

Movement is physical (already implemented): Kepler orbits, real escape speed,
ground contact that keeps momentum. Propellant is finite, so leaving the
ground has a cost and getting into orbit is an achievement.

### 4.2 The session loop: observe → process → learn → build

1. **Plan an observation.** Pick a target or field, a filter, an exposure
   time, a time window (the asteroid's rotation and the Sun's position decide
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

### 4.3 The long loop: the campaign

Each act ends in a landmark measurement that changes what you can ask next
(section 6). The final one is a blinded measurement of the dark-energy
equation of state.

## 5. The three scarce things

Astronomy's real currency is **observing time**, and the game should feel
that.

- **Time.** Game time runs with a warp control (Kepler orbits make warping
  exact). Some measurements need long baselines: a parallax needs months
  of the asteroid's year (about 4.4 years at 2.7 AU), a supernova light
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

## 6. Progression: three acts

The arc follows the real history of how we learned the universe is
accelerating, then goes on to the open question of what is accelerating it.

### Act I — the sky (stars)

You can see: bright stars, the Sun, planets, the Milky Way, zodiacal light.

- First light: assemble a small telescope and take a first image. Learn
  bias, dark and flat calibration because the raw frame is ugly.
- **Astrometry and photometry**: match your detections to the bright stars
  you can name; calibrate magnitudes. Your first catalog.
- **Parallax**: the asteroid orbits the Sun at about 2.7 AU, a bigger
  baseline than Earth's. A star at 100 pc moves 27 mas each way, measurable
  with a 20 cm telescope (Airy FWHM about 0.64″ at 600 nm) once your
  centroiding and astrometric calibration are good. Distances to nearby
  stars unlock the physics of stellar luminosity.
- **Variable stars**: Cepheid period-luminosity relation, calibrated with
  your own parallaxes. The first rung of the distance ladder.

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

You build a survey and measure cosmic shear. This is the DES chain, stage by
stage (section 7). It ends with unblinding a constraint on w₀ and wₐ (and
S₈, Ωₘ).

The ending is the result. A biased or overconfident answer is a valid,
playable ending (the game tells you after unblinding, the way reality
eventually does). Precision and accuracy both count.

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
| PSF model | choose PSF stars, interpolation order across the field | whisker plots, reserved-star residuals, ρ-statistics | PSFEx, PIFF |
| Shape measurement | fit galaxy shapes; noise and model bias appear | shear vs PSF ellipticity (leakage) | ngmix |
| Metacalibration | shear each image by ±1 %, measure the response R, add the selection response from your cuts | multiplicative bias m and additive c on image simulations with injected shear | Huff & Mandelbaum; Sheldon & Huff; DES Y3 |
| Photometric redshifts | multi-band photometry, tomographic bins, calibrate with your spectroscopic sample | n(z) mean shifts against spec-z; colour outliers | SOMPZ, clustering redshifts |
| Two-point functions | ξ± per bin pair, angular binning, scale cuts | B-modes, PSF cross-correlations | TreeCorr |
| Covariance | jackknife, or mocks at compute cost | covariance convergence, χ² of nulls | mock-based covariances |
| Inference | model space (ΛCDM, wCDM, w₀wₐ), priors, intrinsic alignments, sampler | posterior predictive checks, parameter-shift tests | CosmoSIS, emulators |
| **Unblinding** | an irreversible ritual once the null tests pass | the truth | DES blinding procedure |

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

## 8. The universe the game simulates

- **Bright sky**: real catalogs (Hipparcos or Gaia bright subsets) with
  real colours; Sun and planets from ephemerides seen from the asteroid's
  orbit; Milky Way background from star-count models; zodiacal light.
- **Deep sky**: galaxies drawn from realistic luminosity functions and
  redshift distributions, with Sérsic profiles, colours from template SEDs
  through your real filter curves, and clustering from a lognormal density
  field.
- **Lensing**: a convergence and shear field computed from a lognormal
  realisation with the save's true cosmology, lensing every background
  galaxy.
- **The truth per save.** **Recommendation:** draw each save's cosmology
  from a prior wide enough to include evolving dark energy (consistent with
  current data, which show a mild preference for it in DESI BAO combined with
  supernovae including DES-SN5YR). "What is dark energy?" is then a real
  question in every playthrough, and blinding is meaningful. See decision
  11.3 for the alternative of using our universe only.

Image formation in the renderer, per pixel: photon rate from the source's
SED × filter × throughput × aperture area; convolution with the PSF
(Airy pattern for your aperture, optical aberrations from your mirror
quality, pointing jitter from your mount and the asteroid's rotation); pixel
response; Poisson noise, read noise, dark current, cosmic rays, saturation
and bleed trails. There is no atmosphere, so no seeing: the PSF is yours,
and so are its systematics.

## 9. The asteroid as a place

Things that make the body itself interesting, all from real physics:

- **Rotation** sets day and night, which part of the sky is visible, and the
  thermal cycle. Near the poles part of the sky never sets; near the equator
  you see all of it over a rotation. **Choosing an observatory site** is a
  physical decision.
- **Shadowed polar craters** keep ice: propellant and coolant, but no sun.
- **Microgravity is a mechanic**, not just a number (see decision 11.2).
  Walking fast enough is orbiting. Anchors, magnetic feet on metal patches,
  and tethers become tools.
- **Hazards**: micrometeorite impacts (damage, but also fresh metal),
  solar particle events (hot pixels and detector damage, a real
  systematic), thermal stress on mirrors (aberrations that vary with time
  of day).
- **Other bodies** (later): transfers to nearby asteroids for rare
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

Act I and II measurements (parallax, Cepheids, supernovae) are campaigns too.
Later ones can reuse most stages: galaxy clustering and BAO (spectroscopic
survey), cluster counts, CMB lensing cross-correlations, 3×2pt combining
shear with clustering.

## 11. Decisions needed

### 11.1 Who is the player?

Options: a self-assembling probe; a stranded human; deliberately
unexplained. **Recommendation: the probe** (section 3). It removes
life-support systems that would compete with the science for attention.

### 11.2 How big is the starting body?

Surface gravity and escape speed for a uniform rock (density about
2,000–2,500 kg/m³; the surface orbit period, about 2 h, depends only on the
density):

| Body radius | Surface gravity | Escape speed | Feel |
| --- | --- | --- | --- |
| 1 km | 5.6 × 10⁻⁴ m/s² | 1.1 m/s | a jump leaves it; tethers essential |
| 10 km | 5.6 × 10⁻³ m/s² | 11 m/s | a hard jump leaves it |
| 25 km | 1.7 × 10⁻² m/s² | 30 m/s | walkable with care; orbit by jetpack |
| 50 km | 3.5 × 10⁻² m/s² | 59 m/s | walkable; close to the current feel |
| 470 km (Ceres) | 0.28 m/s² | 520 m/s | almost planet-like |
| current prototype | 4.8 m/s² | 98 m/s | not physical for its 1 km size |

**Recommendation:** keep physics exact and pick a **body of roughly 25–50 km**
for the start. Movement stays playable, orbit is an achievable milestone,
and microgravity still matters. Use smaller bodies later as places where
getting around is a puzzle. This needs terrain and LOD scaled up (the
current mesh is built for 1 km).

### 11.3 Whose universe?

- **(a) Simulated universe, truth drawn per save** (recommended): replayable,
  blindable, and the final question has a real answer to discover.
- **(b) Our universe only**: the deep sky from real catalogs, the answer
  from real results. More authentic, but the answer is known, it cannot be
  blinded for anyone who reads the literature, and real pixels at survey
  scale do not fit in a browser.
- **(c) Both**: play in a simulated universe; at the end, receive the real
  DES archive (the probe's origin story) and run the analysis you built on
  a sample of real public data, getting our universe's answer. Very strong
  ending, but the most work. Real catalogs would be subsampled and
  pre-binned.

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

## 12. What this means for the code

- `src/sim/` grows: sky model (catalogs, ephemerides), optics and detector
  models, image synthesis (GPU), heliocentric orbit and asteroid rotation
  (a rotating frame for walking), resources and inventory, structures.
- **Pipeline stages run in Web Workers**, on images small enough for a
  browser (a few megapixels per frame, thousands of galaxies), with data
  products stored in IndexedDB.
- **Time warp** is straightforward for coasting (Kepler) and needs care for
  everything else (observations integrate over time; power and thermal
  budgets need event-based updates).
- The **sky background must become black** (no atmosphere) once real stars
  and the Sun are in.
- Saving and loading become necessary as soon as observations take hours of
  game time.

## 13. First milestone: "First Light"

A playable slice that tests the central premise (the view and the data are
the same thing):

1. Black sky with real bright stars (a few thousand, correct positions,
   magnitudes and colours), the Sun as the light source, asteroid rotation
   giving day and night.
2. A small telescope as a placeable object, with aperture, focal length and
   detector parameters.
3. An exposure button: a physically synthesised raw image (Airy PSF,
   pixelisation, Poisson and read noise, bias, flat pattern, cosmic rays).
4. A first workbench: detrending, then source extraction with completeness
   measured by injected fakes.
5. Match detections to the known bright stars; a calibrated catalog is the
   first piece of knowledge.

Then: resources and fabrication, so the telescope is something you build
rather than something you are given.
