"""Line-of-sight integration of the CMB anisotropies from CLASS Newtonian-gauge perturbations.

Temperature (our conventions, Ma & Bertschinger metric, x = k(τ0-τ)):
    Θ_ℓ(k) = ∫dτ { [g(δγ/4+ψ) + e^{-κ}(φ'+ψ')] j_ℓ(x) + (g θ_b/k) j_ℓ'(x) + (gΠ/16)[j_ℓ(x) + 3
j_ℓ''(x)] }
E-mode:
    Θ^E_ℓ(k) = sqrt((ℓ+2)!/(ℓ-2)!) ∫dτ (3/16) g Π  j_ℓ(x)/x²,        Π = F_γ2 + G_γ0 + G_γ2 =
2σ_γ + G_0 + G_2
Spectra:
    C_ℓ^{XY} = 4π ∫ dk/k  P_R(k) Θ^X_ℓ(k) Θ^Y_ℓ(k),      P_R = A_s (k/0.05 Mpc^-1)^{n_s-1}

Sources are built from CLASS output on a source k-grid, spline-interpolated in k onto a fine grid,
and integrated over two time regions (recombination: z 2500→300 with Δτ=0.5 Mpc; late: z<300
with Δτ=3 Mpc
for k<0.08 Mpc^-1 only). The result is compared with CLASS' own unlensed C_ℓ.
Output: public/data/cmb/
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
from classy import Class
from scipy.interpolate import CubicSpline
from scipy.special import spherical_jn

sys.path.insert(0, str(Path(__file__).resolve().parent))
from settings import CLASS_PERT, FIDUCIAL, K_PER_RUN  # noqa: E402

TRAPZ = getattr(np, "trapezoid", None) or np.trapz
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data" / "cmb"
T0_UK = 2.7255e6
K_PIVOT = 0.05
LMAX = 3750  # unlensed spectra are needed beyond 2500 for the lensing step

K_SRC = np.unique(np.concatenate([np.geomspace(1e-5, 5e-3, 40), np.linspace(5e-3, 0.36, 240)]))
K_FINE = np.concatenate([np.geomspace(1e-5, 2e-3, 120)[:-1], np.arange(2e-3, 0.35, 8e-5)])
K_LATE_MAX = 0.08  # late-time (z<300) sources only integrated below this k
Z_REC_START, Z_SPLIT = 2500.0, 300.0
DTAU_A, DTAU_B = 0.5, 3.0
A_ISW_SPLIT = 0.1  # early ISW: a < 0.1, late ISW: a > 0.1
SEL_ELLS = [
    2,
    5,
    10,
    20,
    30,
    50,
    80,
    120,
    160,
    220,
    300,
    400,
    540,
    680,
    800,
    1000,
    1200,
    1500,
    1800,
    2200,
]
# every order up to 40, log-spaced to 300, then Δl = 25 (acoustic period in order is ~300, so
# this resolves it)
ELLS = np.unique(
    np.concatenate(
        [
            np.arange(2, 41),
            np.round(np.geomspace(40, 300, 30)).astype(int),
            np.arange(300, LMAX + 1, 25),
            SEL_ELLS,
        ]
    )
)

COMPS_T = ["sw", "dop", "quad", "isw_early", "isw_late", "reio"]


def trap_weights(t):
    w = np.empty_like(t)
    w[1:-1] = 0.5 * (t[2:] - t[:-2])
    w[0] = 0.5 * (t[1] - t[0])
    w[-1] = 0.5 * (t[-1] - t[-2])
    return w


def run_class_sources(tA, tB, th):
    """Source functions on (K_SRC, tA) and (K_SRC, tB). Returns dict of arrays."""
    tau_th, g_th, emk_th = th
    gA, gB = np.interp(tA, tau_th, g_th), np.interp(tB, tau_th, g_th)
    eA, eB = np.interp(tA, tau_th, emk_th), np.interp(tB, tau_th, emk_th)
    names = ["sw", "dop", "quad", "isw", "E"]
    SA = {n: np.zeros((len(K_SRC), len(tA))) for n in names}
    SB = {n: np.zeros((len(K_SRC), len(tB))) for n in names}
    for s in range(0, len(K_SRC), K_PER_RUN):
        kk = K_SRC[s : s + K_PER_RUN]
        c = Class()
        c.set({**FIDUCIAL, **CLASS_PERT, "k_output_values": ",".join(f"{k:.10e}" for k in kk)})
        c.compute()
        for j, d in enumerate(c.get_perturbations()["scalar"]):
            k = kk[j]
            tau, idx = np.unique(d["tau [Mpc]"], return_index=True)
            get = lambda key, record=d, sample=idx: np.asarray(record[key])[sample]  # noqa: E731
            dg, thb, psi, phi = get("delta_g"), get("theta_b"), get("psi"), get("phi")
            Pi = 2 * get("shear_g") + get("G_g_0") + get("G_g_2")
            for t, g, e, S in ((tA, gA, eA, SA), (tB, gB, eB, SB)):
                interpolate = lambda y, output=t, native=tau: np.interp(output, native, y)  # noqa: E731
                # CLASS normalises to R = -1; multiply by -1 so that R = +1 (sign is irrelevant
                # for C_l)
                S["sw"][s + j] = -g * (interpolate(dg) / 4 + interpolate(psi))
                S["dop"][s + j] = -g * interpolate(thb) / k
                S["quad"][s + j] = -g * interpolate(Pi) / 16
                # differentiate on the uniform output grid (CLASS step sizes are irregular ->
                # noisy derivative)
                S["isw"][s + j] = -e * np.gradient(interpolate(phi + psi), t)
                S["E"][s + j] = -(3.0 / 16.0) * g * interpolate(Pi)
        c.struct_cleanup()
        print(f"  sources k {s}-{s + len(kk) - 1} done")
    return SA, SB


def bessel_tables(order, xmax, dx=0.05):
    x = np.arange(0.0, xmax + dx, dx)
    j = spherical_jn(order, x)
    jp = spherical_jn(order, x, derivative=True)
    jpp = np.empty_like(x)
    jx2 = np.empty_like(x)
    xs = x[1:]
    jpp[1:] = -2.0 / xs * jp[1:] + (order * (order + 1) / xs**2 - 1.0) * j[1:]
    jx2[1:] = j[1:] / xs**2
    jpp[0] = 2.0 / 15.0 if order == 2 else 0.0
    jx2[0] = 1.0 / 15.0 if order == 2 else 0.0
    return x, j, jp, jpp, jx2


def main():
    t0 = time.time()
    OUT.mkdir(parents=True, exist_ok=True)

    # ---------------- reference CLASS run: background, thermodynamics, C_l
    cref = Class()
    cref.set({**FIDUCIAL, "output": "tCl,pCl", "lensing": "no", "l_max_scalars": LMAX})
    cref.compute()
    der = cref.get_current_derived_parameters(
        ["conformal_age", "tau_star", "rs_star", "z_star", "tau_rec", "100*theta_s", "z_reio"]
    )
    tau0 = der["conformal_age"]
    th = cref.get_thermodynamics()
    o = np.argsort(th["conf. time [Mpc]"])
    tau_th = th["conf. time [Mpc]"][o]
    g_th, emk_th, _z_th = th["g [Mpc^-1]"][o], th["exp(-kappa)"][o], th["z"][o]
    bg = cref.get_background()
    ob = np.argsort(bg["conf. time [Mpc]"])
    tau_bg, z_bg = bg["conf. time [Mpc]"][ob], bg["z"][ob]
    tau_of_z = lambda z: float(np.interp(z, z_bg[::-1], tau_bg[::-1]))  # noqa: E731  (z_bg decreases with tau)
    z_of_tau = lambda t: np.interp(t, tau_bg, z_bg)  # noqa: E731
    raw = cref.raw_cl(LMAX)
    cref.struct_cleanup()

    tA = np.linspace(
        tau_of_z(Z_REC_START),
        tau_of_z(Z_SPLIT),
        int((tau_of_z(Z_SPLIT) - tau_of_z(Z_REC_START)) / DTAU_A) + 1,
    )
    tB = np.linspace(tau_of_z(Z_SPLIT), tau0, int((tau0 - tau_of_z(Z_SPLIT)) / DTAU_B) + 1)
    tau_split = tau_of_z(1 / A_ISW_SPLIT - 1)
    print(
        f"tau0={tau0:.1f}  region A {tA[0]:.1f}-{tA[-1]:.1f} ({len(tA)} pts)  region B "
        f"({len(tB)} pts)"
    )

    # ---------------- sources
    SA, SB = run_class_sources(tA, tB, (tau_th, g_th, emk_th))
    print(f"sources done ({time.time() - t0:.1f}s)")

    kB = K_FINE[K_FINE < K_LATE_MAX]
    FA = {n: CubicSpline(K_SRC, S, axis=0)(K_FINE).astype(np.float32) for n, S in SA.items()}
    FB = {n: CubicSpline(K_SRC, S, axis=0)(kB).astype(np.float32) for n, S in SB.items()}
    wA = trap_weights(tA).astype(np.float32)
    wB = trap_weights(tB).astype(np.float32)
    wB_early = wB * (tB < tau_split)
    wB_late = wB * (tB >= tau_split)

    # ---------------- LOS integral, order by order
    nk = len(K_FINE)
    xmax = K_FINE[-1] * tau0 + 1
    Pk = np.exp(FIDUCIAL["ln_A_s_1e10"]) * 1e-10 * (K_FINE / K_PIVOT) ** (FIDUCIAL["n_s"] - 1)
    cl = {f"tt_{c}": [] for c in COMPS_T}
    cl.update({"tt": [], "ee": [], "ee_rec": [], "ee_reio": [], "te": []})
    proj = []
    for order in ELLS:
        x_t, j_t, jp_t, jpp_t, jx2_t = bessel_tables(int(order), xmax)
        Th = {c: np.zeros(nk) for c in COMPS_T}
        ThE_rec, ThE_reio = np.zeros(nk), np.zeros(nk)
        mask = (K_FINE * tau0 >= 0.6 * order) if order >= 20 else np.ones(nk, bool)
        m = np.where(mask)[0]
        if len(m):
            x = (K_FINE[m, None] * (tau0 - tA[None, :])).astype(np.float32)
            J = np.interp(x, x_t, j_t)
            Th["sw"][m] = (FA["sw"][m] * J * wA).sum(1)
            Th["isw_early"][m] = (FA["isw"][m] * J * wA).sum(1)
            Th["quad"][m] = (FA["quad"][m] * (J + 3 * np.interp(x, x_t, jpp_t)) * wA).sum(1)
            Th["dop"][m] = (FA["dop"][m] * np.interp(x, x_t, jp_t) * wA).sum(1)
            ThE_rec[m] = (FA["E"][m] * np.interp(x, x_t, jx2_t) * wA).sum(1)
        mB = m[m < len(kB)]
        if len(mB):
            x = (kB[mB, None] * (tau0 - tB[None, :])).astype(np.float32)
            J = np.interp(x, x_t, j_t)
            Th["isw_early"][mB] += (FB["isw"][mB] * J * wB_early).sum(1)
            Th["isw_late"][mB] = (FB["isw"][mB] * J * wB_late).sum(1)
            Th["reio"][mB] = (
                ((FB["sw"][mB] + FB["quad"][mB]) * J * wB).sum(1)
                + (FB["dop"][mB] * np.interp(x, x_t, jp_t) * wB).sum(1)
                + (FB["quad"][mB] * 3 * np.interp(x, x_t, jpp_t) * wB).sum(1)
            )
            ThE_reio[mB] = (FB["E"][mB] * np.interp(x, x_t, jx2_t) * wB).sum(1)
        prefE = np.sqrt((order + 2.0) * (order + 1.0) * order * (order - 1.0))
        ThE_rec *= prefE
        ThE_reio *= prefE
        ThT = sum(Th.values())
        ThE = ThE_rec + ThE_reio

        integ = lambda a, b: 4 * np.pi * TRAPZ(Pk * a * b / K_FINE, K_FINE)  # noqa: E731
        for c in COMPS_T:
            cl[f"tt_{c}"].append(integ(Th[c], Th[c]))
        cl["tt"].append(integ(ThT, ThT))
        cl["ee"].append(integ(ThE, ThE))
        cl["ee_rec"].append(integ(ThE_rec, ThE_rec))
        cl["ee_reio"].append(integ(ThE_reio, ThE_reio))
        cl["te"].append(integ(ThT, ThE))
        if order in SEL_ELLS:
            proj.append(
                np.stack([ThT, *(Th[c] for c in COMPS_T), ThE, ThE_rec, ThE_reio]).astype(
                    np.float32
                )
            )
        if order % 100 == 0 or order < 3:
            print(f"  order={order:5d} ({time.time() - t0:.1f}s)")

    # ---------------- spectra on every order
    ell_all = np.arange(2, LMAX + 1)
    fac = lambda ll: ll * (ll + 1) / (2 * np.pi) * T0_UK**2  # noqa: E731
    D = {}
    for key, vals in cl.items():
        Dl = fac(ELLS) * np.array(vals)
        D[key] = CubicSpline(ELLS, Dl)(ell_all)
    # raw (dimensionless) unlensed C_l on every order, for pipeline/build_lensing.py
    np.savez(
        OUT / "cl_unlensed.npz",
        ell=ell_all,
        tt=D["tt"] / fac(ell_all),
        ee=D["ee"] / fac(ell_all),
        te=D["te"] / fac(ell_all),
    )
    lr = raw["ell"][2 : LMAX + 1]
    ref = {s: (fac(lr) * raw[s][2 : LMAX + 1]) for s in ("tt", "ee", "te")}

    tt_ratio = D["tt"] / ref["tt"] - 1
    ee_ratio = D["ee"] / ref["ee"] - 1
    print(
        f"TT vs CLASS: max |rel diff| order<=2000: {np.max(np.abs(tt_ratio[:1999])):.4f} "
        f" (rms {np.sqrt(np.mean(tt_ratio[:1999] ** 2)):.4f})"
    )
    print(f"EE vs CLASS: max |rel diff| 30<=order<=2000: {np.max(np.abs(ee_ratio[28:1999])):.4f}")
    te_scale = np.max(np.abs(ref["te"]))
    print(
        f"TE vs CLASS: max |diff|/max|TE| order<=2000: "
        f"{np.max(np.abs(D['te'] - ref['te'])[:1999]) / te_scale:.4f}"
    )

    tau_star, rs_star = der["tau_star"], der["rs_star"]
    meta = {
        "ell": ell_all.tolist(),
        "ell_sampled": ELLS.tolist(),
        "D": {k: np.round(v, 6).tolist() for k, v in D.items()},
        "D_class": {k: np.round(v, 6).tolist() for k, v in ref.items()},
        "tau0": tau0,
        "tau_star": tau_star,
        "rs_star": rs_star,
        "z_star": der["z_star"],
        "ell_A": float(np.pi * (tau0 - tau_star) / rs_star),
        "theta_s_100_class": der["100*theta_s"],
        "A_s": float(np.exp(FIDUCIAL["ln_A_s_1e10"]) * 1e-10),
        "n_s": FIDUCIAL["n_s"],
        "k_pivot": K_PIVOT,
        "T0_uK": T0_UK,
        "settings": {
            "K_LATE_MAX": K_LATE_MAX,
            "z_rec_start": Z_REC_START,
            "z_split": Z_SPLIT,
            "dtau_A": DTAU_A,
            "dtau_B": DTAU_B,
            "a_isw_split": A_ISW_SPLIT,
            "n_k_src": len(K_SRC),
            "n_k_fine": len(K_FINE),
            "n_ell_sampled": len(ELLS),
        },
        # projection data
        "sel_ell": SEL_ELLS,
        "proj_comps": ["total", *COMPS_T, "E", "E_rec", "E_reio"],
        "k_fine": K_FINE.tolist(),
    }
    np.stack(proj).astype(np.float32).tofile(OUT / "proj.f32")

    # source maps for display (recombination zoom + late ISW)
    sA = slice(None, None, 3)
    late_k = K_SRC < 0.05
    sB = slice(None, None, 10)
    meta["src_rec"] = {
        "comps": ["sw", "dop", "quad", "isw", "E"],
        "k": K_SRC.tolist(),
        "tau": tA[sA].tolist(),
        "z": z_of_tau(tA[sA]).tolist(),
        "g": np.interp(tA[sA], tau_th, g_th).tolist(),
        "emk": np.interp(tA[sA], tau_th, emk_th).tolist(),
    }
    np.stack([SA[c][:, sA] for c in meta["src_rec"]["comps"]]).astype(np.float32).tofile(
        OUT / "src_rec.f32"
    )
    meta["src_late"] = {
        "comps": ["isw", "sw"],
        "k": K_SRC[late_k].tolist(),
        "tau": tB[sB].tolist(),
        "z": z_of_tau(tB[sB]).tolist(),
        "g": np.interp(tB[sB], tau_th, g_th).tolist(),
        "emk": np.interp(tB[sB], tau_th, emk_th).tolist(),
    }
    np.stack([SB[c][late_k][:, sB] for c in meta["src_late"]["comps"]]).astype(np.float32).tofile(
        OUT / "src_late.f32"
    )
    meta["check"] = {
        "tt_max_rel_l2000": float(np.max(np.abs(tt_ratio[:1999]))),
        "tt_rms_rel_l2000": float(np.sqrt(np.mean(tt_ratio[:1999] ** 2))),
        "ee_max_rel_30_2000": float(np.max(np.abs(ee_ratio[28:1999]))),
        "te_max_absdiff_over_max_l2000": float(
            np.max(np.abs(D["te"] - ref["te"])[:1999]) / te_scale
        ),
    }
    meta["generated"] = time.strftime("%Y-%m-%d %H:%M:%S")
    (OUT / "meta.json").write_text(json.dumps(meta))
    print(f"done in {time.time() - t0:.1f}s -> {OUT}")


if __name__ == "__main__":
    main()
