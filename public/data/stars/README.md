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

Layout: see the docstring of `tools/data/build_star_catalog.py`.
