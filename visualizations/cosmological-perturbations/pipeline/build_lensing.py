"""CMB lensing: lensing potential C_l^{φφ} and lensed TT/EE/TE/BB from our unlensed spectra.

1. Lensing potential (Born approximation, Weyl potential Ψ_W = (φ+ψ)/2 in the MB metric):
       φ_lens(n) = -2 ∫_0^{χ*} dχ (χ*-χ)/(χ* χ) Ψ_W(χ n, τ0-χ)
   exact LOS for order < L_EXACT:  Θ^φ_l(k) = -2∫dχ (χ*-χ)/(χ*χ) Ψ_W(k,τ0-χ) j_l(kχ),  C_l =
4π∫dk/k P_R Θ²
   Limber for order >= L_EXACT:     C_l = ∫dχ [4(χ*-χ)²/(χ*²χ²)] (2π²/χ²) P_R(k)/k³
Ψ_W(k,τ0-χ)²,  k=(order+1/2)/χ
   Linear theory only (no halofit).
2. Lensed spectra: full-sky correlation-function method (Challinor & Lewis 2005), the same
expansion as
   CLASS lensing.c in its accurate (Gauss-Legendre) mode, with Wigner d^l_{mm'} from the generic
3-term recursion.
3. Validation: (a) our C^φφ vs CLASS; (b) our lensing routine applied to CLASS' own unlensed C_l
+ C^φφ vs
   CLASS lensed C_l; (c) the full pipeline (our unlensed + our C^φφ) vs CLASS lensed C_l.
Output: public/data/cmb/lensing.json
"""

from __future__ import annotations

import json
import sys
import time
from math import comb
from pathlib import Path

import numpy as np
from classy import Class
from scipy.special import roots_legendre, spherical_jn

sys.path.insert(0, str(Path(__file__).resolve().parent))
from settings import FIDUCIAL, K_PER_RUN  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data" / "cmb"
T0_UK = 2.7255e6
L_UNL, L_LENS = 3750, 2500  # CLASS (classy 3.4) also uses unlensed C_l up to 3750 for l_max=2500
L_EXACT = 40
K_LENS = np.geomspace(1e-5, 50.0, 180)
TRAPZ = getattr(np, "trapezoid", None) or np.trapz


# ------------------------------------------------------------------ Wigner d recursion
class WignerD:
    """Advance a Wigner small-d function by one angular order."""

    def __init__(self, m: int, mp: int, mu: np.ndarray):
        assert m >= abs(mp)
        self.m, self.mp, self.mu = m, mp, mu
        self.l0 = m
        self.order = -1
        self.cur = np.zeros_like(mu)
        self.prev = np.zeros_like(mu)
        c = np.sqrt((1 + mu) / 2)
        s = np.sqrt(np.clip((1 - mu) / 2, 0, None))
        self.start = np.sqrt(comb(2 * m, m + mp)) * c ** (m + mp) * s ** (m - mp)

    def step(self) -> np.ndarray:
        """advance to order+1 and return d^{order+1}"""
        order = self.order
        m, mp, mu = self.m, self.mp, self.mu
        if order + 1 < self.l0:
            new = np.zeros_like(mu)
        elif order + 1 == self.l0:
            new = self.start.copy()
        elif order == 0:  # only reached for m = mp = 0
            new = mu.copy()
        else:
            a = (2 * order + 1) * (order * (order + 1) * mu - m * mp)
            b = (order + 1) * np.sqrt((order * order - m * m) * (order * order - mp * mp))
            den = order * np.sqrt(((order + 1) ** 2 - m * m) * ((order + 1) ** 2 - mp * mp))
            new = (a * self.cur - b * self.prev) / den
        self.prev, self.cur, self.order = self.cur, new, order + 1
        return new


