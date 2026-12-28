"""Spectra of type Ia supernovae, and the filters' curves to see them through.

Writes src/sim/sky/supernova.data.ts from

- SALT3 (Kenworthy et al. 2021, ApJ 923, 265), in the version of Fragilistic
  (Brout et al. 2022, ApJ 938, 111; "salt3-f22"): the mean spectrum M0 of a
  type Ia supernova from 20 days before its peak to 50 after, how it changes
  with the width of the light curve, M1, and with colour, CL. The flux is
      x0 (M0 + x1 M1) 10^(-0.4 c CL).
  As bundled by the Python package jax-bandflux 1.0.0 (MIT licence).
- The filters of build_colours.py (Doi et al. 2010, from speclite, BSD) and
  Bessell's B and R (same package).

Averaged to 5 nm and every second day; the script prints how far
magnitudes made from the small table are from those of the whole one.

Usage: python3 tools/data/build_supernovae.py SALT_DIR SPECLITE_DIR  (needs numpy)
"""
import sys
from pathlib import Path

import numpy as np

SALT, D = Path(sys.argv[1]), Path(sys.argv[2])
OUT = Path(__file__).resolve().parents[2] / "src/sim/sky/supernova.data.ts"
BIN, DAYS = 5, 2


def surface(name):
    a = np.loadtxt(SALT / name)
    t, l = np.unique(a[:, 0]), np.unique(a[:, 1]) / 10
    return t, l, a[:, 2].reshape(len(t), len(l))


t, lam, M0 = surface("salt3_template_0.dat")
_, _, M1 = surface("salt3_template_1.dat")

words = (SALT / "salt3_color_correction.dat").read_text().split()
coef = [float(w) for w in words[1:1 + int(words[0])]]
lo, hi = (float(words[words.index(f"Salt2ExtinctionLaw.{k}_lambda") + 1]) / 10 for k in ("min", "max"))


def colour_law(l):
    """The SALT2 colour law: a polynomial of the reduced wavelength (0 at B, 1 at V), continued straight outside lo..hi (nm)."""
    B, V = 430.257, 542.855
    r = lambda x: (x - B) / (V - B)
    p = [1 - sum(coef), *coef]
    poly = lambda x: sum(a * x ** (k + 1) for k, a in enumerate(p))
    slope = lambda x: sum(a * (k + 1) * x ** k for k, a in enumerate(p))
    x, a, b = r(np.asarray(l, float)), r(lo), r(hi)
    return np.where(x < a, poly(a) + slope(a) * (x - a), np.where(x > b, poly(b) + slope(b) * (x - b), poly(x)))


def curve(name):
    rows = [l.split() for l in open(D / f"speclite/speclite/data/filters/{name}.ecsv") if not l.startswith("#")][1:]
    a = np.array(rows, float)
    x = np.arange(np.floor(a[0, 0] / 50) * 5 + 2.5, a[-1, 0] / 10, BIN)
    # The mean over each 5 nm.
    fine = np.arange(-BIN / 2 + 0.25, BIN / 2, 0.5)
    y = np.mean([np.interp(x + d, a[:, 0] / 10, a[:, 1], left=0, right=0) for d in fine], axis=0)
    keep = np.nonzero(y > 1e-3 * y.max())[0]
    s = slice(keep[0], keep[-1] + 1)
    return x[s], y[s] / y.max()


bands = {**{b: curve(f"sdss2010noatm-{b}") for b in "griz"}, "B": curve("bessell-B"), "R": curve("bessell-R")}

# 5 nm bins: the mean of what is in each.
edges = np.arange(lam[0], lam[-1] + 0.1, BIN)
mid = (edges[:-1] + edges[1:]) / 2


def binned(M):
    fine = np.linspace(-BIN / 2, BIN / 2, 11)
    w = np.r_[0.5, np.ones(9), 0.5] / 10
    return np.array([sum(wk * np.interp(mid + d, lam, row) for wk, d in zip(w, fine)) for row in M])


