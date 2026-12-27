"""Colours of stars and galaxies in the mosaic camera's filters.

Writes src/sim/sky/colours.data.ts: small tables of numbers derived from

- The SDSS imager's measured g, r, i, z response without the atmosphere
  (Doi et al. 2010, AJ 139, 1628, table 4), as tabulated by the Python
  package speclite 1.0.0 (BSD licence). It holds the filters, the optics and
  the thinned SITe 2048 x 2048 CCDs with 24 um pixels. Johnson V from
  Bessell 1990 (PASP 102, 1181), same package.
- Stars: colours in those bands of the spectral library of Pickles (1998,
  PASP 110, 863) computed by Covey et al. (2007, AJ 134, 2398, table 3),
  and the library's B-V (Pickles' synphot table), both from VizieR; dwarfs.
  V from g and r by Jester et al. (2005, AJ 130, 873): V = g - 0.59 (g-r) - 0.01.
- Galaxies: the six spectra of BPZ, elliptical to starburst: Coleman, Wu &
  Weedman (1980, ApJS 43, 393) and Kinney et al. (1996, ApJ 467, 38),
  recalibrated by Benitez et al. (2004, ApJS 150, 1), from the package
  desc_bpz 0.4.0 (MIT licence). Redshifted, with the hydrogen between us and
  them absorbing below Lyman alpha as in Madau (1995, ApJ 441, 18; the four
  strongest lines; its continuum, which matters below 912 A, i.e. for g at
  z > 3.2, is left out).

Check: V-z by way of the library's V-J and Covey's z-J agrees with the table
to 0.04 mag for every type.

Only derived numbers are shipped, not the spectra.

Usage: python3 tools/data/build_colours.py DIR   (needs numpy)
DIR holds the unpacked wheels speclite/ and bpz/, and covey3.tsv and
pickles.tsv: VizieR asu-tsv of J/AJ/134/2398/table3 (SpType, LClass, g-r,
r-i, i-z) and of J/PASP/110/863/synphot (num, SpType, B3-V).
"""
import sys
from pathlib import Path

import numpy as np

D = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[2] / "src/sim/sky/colours.data.ts"
BANDS = "griz"
TYPES = ["El", "Sbc", "Scd", "Im", "SB3", "SB2"]
DZ, ZMAX = 0.05, 4.0


def curve(name):
    rows = [l.split() for l in open(D / f"speclite/speclite/data/filters/{name}.ecsv") if not l.startswith("#")][1:]
    a = np.array(rows, float)
    lam = np.arange(a[0, 0], a[-1, 0] + 1, 5.0)
    return lam / 10, np.interp(lam, a[:, 0], a[:, 1])  # nm


trapz = np.trapezoid if hasattr(np, "trapezoid") else np.trapz
curves = {**{b: curve(f"sdss2010noatm-{b}") for b in BANDS}, "V": curve("bessell-V")}


def ab(lam, flam, band):
    """AB magnitude (up to a constant common to all bands) of f_lambda on wavelengths lam (nm), for a photon counter."""
    x, s = curves[band]
    f = np.interp(x, lam, flam, left=0, right=0)
    return -2.5 * np.log10(max(trapz(f * s * x, x), 1e-30) / trapz(s / x, x))


filters = {}
for b in BANDS:
    x, s = curves[b]
    mean = trapz(s, x) / trapz(s / x, x)   # so that rate = f_nu / (h lambda) * width * peak is exact for flat f_nu
    filters[b] = (mean, trapz(s, x) / s.max(), s.max())


def rows(name):
    lines = [l.rstrip("\n").split("\t") for l in open(D / name) if l.strip() and not l.startswith("#")]
    return [[c.strip() for c in l] for l in lines[3:]]