def lens_spectra(cl: dict, cpp: np.ndarray, lmax_unl: int, lmax_out: int):
    """Compute full-sky lensed spectra from dimensionless unlensed and lensing powers."""
    nmu = lmax_unl + 70
    nmu += nmu % 2
    mu, w = roots_legendre(nmu)
    mu_all = np.concatenate([mu, [1.0]])
    # --- pass 1: Cgl, Cgl2, sigma^2
    d11, d1m1 = WignerD(1, 1, mu_all), WignerD(1, -1, mu_all)
    Cgl = np.zeros_like(mu_all)
    Cgl2 = np.zeros_like(mu_all)
    for order in range(0, lmax_unl + 1):
        a, b = d11.step(), d1m1.step()
        if order >= 2:
            f = (2 * order + 1) * order * (order + 1) * cpp[order] / (4 * np.pi)
            Cgl += f * a
            Cgl2 += f * b
    sig2 = (Cgl[-1] - Cgl)[:-1]
    Cgl2 = Cgl2[:-1]
    # --- pass 2: lensed correlation functions
    pairs = [
        (0, 0),
        (1, 1),
        (1, -1),
        (2, 2),
        (2, -2),
        (2, 0),
        (3, 1),
        (3, -1),
        (3, -3),
        (4, 0),
        (4, -2),
        (4, -4),
    ]
    D = {p: WignerD(p[0], p[1], mu) for p in pairs}
    ksi, ksiX, ksip, ksim = (np.zeros_like(mu) for _ in range(4))
    for order in range(0, lmax_unl + 1):
        d = {p: D[p].step() for p in pairs}
        if order < 2:
            continue
        fac = order * (order + 1) / 4.0
        fac1 = (2 * order + 1) / (4 * np.pi)
        s1 = np.sqrt((order + 2) * (order + 1) * order * (order - 1))
        s2 = np.sqrt((order + 2) * (order - 1))
        s3 = np.sqrt(max((order + 3) * (order - 2), 0))
        s4 = np.sqrt(max((order + 4) * (order + 3) * (order - 2) * (order - 3), 0))
        s5 = np.sqrt(order * (order + 1))
        X000 = np.exp(-fac * sig2)
        Xp000 = -fac * X000
        X220 = 0.25 * s1 * X000
        X022 = X000 * (1 + sig2 * (1 + 0.5 * sig2))
        Xp022 = -(fac - 1) * X022
        X242 = 0.25 * s4 * X000
        X121 = -0.5 * s2 * X000 * (1 + 2.0 / 3.0 * sig2)
        X132 = -0.5 * s3 * X000 * (1 + 5.0 / 3.0 * sig2)
        ksi += (
            fac1
            * cl["tt"][order]
            * (
                X000**2 * d[(0, 0)]
                + Xp000**2 * d[(1, -1)] * Cgl2 * 8.0 / (order * (order + 1))
                + (Xp000**2 * d[(0, 0)] + X220**2 * d[(2, -2)]) * Cgl2**2
            )
        )
        ksiX += (
            fac1
            * cl["te"][order]
            * (
                X022 * X000 * d[(2, 0)]
                + Cgl2 * 2.0 * Xp000 / s5 * (X121 * d[(1, 1)] + X132 * d[(3, -1)])
                + 0.5
                * Cgl2**2
                * ((2 * Xp022 * Xp000 + X220**2) * d[(2, 0)] + X220 * X242 * d[(4, -2)])
            )
        )
        ksip += (
            fac1
            * cl["ee"][order]
            * (
                X022**2 * d[(2, 2)]
                + 2 * Cgl2 * X132 * X121 * d[(3, 1)]
                + Cgl2**2 * (Xp022**2 * d[(2, 2)] + X242 * X220 * d[(4, 0)])
            )
        )
        ksim += (
            fac1
            * cl["ee"][order]
            * (
                X022**2 * d[(2, -2)]
                + Cgl2 * (X121**2 * d[(1, -1)] + X132**2 * d[(3, -3)])
                + 0.5
                * Cgl2**2
                * (2 * Xp022**2 * d[(2, -2)] + X220**2 * d[(0, 0)] + X242**2 * d[(4, -4)])
            )
        )
    # --- pass 3: back to C_l
    E = {p: WignerD(p[0], p[1], mu) for p in [(0, 0), (2, 0), (2, 2), (2, -2)]}
    out = {k: np.zeros(lmax_out + 1) for k in ("tt", "te", "ee", "bb")}
    for order in range(0, lmax_out + 1):
        d = {p: E[p].step() for p in E}
        if order < 2:
            continue
        out["tt"][order] = 2 * np.pi * np.sum(w * ksi * d[(0, 0)])
        out["te"][order] = 2 * np.pi * np.sum(w * ksiX * d[(2, 0)])
        cp = np.sum(w * ksip * d[(2, 2)])
        cm = np.sum(w * ksim * d[(2, -2)])
        out["ee"][order] = np.pi * (cp + cm)
        out["bb"][order] = np.pi * (cp - cm)
    return out, {"sigma2": sig2, "mu": mu, "Cgl2": Cgl2}


def test_wigner():
    mu, w = roots_legendre(400)
    for m, mp in [(0, 0), (1, -1), (2, 2), (2, 0), (3, -1), (4, -4)]:
        D = WignerD(m, mp, mu)
        vals = [D.step() for _ in range(301)]
        for l1, l2 in [(m + 3, m + 3), (150, 150), (299, 300), (40, 41)]:
            got = np.sum(w * vals[l1] * vals[l2])
            want = 2 / (2 * l1 + 1) if l1 == l2 else 0
            assert abs(got - want) < 1e-10, (m, mp, l1, l2, got, want)
    # explicit values (same conventions as CLASS lensing.c)
    x = np.array([0.3])
    D = WignerD(2, -2, x)
    [D.step() for _ in range(3)]
    assert abs(D.cur[0] - (1 - 0.3) ** 2 / 4) < 1e-14
    D = WignerD(3, 1, x)
    [D.step() for _ in range(4)]
    assert abs(D.cur[0] - np.sqrt(15) / 8 * (1.3) ** 2 * 0.7) < 1e-14
    print("Wigner d recursion: orthogonality and explicit values OK")


