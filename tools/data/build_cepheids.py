"""Build the list of Cepheids the game's sky contains, public/data/variables/cepheids.json.

Classical Cepheids of our galaxy (V <= 11, pulsing in the fundamental mode,
with a published light-curve shape) and those of the galaxy IC 1613. Sources,
read from VizieR (a mirror; the main site works too) and from the public Gaia
copy at STScI (see build_gaia_tiles.py):

  B/gcvs              Samus et al. 2017, ARep 61, 80: period, epoch of maximum
                      light, and the rise time M-m, used only as a check
  J/A+AS/143/211      Berdnikov, Dambis & Vozyakova 2000: intensity-mean B, V
  J/A+A/619/A8        Groenewegen 2018: E(B-V) and the pulsation mode
  J/A+A/671/A157      Hocde et al. 2023: Fourier parameters of the V curve
  J/AcA/51/221        Udalski et al. 2001 (OGLE-II): the Cepheids of IC 1613,
                      position, period, mean V
  Gaia DR3            position, proper motion, parallax. The parallax has the
                      zero-point correction of Lindegren et al. 2021 (A&A 649,
                      A4) added, by the authors' own code (gaiadr3-zeropoint).
                      Stars with RUWE > 1.4 are left out: their astrometric
                      solution is not to be trusted.

What is not measured, and made up here: for IC 1613, the light curves' shapes
(taken from the galactic Cepheid nearest in log P), their colours (that
star's, with IC 1613's reddening) and the moments of maximum light (random,
from the star's number).

The Fourier phases of Hocde et al. are for a sine series, m = sum A_k
sin(2 pi k phi + phi_k): with them the curves rise as fast as the GCVS says
(checked below; as cosines they would not). They are converted to the cosine
series the game uses, and shifted so that phase 0 is maximum light.

Usage: python3 tools/data/build_cepheids.py [--cache <dir>]
Needs: numpy, pyarrow, fsspec, aiohttp, healpy, gaiadr3-zeropoint.
"""
import argparse
import hashlib
import json
import math
import os
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import fsspec
import healpy as hp
import numpy as np
import pyarrow.parquet as pq
from zero_point import zpt

from build_gaia_tiles import partition_url, partitions

VIZIER = "https://vizier.cfa.harvard.edu/viz-bin/asu-tsv"
OUT = os.path.join(os.path.dirname(__file__), "../../public/data/variables/cepheids.json")
V_LIMIT = 11.0
IC1613_EBV = 0.025  # Udalski et al. 2001, from the maps of Schlegel et al. 1998


def table(cache, name, **query):
    """A VizieR table as a list of dicts of strings."""
    path = os.path.join(cache, name + ".tsv")
    if not os.path.exists(path):
        source = query.pop("source")
        url = VIZIER + "?" + urllib.parse.urlencode({"-source": source, "-out.max": "unlimited", **query})
        with urllib.request.urlopen(url, timeout=120) as r, open(path, "wb") as f:
            f.write(r.read())
    lines = [l for l in open(path, encoding="utf-8").read().split("\n") if l and not l.startswith("#")]
    head = lines[0].split("\t")
    return [dict(zip(head, (c.strip() for c in l.split("\t")))) for l in lines[3:]]


def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return math.nan


def key(name):
    """One spelling for a star's name: 'V0340 ARA' and 'V340 Ara' are the same."""
    p = name.lower().split()
    if p and p[0].startswith("v0"):
        p[0] = "v" + p[0][1:].lstrip("0")
    return " ".join(p)


def pretty(name):
    p = name.split()
    first = p[0]
    if first.startswith("V0"):
        first = "V" + first[1:].lstrip("0")
    return f"{first} {p[1].capitalize() if p[1].isupper() else p[1]}"


def curve(fourier, phi):
    return sum(a * np.cos(2 * np.pi * (k + 1) * phi + p) for k, (a, p) in enumerate(fourier))


PHI = np.arange(4000) / 4000


def shape(row, sine=True):
    """Cosine series [[A_k, p_k], ...] with maximum light at phase 0, from Hocde's A1, R_k1, phi_k1."""
    a1 = num(row["A1"])
    out = []
    for k in range(1, 5):
        a = a1 if k == 1 else a1 * num(row[f"R{k}1"])
        p = 0.0 if k == 1 else num(row[f"phi{k}1"])
        if not (math.isfinite(a) and math.isfinite(p)):
            break
        out.append([a, p - math.pi / 2 if sine else p])
    at = PHI[np.argmin(curve(out, PHI))]
    return [[a, (p + 2 * math.pi * (k + 1) * at) % (2 * math.pi)] for k, (a, p) in enumerate(out)]


