"""Build the bright-star catalog the game ships, from the HYG database.

Source: HYG v4.1 (https://github.com/astronexus/HYG-Database, hyg/CURRENT/
hygdata_v41.csv), licensed CC BY-SA 4.0. The output is a derived work under the
same licence (see public/data/stars/README.md).

Keeps every star brighter than V = 8.0, where HYG (Hipparcos-based) is
complete; the game simulates fainter stars until real Gaia tiles replace them.

To these are added the nearby faint stars of nearby.json, with Gaia DR3
astrometry (tools/data/build_nearby_stars.py; run it first): the parallax
targets of a large telescope.

Output, in public/data/stars/:
  hyg-v41-v8.json  metadata: count, field order, epoch, names, ids of the nearby stars
  hyg-v41-v8.bin   little-endian float32, structure of arrays, fields in order:
                   ra (rad), dec (rad), vmag, bv, pmra (mas/yr, includes cos dec),
                   pmdec (mas/yr), parallax (mas, 0 if unknown), hip (as float)

Usage: python3 tools/data/build_star_catalog.py <hygdata_v41.csv> <out dir>
"""
import csv
import json
import math
import os
import struct
import sys

LIMIT = 8.0
FIELDS = ["ra", "dec", "vmag", "bv", "pmra", "pmdec", "parallax", "hip"]


def main(src, out):
    stars = []
    names = {}
    with open(src, newline="") as f:
        for row in csv.DictReader(f):
            if row["id"] == "0":  # the Sun
                continue
            if not row["mag"] or float(row["mag"]) >= LIMIT:
                continue
            dist = float(row["dist"]) if row["dist"] else 0.0
            # HYG uses 100000 pc for "unknown distance"
            plx = 1000.0 / dist if 0 < dist < 100000 else 0.0
            bv = float(row["ci"]) if row["ci"] else 0.65  # missing colour: a solar-type guess
            stars.append([
                math.radians(float(row["ra"]) * 15.0),
                math.radians(float(row["dec"])),
                float(row["mag"]),
                bv,
                float(row["pmra"] or 0),
                float(row["pmdec"] or 0),
                plx,
                float(row["hip"] or 0),
            ])
            if row["proper"]:
                names[len(stars) - 1] = row["proper"]
    ids = {}
    path = f"{out}/nearby.json"
    if os.path.exists(path):
        for s in json.load(open(path)):
            ids[len(stars)] = s["id"]
            stars.append([math.radians(s["ra"]), math.radians(s["dec"]), s["vmag"], s["bv"], s["pmra"], s["pmdec"],
                          s["parallax"], s["hip"]])
    n = len(stars)
    with open(f"{out}/hyg-v41-v8.bin", "wb") as f:
        for k in range(len(FIELDS)):
            f.write(struct.pack(f"<{n}f", *(s[k] for s in stars)))
    meta = {
        "source": "HYG v4.1 (astronexus/HYG-Database), CC BY-SA 4.0",
        "magLimit": LIMIT,
        "epoch": "J2000",
        "count": n,
        "fields": FIELDS,
        "names": names,
        "ids": ids,
    }
    with open(f"{out}/hyg-v41-v8.json", "w") as f:
        json.dump(meta, f, separators=(",", ":"), sort_keys=True)
    print(f"{n} stars, {len(names)} named, {len(ids)} nearby")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
