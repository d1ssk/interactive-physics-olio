"""Tensor perturbations (gravitational waves): time evolution per k + line-of-sight C_l (TT, EE,
BB, TE).

Metric  ds² = a²[-dτ² + (δ_ij + h_ij) dx^i dx^j],  h_ij = h₊ e⁺_ij + h× e^×_ij  (transverse
traceless)
GW eq.  h'' + 2ℋh' + k²h = 16πG a² Π^T   (Π^T: tensor anisotropic stress of free-streaming ν and
photons)

CLASS conventions (perturbations.c / transfer.c, flat limit), which we follow exactly:
  h_ini = 1/√6 (we also store h/h_ini)
  S_T = -h' e^{-κ} + g P,   S_P = √6 g P,
  P = -(F0/10 + F2/7 + 3F4/70 - 3G0/5 + 6G2/7 - 3G4/70)/√6   (tight coupling: P = -h'/(3κ'))
  NB: classy >= 3.4 outputs the Legendre coefficients F_ℓ, G_ℓ (columns F_g_ℓ, G_g_ℓ) and uses
1/7·F_2;
      CLASS 3.3 used the shear σ = F_2/2 with 2/7·σ. Using 2/7 with the 3.4 output over-weights F_2
      (this showed up as a 40-100% excess of the tensor EE/BB reionization bump vs CLASS and CAMB).
  Δ^T_l = ∫dτ S_T sqrt(3/8 (order+2)!/(order-2)!) j_l/x²
  Δ^E_l = ∫dτ S_P (1/4)(-j_l + j_l'' + 2j_l/x² + 4j_l'/x)
  Δ^B_l = ∫dτ S_P (1/2)(j_l' + 2j_l/x)
  C_l^XY = 4π ∫ dk/k P_t(k) Δ^X Δ^Y,   P_t = r A_s (k/k*)^{n_t}
Our spectra are stored for r = 1, n_t = 0 (C_l^T ∝ r).
Output: public/data/tensor/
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
from build_data import box_resample  # noqa: E402
from settings import A_MAX, A_MIN, FIDUCIAL, K_PER_RUN, MAP_STRIDE, N_A  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data" / "tensor"
T0_UK = 2.7255e6
TRAPZ = getattr(np, "trapezoid", None) or np.trapz
R_REF = 0.1
LMAX_T = 600

BASE = {
    **FIDUCIAL,
    "modes": "s,t",
    "r": R_REF,
    "n_t": 0.0,
    "alpha_t": 0.0,
    "output": "tCl,pCl",
    "l_max_scalars": 50,
    "l_max_tensors": 50,
    "radiation_streaming_approximation": 3,
    "ur_fluid_approximation": 3,
    "start_small_k_at_tau_c_over_tau_h": 3e-7,
}
TVARS = ["h", "hdot_k", "F_g_0", "F_g_2", "G_g_0", "G_g_2", "F_ur_0", "F_ur_2", "h_nonu", "P"]
# after recombination the sources oscillate in k with period 2π/τ (≈4.4e-4 Mpc^-1 today): sample
# densely
K_SRC = np.unique(np.concatenate([np.geomspace(1e-5, 2e-3, 40), np.arange(2e-3, 0.1, 1e-4)]))
K_FINE = np.concatenate([np.geomspace(1e-5, 2e-3, 120)[:-1], np.arange(2e-3, 0.08, 8e-5)])
ELLS = np.unique(np.concatenate([np.arange(2, 41), np.arange(40, LMAX_T + 1, 10)]))


def run_tensor(ks, extra=None):
    """CLASS tensor perturbations for the given k (sorted); returns list of dicts."""
    out = []
    for s in range(0, len(ks), K_PER_RUN):
        kk = ks[s : s + K_PER_RUN]
        c = Class()
        c.set({**BASE, **(extra or {}), "k_output_values": ",".join(f"{k:.10e}" for k in kk)})
        c.compute()
        out += c.get_perturbations()["tensor"]
        c.struct_cleanup()
    return out


def P_source(d, kap_of_tau):
    tau = np.asarray(d["tau [Mpc]"])
    F0, F2, F4 = (np.asarray(d[f"F_g_{i}"]) for i in (0, 2, 4))
    G0, G2, G4 = (np.asarray(d[f"G_g_{i}"]) for i in (0, 2, 4))
    P = -(F0 / 10 + F2 / 7 + 3 * F4 / 70 - 3 * G0 / 5 + 6 * G2 / 7 - 3 * G4 / 70) / np.sqrt(6)
    tca = (F2 == 0) & (G2 == 0)  # hierarchy not yet evolved: tight-coupling solution
    P[tca] = -np.asarray(d["Hdot (gwdot)"])[tca] / (3 * kap_of_tau(tau[tca]))
    return P


def main():
    t0 = time.time()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "k").mkdir(exist_ok=True)

    # ---------------- references: CLASS tensor-only C_l = (s,t) - (s)
    def cls(modes_t: bool):
        c = Class()
        p = {**FIDUCIAL, "output": "tCl,pCl", "lensing": "no", "l_max_scalars": LMAX_T}
        if modes_t:
            p.update(
                {"modes": "s,t", "r": R_REF, "n_t": 0.0, "alpha_t": 0.0, "l_max_tensors": LMAX_T}
            )
        c.set(p)
        c.compute()
        r = c.raw_cl(LMAX_T)
        extra = {}
        if not modes_t:
            th = c.get_thermodynamics()
            o = np.argsort(th["conf. time [Mpc]"])
            extra = {
                "tau": th["conf. time [Mpc]"][o],
                "g": th["g [Mpc^-1]"][o],
                "emk": th["exp(-kappa)"][o],
                "kap": th["kappa' [Mpc^-1]"][o],
                "z": th["z"][o],
                "der": c.get_current_derived_parameters(["conformal_age", "tau_star"]),
            }
            bg = c.get_background()
            ob = np.argsort(bg["conf. time [Mpc]"])
            extra["bg_tau"], extra["bg_z"] = bg["conf. time [Mpc]"][ob], bg["z"][ob]
        c.struct_cleanup()
        return r, extra

    r_st, _ = cls(True)
    r_s, th = cls(False)
    ref = {
        k: (r_st[k] - r_s[k])[: LMAX_T + 1] / R_REF for k in ("tt", "ee", "bb", "te")
    }  # per unit r
    tau0 = th["der"]["conformal_age"]
    lkap = lambda t: np.exp(np.interp(t, th["tau"], np.log(th["kap"])))  # noqa: E731
    tau_of_z = lambda z: float(np.interp(z, th["bg_z"][::-1], th["bg_tau"][::-1]))  # noqa: E731
    print(f"references done ({time.time() - t0:.1f}s)")

    # ---------------- (1) time evolution on the explorer k grid
    import os

    skip_evol = os.environ.get("SKIP_EVOL") == "1"
    m = json.loads((ROOT / "public" / "data" / "manifest.json").read_text())
    ks = np.array(m["k"])
    lna = np.linspace(np.log(A_MIN), np.log(A_MAX), N_A)
    pert = [] if skip_evol else run_tensor(ks)
    pert_nonu = [] if skip_evol else run_tensor(ks, {"tensor method": "photons"})
    hmap = np.zeros((len(ks), len(lna[::MAP_STRIDE])), dtype=np.float32)
    for i, (d, dn) in enumerate(zip(pert, pert_nonu, strict=False)):
        a = np.asarray(d["a"])
        lna_n, idx = np.unique(np.log(a), return_index=True)
        h0 = d["H (gw)"][0]
        get = lambda key, dd=d, ii=idx: np.asarray(dd[key])[ii]  # noqa: E731
        P = P_source(d, lkap)[idx]
        an, idn = np.unique(np.log(np.asarray(dn["a"])), return_index=True)
        cols = {
            "h": get("H (gw)") / h0,
            "hdot_k": get("Hdot (gwdot)") / h0 / ks[i],
            "F_g_0": get("F_g_0") / h0,
            "F_g_2": get("F_g_2") / h0,
            "G_g_0": get("G_g_0") / h0,
            "G_g_2": get("G_g_2") / h0,
            "F_ur_0": get("F_ur_0") / h0,
            "F_ur_2": get("F_ur_2") / h0,
            "P": P / h0,
        }
        arr = [
            box_resample(lna_n, cols[v], lna)
            if v != "h_nonu"
            else box_resample(an, np.asarray(dn["H (gw)"])[idn] / dn["H (gw)"][0], lna)
            for v in TVARS
        ]
        arr = np.stack(arr).astype(np.float32)
        arr.tofile(OUT / "k" / f"{i:04d}.f32")
        hmap[i] = arr[0][::MAP_STRIDE]
    if not skip_evol:
        hmap.tofile(OUT / "map_h.f32")
    print(f"tensor evolution for {len(ks)} k done ({time.time() - t0:.1f}s)")

    # ---------------- (2) line-of-sight C_l
    tA = np.linspace(tau_of_z(2500), tau_of_z(300), int((tau_of_z(300) - tau_of_z(2500)) / 0.5) + 1)
    tB = np.linspace(tau_of_z(300), tau0, int((tau0 - tau_of_z(300)) / 3.0) + 1)
    t = np.concatenate([tA, tB[1:]])
    w = np.empty_like(t)
    w[1:-1] = 0.5 * (t[2:] - t[:-2])
    w[0] = 0.5 * (t[1] - t[0])
    w[-1] = 0.5 * (t[-1] - t[-2])
    g = np.interp(t, th["tau"], th["g"])
    emk = np.interp(t, th["tau"], th["emk"])
    ST = np.zeros((len(K_SRC), len(t)))
    SP = np.zeros((len(K_SRC), len(t)))
    for j, d in enumerate(run_tensor(K_SRC)):
        tau, idx = np.unique(np.asarray(d["tau [Mpc]"]), return_index=True)
        P = P_source(d, lkap)[idx]
        hd = np.asarray(d["Hdot (gwdot)"])[idx]
        Pt = np.interp(t, tau, P)
        ST[j] = -np.interp(t, tau, hd) * emk + g * Pt
        SP[j] = np.sqrt(6) * g * Pt
    FT = CubicSpline(K_SRC, ST, axis=0)(K_FINE)
    FP = CubicSpline(K_SRC, SP, axis=0)(K_FINE)
    print(f"tensor sources done ({time.time() - t0:.1f}s)")

    As = np.exp(FIDUCIAL["ln_A_s_1e10"]) * 1e-10
    Pt_k = 1.0 * As * (K_FINE / 0.05) ** 0.0  # r = 1, n_t = 0
    cl = {k: [] for k in ("tt", "ee", "bb", "te")}
    xmax = K_FINE[-1] * tau0 + 1
    x_t = np.arange(0.0, xmax + 0.05, 0.05)
    transfers = []
    for order in ELLS:
        j = spherical_jn(int(order), x_t)
        jp = spherical_jn(int(order), x_t, derivative=True)
        xs = np.where(x_t > 0, x_t, 1.0)
        jpp = np.where(
            x_t > 0,
            -2 / xs * jp + (order * (order + 1) / xs**2 - 1) * j,
            (2.0 / 15.0 if order == 2 else 0.0),
        )
        jx2 = np.where(x_t > 0, j / xs**2, (1.0 / 15.0 if order == 2 else 0.0))
        jx1 = np.where(x_t > 0, j / xs, 0.0)
        radT = np.sqrt(3.0 / 8.0 * (order + 2) * (order + 1) * order * (order - 1)) * jx2
        radE = 0.25 * (-j + jpp + 2 * jx2 + 4 * np.where(x_t > 0, jp / xs, 0.0))
        radB = 0.5 * (jp + 2 * jx1)
        x = K_FINE[:, None] * (tau0 - t[None, :])
        kernel_t = np.interp(x, x_t, radT) * w
        DT = (FT * kernel_t).sum(1)
        scattering = (FP * kernel_t).sum(1) / np.sqrt(6)
        pol = []
        for radial in (radE, radB):
            integrand = FP * np.interp(x, x_t, radial)
            # The two trapezoidal integrals share the endpoint at z = 300.
            rec = TRAPZ(integrand[:, : len(tA)], tA, axis=1)
            late = TRAPZ(integrand[:, len(tA) - 1 :], tB, axis=1)
            pol.append((rec + late, rec, late))
        (DE, e_rec, e_late), (DB, b_rec, b_late) = pol
        transfers.append(
            np.stack(
                (DT, DE, DB, DT - scattering, scattering, e_rec, e_late, b_rec, b_late)
            ).astype("<f4")
        )
        integrate_power = lambda a_, b_: 4 * np.pi * TRAPZ(Pt_k * a_ * b_ / K_FINE, K_FINE)  # noqa: E731
        cl["tt"].append(integrate_power(DT, DT))
        cl["ee"].append(integrate_power(DE, DE))
        cl["bb"].append(integrate_power(DB, DB))
        cl["te"].append(integrate_power(DT, DE))
    np.savez_compressed(
        OUT / "projection.npz",
        k=K_FINE,
        ell=ELLS,
        transfer=np.stack(transfers),
        components=["T", "E", "B", "metric", "scattering", "E_rec", "E_reio", "B_rec", "B_reio"],
    )
    ell = np.arange(2, LMAX_T + 1)
    fac = ell * (ell + 1) / (2 * np.pi) * T0_UK**2
    D = {k: CubicSpline(ELLS, fac[ELLS - 2] * np.array(v))(ell) for k, v in cl.items()}
    Dref = {k: fac * ref[k][2:] for k in ref}
    chk = {}
    for k in ("tt", "ee", "bb"):
        rr = D[k] / Dref[k] - 1
        sel = ell <= 400
        chk[k] = float(np.max(np.abs(rr[sel])))
    chk["te"] = float(np.max(np.abs(D["te"] - Dref["te"])[ell <= 400]) / np.max(np.abs(Dref["te"])))
    print(
        "tensor C_l vs CLASS (per unit r), max rel diff order<=400:",
        {k: round(v, 4) for k, v in chk.items()},
    )
    for L in (2, 10, 50, 100, 200, 400):
        print(
            f"  order={L}: TT {D['tt'][L - 2] / Dref['tt'][L - 2]:.4f} EE "
            f"{D['ee'][L - 2] / Dref['ee'][L - 2]:.4f} BB {D['bb'][L - 2] / Dref['bb'][L - 2]:.4f}"
        )

    # independent check with CAMB (tensor modes, same parameters, r = R_REF, n_t = 0)
    import camb

    F = FIDUCIAL
    cp = camb.set_params(
        H0=100 * F["h"],
        ombh2=F["omega_b"],
        omch2=F["omega_cdm"],
        ns=F["n_s"],
        As=As,
        tau=F["tau_reio"],
        mnu=0,
        num_massive_neutrinos=0,
        nnu=F["N_ur"],
        WantTensors=True,
        lmax=LMAX_T + 100,
    )
    cp.InitPower.set_params(As=As, ns=F["n_s"], r=R_REF, nt=0, pivot_tensor=0.05)
    ct = camb.get_results(cp).get_tensor_cls(LMAX_T, CMB_unit="muK")
    Dcamb = {k: ct[2 : LMAX_T + 1, i] / R_REF for i, k in enumerate(("tt", "ee", "bb", "te"))}
    chk_camb = {
        k: float(np.max(np.abs(D[k] / Dcamb[k] - 1)[ell <= 400])) for k in ("tt", "ee", "bb")
    }
    print(
        "tensor C_l vs CAMB, max rel diff order<=400:",
        {k: round(v, 4) for k, v in chk_camb.items()},
    )
    sig = lambda a_: [float(f"{v:.7g}") for v in np.asarray(a_)]  # noqa: E731
    meta = {
        "vars": TVARS,
        "k": ks.tolist(),
        "grid": m["grid"],
        "ell": ell.tolist(),
        "D_r1": {k: sig(v) for k, v in D.items()},
        "D_class_r1": {k: sig(v) for k, v in Dref.items()},
        "check": chk,
        "check_camb": chk_camb,
        "D_camb_r1": {k: sig(v) for k, v in Dcamb.items()},
        "n_t": 0.0,
        "h_ini_class": 1 / np.sqrt(6),
        "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    (OUT / "meta.json").write_text(json.dumps(meta))
    print(f"done in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