days = np.arange(t[0], t[-1] + 0.1, DAYS)
at = np.searchsorted(t, days)
S0, S1 = binned(M0)[at], binned(M1)[at]

C = 2.99792458e17  # nm/s


def mags(l, spec, band, z):
    """AB magnitude of f_lambda (SALT's unit, 1e-12 erg/s/cm2/A) at rest wavelengths l, seen through a band at redshift z."""
    x, s = bands[band]
    f = np.interp(x / (1 + z), l, spec) * 1e-12 * 10 / (1 + z)     # erg/s/cm2/nm
    return -2.5 * np.log10(np.sum(f * s * x) / np.sum(3.631e-20 * C / x * s))


def cubic(M, p):
    """Catmull-Rom between the days, as sim/sky/supernovae.ts does."""
    u = (p - days[0]) / DAYS
    k = min(max(int(u), 0), len(days) - 2)
    f = u - k
    a, b, c, d = (M[min(max(k + j, 0), len(days) - 1)] for j in (-1, 0, 1, 2))
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))


worst = {}
for z in (0.02, 0.3, 0.6, 0.9):
    for b in "griz":
        if not lam[0] < bands[b][0][0] / (1 + z) or bands[b][0][-1] / (1 + z) > lam[-1]:
            continue
        for p in np.arange(-12, 45, 1.0):
            for x1 in (-2, 0, 1):
                k = np.searchsorted(t, p)
                peak = mags(lam, M0[np.searchsorted(t, 0)], b, z)
                a = 10 ** (-0.4 * (mags(lam, np.maximum(M0[k] + x1 * M1[k], 1e-9), b, z) - peak))
                s = 10 ** (-0.4 * (mags(mid, np.maximum(cubic(S0, p) + x1 * cubic(S1, p), 1e-9), b, z) - peak))
                worst.setdefault((b, z), []).append(s - a)
for k, v in worst.items():
    print(k, f"rms {np.std(v):.4f} worst {np.max(np.abs(v)):.4f} of the peak flux")
bpeak = min(mags(lam, M0[np.searchsorted(t, p)], "B", 0) for p in (-1, 0, 1))
print("B (AB) at peak for x0 = 1:", round(bpeak, 3))


def num(v):
    s = f"{v:.3g}"
    return "0" if float(s) == 0 else s.replace("e-0", "e-").replace("0.", ".", 1) if s.startswith(("0.", "-0.")) else s.replace("e-0", "e-")


def table(M):
    return "[\n" + "".join("  [" + ",".join(num(v) for v in row) + "],\n" for row in M) + "]"


lines = [
    "// Written by tools/data/build_supernovae.py, which says where every number comes from. Do not edit.",
    "",
    "/** The SALT3 model of type Ia supernovae: days from the peak by wavelength (nm), 10⁻¹² erg s⁻¹ cm⁻² Å⁻¹ for x0 = 1, and the colour law CL. */",
    f"export const SALT3 = {{\n  day0: {int(days[0])}, days: {DAYS}, lambda0: {mid[0]}, dLambda: {BIN},",
    f"  /** B at the peak for x0 = 1, x1 = c = 0 (AB). */\n  peakB: {bpeak:.3f},",
    "  colourLaw: [" + ",".join(num(v) for v in colour_law(mid)) + "],",
    f"  m0: {table(S0)},",
    f"  m1: {table(S1)},",
    "}",
    "",
    "/** What each filter lets through, relative to its peak, every 5 nm from lambda0 (nm). */",
    "export const PASSBANDS = {",
    *[f"  {b}: {{ lambda0: {x[0]}, t: [" + ",".join(num(v) for v in y) + "] }," for b, (x, y) in bands.items()],
    "} as const",
    "",
]
OUT.write_text("\n".join(lines))
print(OUT, OUT.stat().st_size)
