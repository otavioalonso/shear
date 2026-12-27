# Bright-star catalog

`hyg-v41-v8.bin` and `hyg-v41-v8.json` hold every star brighter than V = 8.0
from the HYG database v4.1 by David Nash (astronexus), which combines the
Hipparcos, Yale Bright Star and Gliese catalogs:
https://github.com/astronexus/HYG-Database

The HYG database is licensed under the Creative Commons Attribution-ShareAlike
4.0 International License (https://creativecommons.org/licenses/by-sa/4.0/).
These two files are derived from it (filtered by magnitude and repacked as
binary by `tools/data/build_star_catalog.py`) and are distributed under the
same licence. The rest of this repository is not covered by it.

## Nearby faint stars

The last 18 stars, also listed in `nearby.json`, are red and white dwarfs
within 7.1 pc (V = 11-17), targets for measuring parallaxes with a large
telescope. Their positions, proper motions and parallaxes come from Gaia
DR3, moved to J2000; their V and B-V from HYG. Built by
`tools/data/build_nearby_stars.py`.

This work has made use of data from the European Space Agency (ESA) mission
Gaia (https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing
and Analysis Consortium (DPAC,
https://www.cosmos.esa.int/web/gaia/dpac/consortium). Gaia data: ESA/Gaia/DPAC,
CC BY-SA 3.0 IGO (https://creativecommons.org/licenses/by-sa/3.0/igo/).

Layout: see the docstring of `tools/data/build_star_catalog.py`.
