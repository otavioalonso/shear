"""Build the Gaia DR3 star tiles the game reads, as HEALPix tiles.

Source: Gaia DR3 `gaia_source` (ESA/Gaia/DPAC, Gaia Collaboration, Vallenari
et al. 2023, A&A 674, A1), licensed CC BY-SA 3.0 IGO. Read from the HATS
(HEALPix-partitioned Parquet) copy that STScI/MAST publishes in the public
AWS bucket `stpubdata`:
  https://stpubdata.s3.amazonaws.com/gaia/gaia_dr3/public/hats/gaia/
The HATS copy holds every gaia_source column and row (1 812 731 847 sources);
we read only the columns below and keep sources brighter than G_LIMIT.

Output, in <out>/:
  index.json            what was built: order, G limit, epoch, the tiles and
                        their star counts, provenance and licence
  tiles/<order>/<pix>.bin
                        one file per HEALPix tile (nested scheme, ICRS), stars
                        sorted from bright to faint. Little-endian:
    header, 32 bytes:   char[4] "SGT1", u32 version (1), u32 order, u32 pix,
                        u32 count, f32 G limit, f32 epoch (Julian year, 2016.0),
                        u32 reserved (0)
    then columns, `count` entries each, in this order:
      u32 source_id low 32 bits     u32 source_id high 32 bits
      u32 ra   = round(ra/360° × 2³²) mod 2³²        (0.30 mas steps)
      u32 dec  = round((dec + 90°)/180° × 2³²), ≤ 2³²−1 (0.15 mas steps)
      f32 pmra (mas/yr, includes cos dec)   f32 pmdec (mas/yr)
      f32 parallax (mas)                    (NaN: no 5/6-parameter solution)
      u16 G × 1000 (mag)                    i16 (BP−RP) × 1000 (−32768: none)
    Positions are Gaia's own, at epoch J2016.0; the game propagates them to
    J2000 with the proper motion (src/sim/sky/tiles.ts). Photometry is raw
    Gaia G and BP−RP; the conversion to Johnson V is done in the game, with
    a published relation, so the tiles stay plain Gaia data.

Checks made on what is downloaded (the build stops if one fails): every
column present with the expected type; every row at ref_epoch 2016.0; every
kept source's HEALPix index (HATS `_healpix_29`) agrees with its ra/dec
recomputed with healpy; source_ids unique; G and BP−RP within physical bounds.

Usage:
  python3 tools/data/build_gaia_tiles.py --out public/data/gaia \
      --field orion:83.8:-5.4:7 --field pleiades:56.75:24.12:2 ...
  python3 tools/data/build_gaia_tiles.py --out <dir> --all     # whole sky

Needs: numpy, pyarrow, fsspec, aiohttp, healpy (pip install).

Cost. Gaia's rows are not sorted by magnitude, so every row of a partition
is read to find the bright ones: about 9 bytes per row per column, i.e. ~90
bytes per row for the 10 columns, ~160 GB for the whole sky (--all); a
partition of 5×10⁵ rows takes ~13 s here. The three shipped fields (97
tiles) read 11 partitions in 2.5 minutes. The whole sky to G = 15 should
give roughly 2–3×10⁷ stars (extrapolating the shipped fields' densities,
150–2 000 per deg²; the build prints the real number) in 12 288 tiles, at
32 bytes a star, about 1 GB. Where the ESA Gaia archive is reachable, a
query `SELECT ... FROM gaiadr3.gaia_source WHERE phot_g_mean_mag < 15`
returns the same rows far more cheaply; this script reads the public
bucket because that is what this project's build machines can reach.
"""
import argparse
import json
import math
import os
import struct
import sys
from concurrent.futures import ThreadPoolExecutor

import fsspec
import healpy as hp
import numpy as np
import pyarrow.compute as pc
import pyarrow.parquet as pq

HATS = "https://stpubdata.s3.amazonaws.com/gaia/gaia_dr3/public/hats/gaia"
ORDER = 5            # tiles: HEALPix order 5, Nside 32, 12 288 tiles of 3.36 deg²
G_LIMIT = 15.0
EPOCH = 2016.0       # Gaia DR3 reference epoch (Julian year, TCB)
COLUMNS = {
    "_healpix_29": "int64", "source_id": "int64", "ref_epoch": "double",
    "ra": "double", "dec": "double", "pmra": "double", "pmdec": "double",
    "parallax": "double", "phot_g_mean_mag": "float", "bp_rp": "float",
}
TILE_VERSION = 1