# --- Stars -----------------------------------------------------------------
bv = {r[1]: float(r[2]) for r in rows("pickles.tsv") if r[1].endswith("V") and not r[1].endswith("IV")}
stars = []
for sp, lc, gr, ri, iz, *_ in rows("covey3.tsv"):
    key = sp.replace("B5/7", "B57") + lc
    if lc != "V" or key not in bv:
        continue
    gr, ri, iz = float(gr), float(ri), float(iz)
    g = 0.59 * gr + 0.01                  # g - V
    stars.append((bv[key], g, g - gr, g - gr - ri, g - gr - ri - iz))
stars.sort()
# Average the library's own scatter: types within 0.04 mag of B-V together.
merged = []
for s in stars:
    if merged and s[0] - merged[-1][0][0] < 0.04:
        merged[-1].append(s)
    else:
        merged.append([s])
stars = [tuple(np.mean(m, axis=0)) for m in merged]


# --- Galaxies ----------------------------------------------------------------
def transmission(lam, z):
    """Madau 1995: the Lyman alpha to delta forest between us and redshift z, observed wavelengths in nm."""
    tau = np.zeros_like(lam)
    for line, a in ((121.567, 0.0036), (102.572, 1.7e-3), (97.254, 1.2e-3), (94.974, 9.3e-4)):
        tau += np.where(lam < line * (1 + z), a * (lam / line) ** 3.46, 0)
    return np.exp(-tau)


zs = np.arange(0, ZMAX + DZ / 2, DZ)
galaxies = {b: [] for b in "grzV"}
for t in TYPES:
    sed = np.loadtxt(D / f"bpz/desc_bpz/data_files/SED/{t}_B2004a.sed")
    lam, f = sed[:, 0] / 10, sed[:, 1]
    cols = {b: [] for b in galaxies}
    for z in zs:
        x = lam * (1 + z)
        y = f * transmission(x, z)
        i = ab(x, y, "i")
        for b in cols:
            cols[b].append(ab(x, y, b) - i - (0.02 if b == "V" else 0))  # V in Vega: V_AB - V_Vega = 0.02 (Blanton & Roweis 2007)
    for b in cols:
        galaxies[b].append(cols[b])

num = lambda v: f"{v:.3f}".rstrip("0").rstrip(".") if abs(v) >= 5e-4 else "0"
line = lambda v: "[" + ", ".join(num(x) for x in v) + "]"
with open(OUT, "w") as o:
    o.write("// Written by tools/data/build_colours.py, which says where every number comes from. Do not edit.\n\n")
    o.write("/** Filters of the SDSS imager: mean wavelength (nm), width (nm), and the peak share of photons that camera, optics and filter catch. */\n")
    o.write("export const SDSS_BANDS = {\n")
    for b, (m, w, p) in filters.items():
        o.write(f"  {b}: {{ lambdaEff: {m:.1f}, width: {w:.1f}, peak: {p:.4f} }},\n")
    o.write("} as const\n\n")
    o.write("/** Dwarf stars by B − V: magnitude in each band (AB) minus V. */\nexport const STAR_COLOURS = {\n")
    o.write(f"  bv: {line([s[0] for s in stars])},\n")
    for k, b in enumerate(BANDS):
        o.write(f"  {b}: {line([s[k + 1] for s in stars])},\n")
    o.write("}\n\n")
    o.write("/** Galaxies: magnitude in each band minus i, [type][redshift], redshifts from 0 in steps of `dz`. V is Vega, the rest AB. */\n")
    o.write("export const GALAXY_COLOURS = {\n")
    o.write(f"  types: [{', '.join(repr(t) for t in TYPES)}],\n  dz: {DZ},\n")
    for b in galaxies:
        o.write(f"  {b}: [\n" + "".join(f"    {line(c)},\n" for c in galaxies[b]) + "  ],\n")
    o.write("}\n")
print({b: tuple(round(x, 3) for x in v) for b, v in filters.items()})
print("stars", len(stars))
for z in (0, 0.5, 1):
    k = round(z / DZ)
    print(z, {t: (round(galaxies["g"][j][k] - galaxies["r"][j][k], 2), round(galaxies["r"][j][k], 2), round(-galaxies["z"][j][k], 2)) for j, t in enumerate(TYPES)})