def main():
    t0 = time.time()
    test_wigner()

    # ---------------- CLASS reference (unlensed to 3000, lensed to 2500, C^φφ)
    cref = Class()
    cref.set(
        {
            **FIDUCIAL,
            "output": "tCl,pCl,lCl",
            "lensing": "yes",
            "l_max_scalars": L_LENS,
            "accurate_lensing": 1,
        }
    )
    cref.compute()
    raw = cref.raw_cl(L_UNL)
    lensed_ref = cref.lensed_cl(L_LENS)
    der = cref.get_current_derived_parameters(["conformal_age", "tau_star", "z_star"])
    tau0, tau_star = der["conformal_age"], der["tau_star"]
    bg = cref.get_background()
    ob = np.argsort(bg["conf. time [Mpc]"])
    tau_bg, z_bg, H_bg = bg["conf. time [Mpc]"][ob], bg["z"][ob], bg["H [1/Mpc]"][ob]
    cref.struct_cleanup()
    chi_star = tau0 - tau_star
    print(f"chi* = {chi_star:.1f} Mpc ({time.time() - t0:.1f}s)")

    # ---------------- Weyl potential Ψ_W(k, τ) from CLASS (Newtonian gauge, default approximations)
    chi = np.linspace(2.0, chi_star, 2400)
    tau_c = tau0 - chi
    PsiW = np.zeros((len(K_LENS), len(chi)))
    for s in range(0, len(K_LENS), K_PER_RUN):
        kk = K_LENS[s : s + K_PER_RUN]
        c = Class()
        c.set(
            {
                **FIDUCIAL,
                "output": "mPk",
                "gauge": "newtonian",
                "P_k_max_1/Mpc": 1e-3,
                "k_output_values": ",".join(f"{k:.10e}" for k in kk),
            }
        )
        c.compute()
        for j, d in enumerate(c.get_perturbations()["scalar"]):
            t, idx = np.unique(d["tau [Mpc]"], return_index=True)
            pw = 0.5 * (np.asarray(d["phi"])[idx] + np.asarray(d["psi"])[idx])
            PsiW[s + j] = -np.interp(tau_c, t, pw)  # CLASS normalisation R = -1 -> R = +1
        c.struct_cleanup()
    print(f"Weyl potential on {len(K_LENS)} k ({time.time() - t0:.1f}s)")
    lnk = np.log(K_LENS)
    PR = lambda k: np.exp(FIDUCIAL["ln_A_s_1e10"]) * 1e-10 * (k / 0.05) ** (FIDUCIAL["n_s"] - 1)  # noqa: E731
    W = -2 * (chi_star - chi) / (chi_star * chi)
    wchi = np.gradient(chi)

    def psi_at(kq, i):
        """Log-k interpolation with an inverse-square tail beyond the table."""
        v = np.interp(np.log(kq), lnk, PsiW[:, i])
        hi = kq > K_LENS[-1]
        v[hi] = PsiW[-1, i] * (K_LENS[-1] / kq[hi]) ** 2
        return v

    # ---------------- C^φφ: Limber
    ells = np.arange(0, L_UNL + 1)
    cpp = np.zeros(L_UNL + 1)
    Lg = ells[2:].astype(float)
    integ = np.zeros((len(Lg), len(chi)))
    for i in range(len(chi)):
        kq = (Lg + 0.5) / chi[i]
        integ[:, i] = W[i] ** 2 * 2 * np.pi**2 / chi[i] ** 2 * PR(kq) / kq**3 * psi_at(kq, i) ** 2
    cpp_limber = (integ * wchi).sum(1)
    cpp[2:] = cpp_limber

    # ---------------- C^φφ: exact LOS for order < L_EXACT
    kf = np.geomspace(1e-5, 0.3, 2500)
    PsiF = np.stack(
        [np.interp(np.log(kf), lnk, PsiW[:, i]) for i in range(len(chi))], axis=1
    )  # (nk, nchi)
    x = kf[:, None] * chi[None, :]
    for order in range(2, L_EXACT):
        Th = (W * PsiF * spherical_jn(order, x) * wchi).sum(1)
        cpp[order] = 4 * np.pi * TRAPZ(PR(kf) * Th**2 / kf, kf)
    print(
        f"C^pp: exact/Limber at order={L_EXACT - 1}: "
        f"{cpp[L_EXACT - 1] / cpp_limber[L_EXACT - 3]:.4f} ({time.time() - t0:.1f}s)"
    )

    pp_ref = raw["pp"][: L_UNL + 1]
    r = cpp[2:] / pp_ref[2:] - 1
    print(
        "C^pp vs CLASS:",
        {L: round(float(r[L - 2]), 4) for L in (2, 10, 30, 39, 40, 100, 300, 1000, 2000)},
    )

    # ---------------- lensing: (b) CLASS unlensed + CLASS φφ through our routine
    cl_class = {k: raw[k][: L_UNL + 1] for k in ("tt", "ee", "te")}
    lc_b, _ = lens_spectra(cl_class, pp_ref, L_UNL, L_LENS)
    print(f"lensing routine (CLASS inputs) done ({time.time() - t0:.1f}s)")
    # ---------------- (c) our unlensed + our φφ
    u = np.load(OUT / "cl_unlensed.npz")
    cl_ours = {k: np.concatenate([[0, 0], u[k]])[: L_UNL + 1] for k in ("tt", "ee", "te")}
    lc_c, aux = lens_spectra(cl_ours, cpp, L_UNL, L_LENS)
    print(f"lensing (our inputs) done ({time.time() - t0:.1f}s)")

    order = np.arange(2, L_LENS + 1)
    fac = order * (order + 1) / (2 * np.pi) * T0_UK**2
    ref = {k: lensed_ref[k][2 : L_LENS + 1] * fac for k in ("tt", "ee", "te", "bb")}

    def stats(lc, name):
        out = {}
        for k in ("tt", "ee", "bb"):
            rr = lc[k][2:] * fac / ref[k] - 1
            sel = order >= 30
            out[k] = float(np.max(np.abs(rr[sel & (order <= 2000)])))
        te = lc["te"][2:] * fac
        out["te"] = float(np.max(np.abs(te - ref["te"])[order <= 2000]) / np.max(np.abs(ref["te"])))
        print(name, {k: round(v, 5) for k, v in out.items()})
        return out

    chk_b = stats(lc_b, "routine check (CLASS inputs), max rel diff 30<=order<=2000:")
    chk_c = stats(lc_c, "full pipeline (our inputs),     max rel diff 30<=order<=2000:")

    # deflection rms and Limber kernel map (fraction of C^φφ_l per unit z) for display
    defl_rms = np.sqrt(
        np.sum((2 * ells[2:] + 1) * ells[2:] * (ells[2:] + 1) * cpp[2:]) / (4 * np.pi)
    )
    z_chi = np.interp(tau_c, tau_bg, z_bg)
    H_chi = np.interp(tau_c, tau_bg, H_bg)
    map_l = np.unique(np.round(np.geomspace(10, L_UNL, 60)).astype(int))
    zgrid = np.geomspace(0.02, 20, 160)
    frac = []
    for L in map_l:
        dz = integ[L - 2] / H_chi  # dC/dz = dC/dχ · dχ/dz,  dχ/dz = 1/H
        tot = (integ[L - 2] * wchi).sum()
        o = np.argsort(z_chi)
        frac.append(np.interp(zgrid, z_chi[o], (dz / tot)[o]))

    def sig(
        a,
    ):  # round to 7 significant digits (fixed decimals would destroy the tiny low-order BB)
        return [float(f"{v:.7g}") for v in np.asarray(a)]

    def D(arr):
        return sig(arr[2 : L_LENS + 1] * fac)

    lp = ells[2 : L_UNL + 1]
    out = {
        "ell": order.tolist(),
        "lensed": {k: D(lc_c[k]) for k in ("tt", "ee", "te", "bb")},
        "lensed_class": {k: sig(ref[k]) for k in ("tt", "ee", "te", "bb")},
        "lensed_classinputs": {k: D(lc_b[k]) for k in ("tt", "ee", "te", "bb")},
        "pp_ell": lp.tolist(),
        "pp": (lp**2 * (lp + 1) ** 2 / (2 * np.pi) * cpp[2:]).tolist(),
        "pp_class": (lp**2 * (lp + 1) ** 2 / (2 * np.pi) * pp_ref[2:]).tolist(),
        "L_exact": L_EXACT,
        "deflection_rms_arcmin": float(defl_rms * 180 * 60 / np.pi),
        "kernel_map": {
            "ell": map_l.tolist(),
            "z": zgrid.tolist(),
            "frac": np.round(np.array(frac), 8).tolist(),
        },
        "check_routine": chk_b,
        "check_pipeline": chk_c,
        "chi_star": chi_star,
        "nonlinear": "none (linear theory)",
        "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    (OUT / "lensing.json").write_text(json.dumps(out))
    print(
        f"deflection rms = {out['deflection_rms_arcmin']:.2f} arcmin; done in "
        f"{time.time() - t0:.1f}s"
    )


if __name__ == "__main__":
    main()