def rise(fourier):
    """The share of the period spent getting brighter, minimum to maximum light (at phase 0)."""
    return 1 - PHI[np.argmax(curve(fourier, PHI))]


COLUMNS = ["ra", "dec", "pmra", "pmdec", "parallax", "parallax_error", "phot_g_mean_mag", "ruwe", "nu_eff_used_in_astrometry",
           "pseudocolour", "ecl_lat", "astrometric_params_solved"]


def gaia(stars, cache):
    """Gaia DR3's row for each star: the brightest source within 2 arcsec of its position."""
    path = os.path.join(cache, "gaia.json")
    if os.path.exists(path):
        have = json.load(open(path))
    else:
        have = {}
    todo = [s for s in stars if s["name"] not in have]
    parts = set(partitions())

    def one(s):
        pix = hp.ang2pix(1 << 29, s["ra"], s["dec"], nest=True, lonlat=True)
        order = next(o for o in range(7) if (o, int(pix) >> (2 * (29 - o))) in parts)
        url = partition_url(order, int(pix) >> (2 * (29 - order)))
        # Rows are sorted by _healpix_29: read only the row groups that hold the ones around the star.
        near = hp.query_disc(1 << 14, hp.ang2vec(s["ra"], s["dec"], lonlat=True), math.radians(3 / 3600), inclusive=True, nest=True)
        lo, hi = int(near.min()) << 30, (int(near.max()) + 1) << 30
        f = pq.ParquetFile(fsspec.filesystem("https").open(url, block_size=1 << 20))
        col = f.schema_arrow.names.index("_healpix_29")
        found = []
        for g in range(f.metadata.num_row_groups):
            st = f.metadata.row_group(g).column(col).statistics
            if st is None or (st.max >= lo and st.min < hi):
                t = f.read_row_group(g, columns=COLUMNS).to_pydict()
                ra, dec = np.array(t["ra"]), np.array(t["dec"])
                d = np.hypot((ra - s["ra"]) * math.cos(math.radians(s["dec"])), dec - s["dec"]) * 3600
                found += [{c: t[c][i] for c in COLUMNS} for i in np.flatnonzero(d < 2)]
        return s["name"], min(found, key=lambda r: r["phot_g_mean_mag"]) if found else None

    with ThreadPoolExecutor(12) as pool:
        for i, (name, row) in enumerate(pool.map(one, todo)):
            have[name] = row
            if i % 20 == 0:
                print(f"  Gaia: {i + 1} of {len(todo)}", flush=True)
                json.dump(have, open(path, "w"))
    json.dump(have, open(path, "w"))
    return have


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--cache", default="/tmp/cepheids")
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    gcvs = {key(r["GCVS"]): r for r in table(args.cache, "gcvs", source="B/gcvs/gcvs_cat", VarType="~DCEP*",
                                             **{"-out": "GCVS,VarType,magMax,Min1,Epoch,Period,M-m/D"})}
    berd = {key(r["GCVS"]): r for r in table(args.cache, "berdnikov", source="J/A+AS/143/211/table1", **{"-out": "GCVS,<Bmag>,<Vmag>"})}
    groe = {key(r["Name"]): r for r in table(args.cache, "groenewegen", source="J/A+A/619/A8/table1", **{"-out.all": ""})}
    hocde = {key(r["Name"]): r for r in table(args.cache, "hocde", source="J/A+A/671/A157/tablea1", **{"-out.all": ""})}
    udalski = table(args.cache, "udalski", source="J/AcA/51/221/table1", **{"-out.all": ""})

    stars, rises = [], []
    for k, h in hocde.items():
        g, b, e = gcvs.get(k), berd.get(k), groe.get(k)
        if not (g and b and e) or e["Type"] != "DCEP" or g["VarType"] != "DCEP":
            continue
        v, period, epoch = num(b["<Vmag>"]), num(g["Period"]), num(g["Epoch"])
        if not (v <= V_LIMIT and epoch > 0 and math.isfinite(num(b["<Bmag>"])) and abs(period / num(h["Period"]) - 1) < 0.01):
            continue
        f = shape(h)
        if num(g["M-m/D"]) > 0:
            rises.append((num(g["M-m/D"]) / 100, rise(f), rise(shape(h, sine=False))))
        stars.append({
            "name": pretty(g["GCVS"]), "ra": num(h["_RA"]), "dec": num(h["_DE"]), "bv": round(num(b["<Bmag>"]) - v, 3),
            "ebv": num(e["E(B-V)"]), "vmag": v, "period": period, "epoch": 2400000 + epoch,
            "fourier": [[round(a, 4), round(p, 4)] for a, p in f],
        })
    r = np.array(rises)
    rms = [float(np.sqrt(np.mean((r[:, 0] - r[:, i]) ** 2))) for i in (1, 2)]
    print(f"{len(stars)} candidates; rise times differ from the GCVS's by {rms[0]:.3f} of a period (as cosines: {rms[1]:.3f})")
    assert rms[0] < 0.1 < rms[1], "the light curves do not rise as the GCVS says"

    zpt.load_tables()
    rows = gaia(stars, args.cache)
    out, dropped = [], []
    for s in stars:
        g = rows[s["name"]]
        if not g or g["parallax"] is None or not g["ruwe"] or g["ruwe"] > 1.4 or abs(g["phot_g_mean_mag"] - s["vmag"]) > 2.5:
            dropped.append(s["name"])
            continue
        zp = float(zpt.get_zpt(*(np.array([g[c] if g[c] is not None else math.nan], dtype=float) for c in (
            "phot_g_mean_mag", "nu_eff_used_in_astrometry", "pseudocolour", "ecl_lat", "astrometric_params_solved")))[0])
        assert math.isfinite(zp), s["name"]
        out.append({
            "name": s["name"], "type": "cepheid", "ra": round(g["ra"], 7), "dec": round(g["dec"], 7),
            "pmra": round(g["pmra"], 3), "pmdec": round(g["pmdec"], 3),
            "parallax": round(g["parallax"] - zp, 4), "parallaxErr": round(g["parallax_error"], 4),
            **{k: s[k] for k in ("bv", "ebv", "vmag", "period", "epoch", "fourier")},
        })
    out.sort(key=lambda s: s["vmag"])
    print(f"{len(out)} of our galaxy kept; left out for their astrometry: {', '.join(dropped)}")

    n = 0
    for r in udalski:
        v, period = num(r["Vmag"]), num(r["Per"])
        if not math.isfinite(v):
            continue
        h, m, s = map(float, r["RAJ2000"].split())
        sign = -1 if r["DEJ2000"].startswith("-") else 1
        d, dm, ds = map(abs, map(float, r["DEJ2000"].split()))
        like = min(out[:len(out) - n], key=lambda g: abs(math.log10(g["period"] / period)))
        name = f"IC 1613 {r['[UWP2001]']}"
        u = int.from_bytes(hashlib.sha256(name.encode()).digest()[:6], "big") / 2 ** 48
        out.append({
            "name": name, "type": "cepheid", "ra": round(15 * (h + m / 60 + s / 3600), 6), "dec": round(sign * (d + dm / 60 + ds / 3600), 6),
            "pmra": 0, "pmdec": 0, "parallax": 0, "parallaxErr": 0,
            "bv": round(like["bv"] - like["ebv"] + IC1613_EBV, 3), "ebv": IC1613_EBV, "vmag": v, "period": period,
            "epoch": round(2461000 + u * period, 4), "fourier": like["fourier"], "galaxy": "IC 1613",
        })
        n += 1
    print(f"{n} in IC 1613")
    data = {
        "source": "GCVS 5.1; Berdnikov+ 2000; Groenewegen 2018; Hocde+ 2023; Udalski+ 2001 (via VizieR, CDS); Gaia DR3 (ESA/Gaia/DPAC). See README.md.",
        "licence": "See README.md",
        "stars": out,
    }
    with open(OUT, "w") as f:
        json.dump({**data, "stars": []}, f, ensure_ascii=False)
        f.seek(f.tell() - 2)
        f.write("\n" + ",\n".join(json.dumps(s, ensure_ascii=False, separators=(",", ":"), allow_nan=False) for s in out) + "\n]}\n")
    print(f"wrote {os.path.normpath(OUT)}, {os.path.getsize(OUT)} bytes")


if __name__ == "__main__":
    main()
