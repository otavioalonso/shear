"""Check Gaia-derived V against Hipparcos, and fit B−V as a function of BP−RP.

Cross-matches the Gaia DR3 tiles (built by build_gaia_tiles.py) with the full
HYG v4.1 catalog (Hipparcos-based Johnson V and B−V; github.com/astronexus/
HYG-Database, hyg/CURRENT/hygdata_v41.csv, CC BY-SA 4.0) and prints:

  1. V from Gaia G and BP−RP (Riello et al. 2021, the relation in
     src/sim/sky/gaia.ts) minus HYG's V, by magnitude: the offset and scatter;
  2. a cubic B−V(BP−RP), fitted with 4σ clipping to the matched stars of
     V = 6–12 (the coefficients in src/sim/sky/gaia.ts, bpRpToBv).

Positions are compared at J2000 (Gaia's J2016.0 moved back with its proper
motion; HYG's are J2000), matches within 3″.

Usage: python3 tools/data/fit_gaia_colour.py <tiles dir> <hygdata_v41.csv>
Needs: numpy, scipy.
"""
import csv
import glob
import struct
import sys

import numpy as np
from scipy.spatial import cKDTree

MAS_DEG = 1 / 3.6e6


def read_tile(path):
    b = open(path, "rb").read()
    assert b[:4] == b"SGT1"
    _, _, _, n, _, epoch, _ = struct.unpack("<IIIIffI", b[4:32])
    assert epoch == 2016.0
    off = 32

    def take(dt, size):
        nonlocal off
        a = np.frombuffer(b, dtype=dt, count=n, offset=off)
        off += size * n
        return a

    _lo, _hi = take("<u4", 4), take("<u4", 4)
    ra, dec = take("<u4", 4) / 2.0 ** 32 * 360, take("<u4", 4) / 2.0 ** 32 * 180 - 90
    pmra, pmdec, _plx = np.nan_to_num(take("<f4", 4)), np.nan_to_num(take("<f4", 4)), take("<f4", 4)
    g, c = take("<u2", 2) / 1000, take("<i2", 2)
    c = np.where(c == -32768, np.nan, c / 1000)
    # To J2000, as src/sim/sky/gaia.ts gaiaToJ2000 does.
    dec0 = dec - 16 * pmdec * MAS_DEG
    ra0 = ra - 16 * pmra * MAS_DEG / np.cos(np.radians(dec0))
    return ra0, dec0, g, c


def g_minus_v(c):
    """Riello et al. 2021, Table C.2 (see src/sim/sky/gaia.ts)."""
    x = np.clip(np.nan_to_num(c, nan=0.82), -0.5, 2.75)
    return -0.02704 + 0.01424 * x - 0.2156 * x ** 2 + 0.01426 * x ** 3


def unit(ra, dec):
    ra, dec = np.radians(ra), np.radians(dec)
    return np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], -1)


def main(tiles, hyg):
    cols = [read_tile(p) for p in sorted(glob.glob(f"{tiles}/tiles/*/*.bin"))]
    ra, dec, g, c = (np.concatenate(k) for k in zip(*cols))
    v = g - g_minus_v(c)
    print(f"{len(g)} Gaia stars")

    rows = []
    with open(hyg, newline="") as f:
        for r in csv.DictReader(f):
            if r["id"] == "0" or not r["mag"]:
                continue
            rows.append((float(r["ra"]) * 15, float(r["dec"]), float(r["mag"]), float(r["ci"]) if r["ci"] else np.nan))
    h = np.array(rows)

    dist, idx = cKDTree(unit(ra, dec)).query(unit(h[:, 0], h[:, 1]), distance_upper_bound=np.radians(3 / 3600))
    ok = np.isfinite(dist)
    hv, hbv, k = h[ok, 2], h[ok, 3], idx[ok]
    dv = v[k] - hv
    print(f"{ok.sum()} HYG stars matched within 3\"")
    print("V(Gaia) - V(HYG):")
    for lo, hi in [(3, 6), (6, 8), (8, 10), (10, 12)]:
        m = (hv >= lo) & (hv < hi)
        if m.any():
            med = np.median(dv[m])
            print(f"  V {lo:2}-{hi:2}: n = {m.sum():4d}, median {med:+.3f}, "
                  f"robust sigma {1.4826 * np.median(np.abs(dv[m] - med)):.3f}")

    # Fit B−V(BP−RP): matched stars of V 6–12 (Gaia's own photometry is
    # good there; brighter ones saturate), V agreeing within 0.5 mag (not a
    # blend), both colours known.
    m = np.isfinite(c[k]) & np.isfinite(hbv) & (np.abs(dv) < 0.5) & (hv > 6)
    x, y = c[k][m], hbv[m]
    keep = np.ones(len(x), bool)
    for _ in range(5):
        p = np.polyfit(x[keep], y[keep], 3)
        r = y - np.polyval(p, x)
        s = 1.4826 * np.median(np.abs(r[keep]))
        keep = np.abs(r) < 4 * s
    coef = p[::-1]
    print(f"B-V = {coef[0]:+.4f} {coef[1]:+.4f} x {coef[2]:+.4f} x^2 {coef[3]:+.4f} x^3  "
          f"(x = BP-RP; {keep.sum()} of {len(x)} stars kept, rms {np.sqrt(np.mean(r[keep] ** 2)):.3f})")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