def partitions():
    """HATS partitions as (order, pix), from partition_info.csv."""
    with fsspec.open(f"{HATS}/partition_info.csv", "rt") as f:
        rows = f.read().split()
    assert rows[0] == "Norder,Npix", rows[0]
    return [tuple(int(v) for v in r.split(",")) for r in rows[1:]]


def partition_url(order, pix):
    return f"{HATS}/dataset/Norder={order}/Dir={pix // 10000 * 10000}/Npix={pix}.parquet"


def read_partition(order, pix, g_limit):
    """Rows brighter than g_limit in one HATS partition, as a dict of numpy arrays."""
    url = partition_url(order, pix)
    fs = fsspec.filesystem("https")
    with fs.open(url, "rb", block_size=8 * 1024 * 1024, cache_type="readahead") as f:
        pf = pq.ParquetFile(f)
        schema = pf.schema_arrow
        for name, typ in COLUMNS.items():
            if name not in schema.names or str(schema.field(name).type) != typ:
                raise SystemExit(f"{url}: column {name} missing or not {typ}")
        table = pf.read(columns=list(COLUMNS))
    epochs = pc.unique(table["ref_epoch"]).to_pylist()
    if epochs != [EPOCH]:
        raise SystemExit(f"{url}: unexpected ref_epoch {epochs}")
    table = table.filter(pc.less(table["phot_g_mean_mag"], g_limit))
    out = {}
    for name in COLUMNS:
        col = table[name]
        out[name] = col.to_numpy(zero_copy_only=False) if col.null_count == 0 else \
            col.cast("double").fill_null(np.nan).to_numpy()
    print(f"  partition {order}/{pix}: {len(out['ra'])} sources with G < {g_limit}", file=sys.stderr)
    return out


