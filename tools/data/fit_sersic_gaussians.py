"""Fit the two galaxy profiles the game draws as sums of round Gaussians.

A galaxy's light, I(r) = exp(-b_n ((r / r_e)^(1/n) - 1)) (Sersic; n = 1 the
exponential disc, n = 4 the de Vaucouleurs bulge), has no closed form once
it is blurred by a telescope. A sum of Gaussians does: each stays a
Gaussian, its covariance just grows (Hogg & Lang 2013, PASP 125, 719). This
fits the weights for a fixed ladder of widths by non-negative least squares
of the light in thin rings, out to R_MAX half-light radii (the light beyond
is left out and the total renormalised).

Prints the tables pasted in src/sim/optics/galaxy.ts, and how good they are.
Usage: python3 tools/data/fit_sersic_gaussians.py   (needs numpy, scipy)
"""
import numpy as np
from scipy.optimize import brentq, nnls
from scipy.special import gammainc


def fit(n, r_max, s_min, s_max, k):
    b = brentq(lambda b: gammainc(2 * n, b) - 0.5, 0.1, 20)
    light = lambda r: gammainc(2 * n, b * (r ** (1 / n)))  # fraction of the light within r (units of r_e)
    edges = np.concatenate([[0], np.geomspace(0.01, r_max, 400)])
    target = np.diff(light(edges)) / light(r_max)
    sig = np.geomspace(s_min, s_max, k)
    enc = lambda r, s: 1 - np.exp(-0.5 * (r / s) ** 2)
    A = np.stack([np.diff(enc(edges, s)) for s in sig], axis=1)
    w = 1 / np.sqrt(target + 1e-6)  # weigh rings by their share of the light
    a, _ = nnls(A * w[:, None], target * w)
    keep = a > 1e-5
    a, sig = a[keep] / a[keep].sum(), sig[keep]
    r = np.geomspace(0.05, r_max, 200)
    err = np.abs(sum(ai * enc(r, si) for ai, si in zip(a, sig)) - light(r) / light(r_max)).max()
    half = brentq(lambda r: sum(ai * enc(r, si) for ai, si in zip(a, sig)) - 0.5, 0.1, 5)
    print(f"n = {n}: {len(a)} Gaussians, largest error in the light within any radius {err:.4f}, half-light radius {half:.4f}")
    print("  weight:", ", ".join(f"{x:.5f}" for x in a))
    print("  sigma: ", ", ".join(f"{x:.5f}" for x in sig))


fit(1, 5, 0.08, 1.7, 7)
fit(4, 8, 0.012, 4.5, 9)
