"""Build the list of nearby faint stars: the parallax targets of the big telescope.

The bright catalog (V < 8) floods a 4-metre telescope in milliseconds. Its
parallax targets are red and white dwarfs within about 7 pc, V = 11-17.
Which stars: the list below, single or widely separated ones, picked by hand
from the HYG database's nearest stars to cover the sky.

- Position, proper motion and parallax: Gaia DR3 (see build_gaia_tiles.py
  for the source and licence, CC BY-SA 3.0 IGO), moved from epoch 2016.0 to
  J2000 with the proper motion (linear: the curvature left out is a few mas
  over the 16 years).
- V and B-V: HYG v4.1 (CC BY-SA 4.0). Measured, not derived from Gaia's
  colours: these stars are redder than the published G-V relation covers.

Each star is found in Gaia as the source with a parallax over 100 mas within
30 arcsec of where HYG's position and proper motion put it in 2016; the build
stops unless there is exactly one, with a parallax within 20 % of HYG's (HYG's
comes from old catalogs: for GJ 1061 it is 17 % too small).

Output: <out>/nearby.json, merged into the shipped catalog by
build_star_catalog.py.

Usage: python3 tools/data/build_nearby_stars.py <hygdata_v41.csv> <out dir>
Needs what build_gaia_tiles.py needs. About 5 minutes: one Gaia partition each.
"""
import csv
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor

import healpy as hp
import numpy as np

import build_gaia_tiles as gaia

# HYG "gl" designation (or HIP number) -> the name the game shows.
STARS = {
    "Gl 551": "Proxima Centauri", "Gl 406": "Wolf 359", "Gl 905": "Ross 248", "Gl 447": "Ross 128",
    "GJ 1111": "DX Cancri", "Gl 54.1": "YZ Ceti", "Gl 35": "Van Maanen's Star", "GJ 1061": "GJ 1061",
    "Gl 83.1": "TZ Arietis", "GJ 3622": "LHS 292", "Gl 440": "LAWD 37", "GJ 1002": "GJ 1002",
    "Gl 285": "YZ Canis Minoris", "Gl 555": "HN Librae", "GJ 3323": "LP 656-38", "GJ 1156": "GL Virginis",
    "GJ 3877": "LHS 3003", "Gl 268": "QY Aurigae",
}
YEARS = 16.0  # J2000 to J2016


def main(src, out):
    rows = {}
    with open(src, newline="") as f:
        for r in csv.DictReader(f):
            if r["gl"].strip() in STARS:
                rows[r["gl"].strip()] = r
    missing = set(STARS) - set(rows)
    if missing:
        raise SystemExit(f"not in HYG: {missing}")
    parts = set(gaia.partitions())

    def one(gl):
        h = rows[gl]
        dec = float(h["dec"]) + float(h["pmdec"]) * YEARS / 3.6e6
        ra = float(h["ra"]) * 15 + float(h["pmra"]) * YEARS / 3.6e6 / math.cos(math.radians(dec))
        key = next((o, p) for o in range(6, -1, -1)
                   for p in [int(hp.ang2pix(2 ** o, ra, dec, nest=True, lonlat=True))] if (o, p) in parts)
        g = gaia.read_partition(*key, 17.0)
        sep = np.hypot((g["ra"] - ra) * math.cos(math.radians(dec)), g["dec"] - dec) * 3600
        k = np.flatnonzero((sep < 30) & (g["parallax"] > 100))
        if len(k) != 1:
            return f"{gl}: {len(k)} Gaia sources with a large parallax within 30 arcsec"
        k = k[0]
        plx = float(g["parallax"][k])
        if abs(plx * float(h["dist"]) / 1000 - 1) > 0.20:
            return f"{gl}: Gaia parallax {plx:.1f}, HYG {1000 / float(h['dist']):.1f}"
        pmra, pmdec = float(g["pmra"][k]), float(g["pmdec"][k])
        d16 = float(g["dec"][k])
        return {
            "id": STARS[gl], "hip": int(h["hip"] or 0), "gaia": str(int(g["source_id"][k])),
            "ra": round(float(g["ra"][k]) - pmra * YEARS / 3.6e6 / math.cos(math.radians(d16)), 7),
            "dec": round(d16 - pmdec * YEARS / 3.6e6, 7),
            "vmag": float(h["mag"]), "bv": float(h["ci"] or 1.6),
            "pmra": round(pmra, 3), "pmdec": round(pmdec, 3), "parallax": round(plx, 4),
        }

    with ThreadPoolExecutor(4) as pool:
        got = list(pool.map(one, STARS))
    bad = [g for g in got if isinstance(g, str)]
    stars = sorted((g for g in got if not isinstance(g, str)), key=lambda s: -s["parallax"])
    for s in stars:
        print(s)
    if bad:
        raise SystemExit("\n".join(bad))
    with open(f"{out}/nearby.json", "w") as f:
        f.write("[\n" + ",\n".join("  " + json.dumps(s) for s in stars) + "\n]\n")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
