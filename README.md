# shear

A game about being born on an asteroid, building up instruments, and working
all the way from raw images to a measurement of dark energy.

The game design (core loops, progression, how the analysis becomes
gameplay, open decisions) is drafted in [docs/game-design.md](docs/game-design.md).

The current prototype is the asteroid and its first instrument: walk, fly
and orbit on a turning procedural asteroid under the real sky, set up a
camera, take calibration frames and a star field, and run the first
pipeline stages (detrending, source extraction, astrometric and
photometric calibration) on physically simulated images.

Contributing (people or agents): start with [AGENTS.md](AGENTS.md) and
[docs/workstreams.md](docs/workstreams.md).

## Running

The main branch is live at https://otavioalonso.github.io/shear/, put there by
`.github/workflows/pages.yml` on every push to it.

```bash
npm install
npm run dev        # development server; add ?fresh to the URL to ignore the local save,
                   # ?test for the small world where jetpack tiles are tried out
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
| E, F, C | use what is in front of you (at a console: observe, and analyse); claim a telescope; clean its mirror |
| X | change the great telescope's camera, at its foot |
| L | headlamp |
| P | photo mode: time stops, S saves, F and the wheel set the lens |
| [ and ] | time warp ×1, ×10, ×100 (single player) |

The world autosaves in the browser every 10 seconds and when the page is
closed. Raw frames are recomputed from the saved observation jobs after a
reload; derived products are kept only for the session (for now).

## Layout

See [AGENTS.md](AGENTS.md) for the layout, the rules (real physics, pure and
deterministic simulation, plain-data state) and how to add content.

## Data and licences

The bright-star catalog in `public/data/stars/` is derived from the HYG
database and licensed CC BY-SA 4.0; see its README.
Real faint stars in `public/data/gaia/` come from Gaia DR3 (CC BY-SA 3.0
IGO). The Cepheids in `public/data/variables/` come from published tables
read through VizieR (CDS), free for scientific use with citation: ask before
any commercial use. Star and galaxy colours in `src/sim/sky/colours.data.ts`
are derived from published filter curves, spectra and colours, all named in
`tools/data/build_colours.py`.