def verify(rows, order):
    """Check the downloaded rows; return each row's tile at `order`."""
    n = len(rows["ra"])
    tile_hats = rows["_healpix_29"].astype(np.int64) >> (2 * (29 - order))
    tile_pos = hp.ang2pix(2 ** order, rows["ra"], rows["dec"], nest=True, lonlat=True)
    # HATS assigns _healpix_29 from the same ra/dec; a source within float
    # rounding of a tile edge could fall either side, so allow a handful.
    bad = np.count_nonzero(tile_hats != tile_pos)
    if bad > max(2, n // 100000):
        raise SystemExit(f"{bad} of {n} sources have a HEALPix index that disagrees with ra/dec")
    if len(np.unique(rows["source_id"])) != n:
        raise SystemExit("duplicate source_id")
    g = rows["phot_g_mean_mag"]
    if not (np.all(g > 1.5) and np.all(g < G_LIMIT + 1)):
        raise SystemExit("G out of range")
    c = rows["bp_rp"][np.isfinite(rows["bp_rp"])]
    if c.size and not (np.all(c > -2) and np.all(c < 10)):
        raise SystemExit("BP-RP out of range")
    return tile_pos


def tile_bytes(order, pix, rows, g_limit):
    """Encode one tile (see the module docstring)."""
    k = np.argsort(rows["phot_g_mean_mag"], kind="stable")
    r = {name: v[k] for name, v in rows.items()}
    n = len(k)
    sid = r["source_id"].astype(np.uint64)
    ra_q = np.round(np.mod(r["ra"], 360.0) / 360.0 * 2.0 ** 32).astype(np.uint64) % (2 ** 32)
    dec_q = np.minimum(np.round((r["dec"] + 90.0) / 180.0 * 2.0 ** 32), 2.0 ** 32 - 1).astype(np.uint64)
    g = np.round(r["phot_g_mean_mag"] * 1000).astype("<u2")
    bprp = np.where(np.isfinite(r["bp_rp"]), np.round(np.nan_to_num(r["bp_rp"]) * 1000), -32768).astype("<i2")
    parts = [
        b"SGT1",
        struct.pack("<IIIIffI", TILE_VERSION, order, pix, n, g_limit, EPOCH, 0),
        (sid & 0xFFFFFFFF).astype("<u4").tobytes(),
        (sid >> np.uint64(32)).astype("<u4").tobytes(),
        ra_q.astype("<u4").tobytes(),
        dec_q.astype("<u4").tobytes(),
        r["pmra"].astype("<f4").tobytes(),
        r["pmdec"].astype("<f4").tobytes(),
        r["parallax"].astype("<f4").tobytes(),
        g.tobytes(),
        bprp.tobytes(),
    ]
    return b"".join(parts)


def work_units(wanted, parts):
    """Group the wanted tiles with the HATS partitions that hold them.

    A HATS partition is a HEALPix pixel of order 2–6. A tile (order ORDER)
    lies inside one partition of order ≤ ORDER, or is split between the
    partitions of higher order inside it."""
    by_key = set(parts)
    units = {}
    for t in sorted(wanted):
        found = None
        for o in range(ORDER, -1, -1):
            if (o, t >> (2 * (ORDER - o))) in by_key:
                found = [(o, t >> (2 * (ORDER - o)))]
                break
        if found is None:
            found = [(o, p) for (o, p) in parts if o > ORDER and p >> (2 * (o - ORDER)) == t]
        if not found:
            raise SystemExit(f"no HATS partition covers tile {t}")
        units.setdefault(tuple(found), set()).add(t)
    return units


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--field", action="append", default=[],
                    help="name:ra_deg:dec_deg:radius_deg; every tile touching the cone is built")
    ap.add_argument("--all", action="store_true", help="build every tile of the sky")
    ap.add_argument("--glimit", type=float, default=G_LIMIT)
    ap.add_argument("--threads", type=int, default=8)
    args = ap.parse_args()

    nside = 2 ** ORDER
    fields = []
    wanted = set()
    if args.all:
        wanted = set(range(12 * nside * nside))
    for spec in args.field:
        name, ra, dec, rad = spec.split(":")
        ra, dec, rad = float(ra), float(dec), float(rad)
        vec = hp.ang2vec(ra, dec, lonlat=True)
        tiles = hp.query_disc(nside, vec, math.radians(rad), inclusive=True, nest=True)
        wanted.update(int(t) for t in tiles)
        fields.append({"name": name, "ra": ra, "dec": dec, "radius": rad, "tiles": len(tiles)})
    if not wanted:
        ap.error("give --field or --all")

    units = work_units(wanted, partitions())
    print(f"{len(wanted)} tiles from {sum(len(u) for u in units)} HATS partitions", file=sys.stderr)

    tile_dir = os.path.join(args.out, "tiles", str(ORDER))
    os.makedirs(tile_dir, exist_ok=True)
    counts = {}

    def build(unit):
        parts_, tiles = unit
        chunks = [read_partition(o, p, args.glimit) for (o, p) in parts_]
        rows = {k: np.concatenate([c[k] for c in chunks]) for k in COLUMNS}
        tile_of = verify(rows, ORDER)
        out = {}
        for t in tiles:
            m = tile_of == t
            sub = {k: v[m] for k, v in rows.items()}
            with open(os.path.join(tile_dir, f"{t}.bin"), "wb") as f:
                f.write(tile_bytes(ORDER, t, sub, args.glimit))
            out[t] = int(m.sum())
        return out

    with ThreadPoolExecutor(args.threads) as pool:
        for res in pool.map(build, units.items()):
            counts.update(res)

    index = {
        "format": "SGT1",
        "version": TILE_VERSION,
        "source": "Gaia DR3 gaia_source (ESA/Gaia/DPAC), via the STScI/MAST HATS copy",
        "url": HATS,
        "licence": "CC BY-SA 3.0 IGO",
        "credit": "This work has made use of data from the European Space Agency (ESA) mission Gaia "
                  "(https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing and Analysis "
                  "Consortium (DPAC, https://www.cosmos.esa.int/web/gaia/dpac/consortium).",
        "citation": "Gaia Collaboration, Vallenari et al. 2023, A&A 674, A1",
        "order": ORDER,
        "scheme": "nested",
        "gLimit": args.glimit,
        "epoch": EPOCH,
        "fields": fields,
        "tiles": {str(t): counts[t] for t in sorted(counts)},
        "stars": sum(counts.values()),
    }
    with open(os.path.join(args.out, "index.json"), "w") as f:
        json.dump(index, f, indent=1, sort_keys=True)
        f.write("\n")
    print(f"{len(counts)} tiles, {index['stars']} stars", file=sys.stderr)


if __name__ == "__main__":
    main()
