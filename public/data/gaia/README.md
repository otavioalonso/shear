# Gaia DR3 star tiles

Real stars fainter than the bright catalog (`public/data/stars`, V < 8), down
to Gaia G = 15, cut into HEALPix tiles (order 5, nested, 12 288 tiles of
3.36 deg² over the sky). The game shows these where it has them and
simulates the faint sky elsewhere (`src/sim/sky/model.ts`).

## Source and licence

Gaia DR3 `gaia_source`: Gaia Collaboration, Vallenari et al. 2023, A&A 674,
A1. Read from the HATS (HEALPix-partitioned Parquet) copy that STScI/MAST
publishes in the public AWS bucket `stpubdata`:
https://stpubdata.s3.amazonaws.com/gaia/gaia_dr3/public/hats/gaia/

This work has made use of data from the European Space Agency (ESA) mission
Gaia (https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing
and Analysis Consortium (DPAC,
https://www.cosmos.esa.int/web/gaia/dpac/consortium). Funding for the DPAC
has been provided by national institutions, in particular the institutions
participating in the Gaia Multilateral Agreement.

Gaia data are licensed under the Creative Commons Attribution-ShareAlike 3.0
IGO licence (CC BY-SA 3.0 IGO,
https://creativecommons.org/licenses/by-sa/3.0/igo/), with credit to
ESA/Gaia/DPAC. The files in this folder are derived from them (selected by
magnitude and sky position, a subset of columns, repacked as binary by
`tools/data/build_gaia_tiles.py`) and are distributed under the same
licence. The rest of this repository is not covered by it.

## What is here

`index.json` lists the tiles built, their star counts, the G limit (15.0),
the epoch of the positions (J2016.0) and the provenance. `tiles/5/<pix>.bin`
holds one tile; the layout is in the docstring of
`tools/data/build_gaia_tiles.py`. Each star keeps its Gaia DR3 `source_id`,
position, proper motion, parallax, G and BP−RP, as Gaia gives them (positions
to 0.3 mas, magnitudes to 1 mmag). The game derives Johnson V (Riello et al.
2021) and B−V from them, and moves the positions to J2000
(`src/sim/sky/gaia.ts`).

Only three fields are committed (4.8 MB, 150 815 stars, 97 tiles), built with

```bash
python3 tools/data/build_gaia_tiles.py --out public/data/gaia \
  --field orion:83.8:-5.4:7 --field pleiades:56.75:24.12:2 --field ngp:192.86:27.13:3
```

- **orion**: 7° around Orion's belt, the First Light target (66 tiles);
- **pleiades**: 2° around the Pleiades (11 tiles), whose distance and motion
  the tests check against the published cluster values;
- **ngp**: 3° around the north galactic pole (20 tiles), a sparse field.

The build checks what it downloads (columns and types, the reference epoch,
each source's HEALPix index against its position, unique ids, magnitude
ranges). `tools/data/fit_gaia_colour.py` cross-matches the tiles with
Hipparcos (HYG) and reports how well the derived V agrees (median offsets
within ±0.013 mag, scatter 0.015–0.025 mag) and fits the B−V relation.

## The whole sky

`--all` builds every tile: roughly 2–3×10⁷ stars to G = 15, about 1 GB, too
big for the repository. It would be hosted as static files on object
storage (an S3 or R2 bucket behind a CDN) with the same layout,
`index.json` plus `tiles/5/<pix>.bin` (gzip saves only about 12%: the
columns are already packed). The game reads it from `VITE_GAIA_TILES_URL`
(a URL ending in `/`) when that is set at build time, otherwise from this
folder (`src/scene/skyData.ts`). A set of up to 256 tiles is fetched whole at
start; a larger one tile by tile through `prefetchStars`, which whatever
synthesises observations must await first (the job runner does not yet:
until it does, tiles still loading are filled with simulated stars, and
`SkyModel.pending` says which). A facility (the multiplayer server) would
serve the same files.
