"""Run CLASS (Newtonian gauge) and export everything the web app needs.

Output (under public/data/):
  manifest.json            grids, parameters, epochs, variable lists
  background.f32           background quantities on the shared ln(a) grid  [n_bg_vars x N_A]
  k/NNNN.f32               all perturbation variables for one k             [n_vars x N_A]
  map/<var>.f32            one variable for every k on the coarse grid      [N_K x N_MAP]

Conventions (Ma & Bertschinger 1995, as in CLASS):
  ds^2 = a^2 [ -(1+2 psi) dtau^2 + (1-2 phi) dx^2 ]
Normalisation: every k is rescaled so that the comoving curvature perturbation
  R = -phi - H theta_tot / k^2   equals +1 initially  (overdense <-> delta > 0, psi < 0).
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np
from classy import Class

sys.path.insert(0, str(Path(__file__).resolve().parent))
from settings import (  # noqa: E402
    A_MAX,
    A_MIN,
    CLASS_PERT,
    FIDUCIAL,
    K_MAX,
    K_MIN,
    K_PER_RUN,
    MAP_STRIDE,
    N_A,
    N_K,
)

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data"

FINE = 8  # oversampling factor before box-averaging onto the output grid


def cumtrapz0(y, x):
    out = np.zeros_like(y)
    out[1:] = np.cumsum(0.5 * (y[1:] + y[:-1]) * np.diff(x))
    return out


def box_resample(lna_native, values, lna_out):
    """Interpolate onto a FINE-times oversampled grid, then box-average onto lna_out.

    Well-resolved signals are unchanged; oscillations faster than the output spacing
    (late-time free-streaming at high k) are averaged instead of aliased.
    """
    d = lna_out[1] - lna_out[0]
    offs = (np.arange(FINE + 1) - FINE / 2) / FINE * d  # window of width d
    grid = lna_out[:, None] + offs[None, :]
    fine = np.interp(grid.ravel(), lna_native, values, left=np.nan, right=values[-1]).reshape(
        grid.shape
    )
    w = np.ones(FINE + 1)
    w[0] = w[-1] = 0.5
    return (fine * w).sum(axis=1) / w.sum()


def background_block(c: Class, lna):
    bg = c.get_background()
    th = c.get_thermodynamics()

    a_bg = 1.0 / (1.0 + bg["z"])
    o = np.argsort(a_bg)
    a_bg = a_bg[o]
    lna_bg = np.log(a_bg)
    tau_bg = bg["conf. time [Mpc]"][o]
    H_bg = bg["H [1/Mpc]"][o]
    rho = {s: bg[f"(.)rho_{s}"][o] for s in ("g", "b", "cdm", "ur", "lambda")}

    # thermodynamics (table starts at finite z; extrapolate deep in radiation era)
    a_th = th["scale factor a"]
    o2 = np.argsort(a_th)
    a_th = a_th[o2]
    lna_th = np.log(a_th)
    kap = th["kappa' [Mpc^-1]"][o2]
    xe = th["x_e"][o2]
    emk = th["exp(-kappa)"][o2]
    g = th["g [Mpc^-1]"][o2]
    cb2 = th["c_b^2"][o2]

    def th_interp(lna_q, arr, log=False, slope_from=20):
        """interp in ln a; below the table use a power-law fit to the first points."""
        ok = arr > 0 if log else np.ones_like(arr, dtype=bool)
        x_, y = lna_th[ok], (np.log(arr[ok]) if log else arr)
        out = np.interp(lna_q, x_, y)
        lo = lna_q < lna_th[0]
        if lo.any():
            if log:
                s = (y[slope_from] - y[0]) / (x_[slope_from] - x_[0])
                out[lo] = y[0] + s * (lna_q[lo] - x_[0])
            else:
                out[lo] = y[0]
        return np.exp(out) if log else out

    # sound horizon and diffusion scale on the (dense) background grid
    R_bg = 0.75 * rho["b"] / rho["g"]
    cs_bg = 1.0 / np.sqrt(3.0 * (1.0 + R_bg))
    rs_bg = cumtrapz0(cs_bg, tau_bg)
    kap_bg = th_interp(lna_bg, kap, log=True)
    integrand = (R_bg**2 / (1 + R_bg) + 16.0 / 15.0) / (6.0 * (1 + R_bg) * kap_bg)
    lamD_bg = np.sqrt(cumtrapz0(integrand, tau_bg))  # = 1/k_D

    rho_tot = sum(rho.values())
    res = {
        "a": np.exp(lna),
        "tau": np.interp(lna, lna_bg, tau_bg),
        "conf_H": np.exp(np.interp(lna, lna_bg, np.log(a_bg * H_bg))),
        "Omega_g": np.interp(lna, lna_bg, rho["g"] / rho_tot),
        "Omega_ur": np.interp(lna, lna_bg, rho["ur"] / rho_tot),
        "Omega_b": np.interp(lna, lna_bg, rho["b"] / rho_tot),
        "Omega_cdm": np.interp(lna, lna_bg, rho["cdm"] / rho_tot),
        "Omega_lambda": np.interp(lna, lna_bg, rho["lambda"] / rho_tot),
        "R_b": np.interp(lna, lna_bg, R_bg),
        "rs": np.interp(lna, lna_bg, rs_bg),
        "lambda_D": np.interp(lna, lna_bg, lamD_bg),
        "x_e": th_interp(lna, xe),
        "kappa_dot": th_interp(lna, kap, log=True),
        "exp_m_kappa": np.where(lna < lna_th[0], 0.0, np.interp(lna, lna_th, emk)),
        "visibility": np.where(lna < lna_th[0], 0.0, np.interp(lna, lna_th, g)),
        "cb2": th_interp(lna, cb2, log=True),
    }

    # checks against CLASS' own columns
    rs_class = bg["comov.snd.hrz."][o]
    i = np.searchsorted(a_bg, 1e-3)
    print(f"  r_s check at a=1e-3: ours {rs_bg[i]:.4f}  CLASS {rs_class[i]:.4f}")
    if "r_d" in th:
        j = np.searchsorted(a_th, 1 / 1090.0)
        print(
            f"  damping check z~1089: ours 2pi/k_D "
            f"{2 * np.pi * np.interp(lna_th[j], lna_bg, lamD_bg):.3f}"
            f"  CLASS r_d {th['r_d'][o2][j]:.3f}"
        )

    # background interpolators on native a for derived perturbation quantities
    interp = {
        "lna": lna_bg,
        "conf_H": np.log(a_bg * H_bg),
        "rho": {s: np.log(v) for s, v in rho.items()},
    }
    return res, interp, (a_bg, rho, tau_bg)


PRIM = {  # output name -> CLASS column
    "delta_g": "delta_g",
    "theta_g": "theta_g",
    "shear_g": "shear_g",
    "delta_b": "delta_b",
    "theta_b": "theta_b",
    "delta_c": "delta_cdm",
    "theta_c": "theta_cdm",
    "delta_ur": "delta_ur",
    "theta_ur": "theta_ur",
    "shear_ur": "shear_ur",
    "phi": "phi",
    "psi": "psi",
    "pol0_g": "G_g_0",
    "pol2_g": "G_g_2",
}
W = {"g": 1 / 3, "ur": 1 / 3, "b": 0.0, "c": 0.0}
RHO_KEY = {"g": "g", "ur": "ur", "b": "b", "c": "cdm"}

# variables stored per k (order matters: index in file)
VARS = [
    "delta_g",
    "delta_b",
    "delta_c",
    "delta_ur",
    "v_g",
    "v_b",
    "v_c",
    "v_ur",  # theta_i / k  (dimensionless)
    "shear_g",
    "shear_ur",
    "pol0_g",
    "pol2_g",
    "phi",
    "psi",
    "R",
    "Delta_g",
    "Delta_b",
    "Delta_c",
    "Delta_ur",
    "Delta_m",
    "Theta0psi",  # delta_g/4 + psi
]
MAP_VARS = [
    "delta_g",
    "delta_b",
    "delta_c",
    "delta_ur",
    "Delta_g",
    "Delta_b",
    "Delta_c",
    "Delta_ur",
    "Delta_m",
    "phi",
    "psi",
    "R",
    "Theta0psi",
    "v_g",
    "v_b",
    "v_c",
]


def map_fname(v: str) -> str:
    """Distinguish comoving density files on case-insensitive file systems."""
    return ("comov_" + v[len("Delta_") :]) if v.startswith("Delta_") else v


def derived_for_k(k, d, interp):
    lna = np.log(d["a"])
    cH = np.exp(np.interp(lna, interp["lna"], interp["conf_H"]))
    rho = {s: np.exp(np.interp(lna, interp["lna"], interp["rho"][RHO_KEY[s]])) for s in W}
    x = {name: np.asarray(d[col], dtype=float) for name, col in PRIM.items()}

    enth = {s: rho[s] * (1 + W[s]) for s in W}
    theta_tot = sum(enth[s] * x[f"theta_{s}"] for s in W) / sum(enth.values())
    R = -x["phi"] - cH * theta_tot / k**2
    norm = R[0]

    out = {}
    for s in W:
        out[f"delta_{s}"] = x[f"delta_{s}"]
        out[f"v_{s}"] = x[f"theta_{s}"] / k
        out[f"Delta_{s}"] = x[f"delta_{s}"] + 3 * cH * (1 + W[s]) * x[f"theta_{s}"] / k**2
    out["Delta_m"] = (rho["b"] * out["Delta_b"] + rho["c"] * out["Delta_c"]) / (rho["b"] + rho["c"])
    for nm in ("shear_g", "shear_ur", "pol0_g", "pol2_g", "phi", "psi"):
        out[nm] = x[nm]
    out["R"] = R
    out["Theta0psi"] = x["delta_g"] / 4 + x["psi"]
    return {kk: v / norm for kk, v in out.items()}, lna, norm


def main():
    t0 = time.time()
    lna = np.linspace(np.log(A_MIN), np.log(A_MAX), N_A)
    ks = np.geomspace(K_MIN, K_MAX, N_K)
    (OUT / "k").mkdir(parents=True, exist_ok=True)
    (OUT / "map").mkdir(parents=True, exist_ok=True)

    maps = {v: np.zeros((N_K, len(lna[::MAP_STRIDE])), dtype=np.float32) for v in MAP_VARS}
    norms = np.zeros(N_K)
    a_start = np.zeros(N_K)
    bg_block = derived = None

    for start in range(0, N_K, K_PER_RUN):
        kk = ks[start : start + K_PER_RUN]
        c = Class()
        c.set({**FIDUCIAL, **CLASS_PERT, "k_output_values": ",".join(f"{k:.10e}" for k in kk)})
        c.compute()
        if bg_block is None:
            print("background ...")
            bg_block, interp, _ = background_block(c, lna)
            derived = c.get_current_derived_parameters(
                [
                    "z_eq",
                    "z_rec",
                    "z_star",
                    "z_d",
                    "z_reio",
                    "conformal_age",
                    "rs_star",
                    "rs_d",
                    "tau_star",
                    "tau_rec",
                    "k_eq",
                    "100*theta_s",
                    "Omega_m",
                    "Omega_Lambda",
                    "age",
                    "h",
                ]
            )
        pts = c.get_perturbations()["scalar"]
        # CLASS sorts k_output_values; ours are already sorted
        for j, d in enumerate(pts):
            ik = start + j
            k = kk[j]
            vals, lna_nat, norm = derived_for_k(k, d, interp)
            norms[ik] = norm
            a_start[ik] = d["a"][0]
            arr = np.stack([box_resample(lna_nat, vals[v], lna) for v in VARS]).astype(np.float32)
            arr.tofile(OUT / "k" / f"{ik:04d}.f32")
            for v in MAP_VARS:
                maps[v][ik] = arr[VARS.index(v)][::MAP_STRIDE]
        c.struct_cleanup()
        print(f"  k {start:3d}-{start + len(kk) - 1:3d} done ({time.time() - t0:.1f}s)")

    for v, m in maps.items():
        m.tofile(OUT / "map" / f"{map_fname(v)}.f32")
    bg_names = list(bg_block.keys())
    np.stack([bg_block[n] for n in bg_names]).astype(np.float32).tofile(OUT / "background.f32")

    # epochs
    a_bg = bg_block["a"]
    om_m = bg_block["Omega_b"] + bg_block["Omega_cdm"]
    om_L = bg_block["Omega_lambda"]
    lnaL = np.interp(0.0, (om_L - om_m)[a_bg > 1e-3], np.log(a_bg[a_bg > 1e-3]))
    lnacc = np.interp(0.0, (2 * om_L - om_m)[a_bg > 1e-3], np.log(a_bg[a_bg > 1e-3]))
    z = lambda key: float(derived[key])  # noqa: E731
    epochs = [
        {
            "id": "eq",
            "label": "放射-物質等密度",
            "short": "eq",
            "a": 1 / (1 + z("z_eq")),
            "z": z("z_eq"),
        },
        {
            "id": "rec",
            "label": "再結合 (visibility 最大)",
            "short": "rec",
            "a": 1 / (1 + z("z_rec")),
            "z": z("z_rec"),
        },
        {
            "id": "drag",
            "label": "バリオンドラッグ終了",
            "short": "drag",
            "a": 1 / (1 + z("z_d")),
            "z": z("z_d"),
        },
        {
            "id": "reio",
            "label": "再電離 (中点)",
            "short": "reio",
            "a": 1 / (1 + z("z_reio")),
            "z": z("z_reio"),
        },
        {
            "id": "lambda",
            "label": "物質-Λ 等密度",
            "short": "Λ",
            "a": float(np.exp(lnaL)),
            "z": float(np.exp(-lnaL) - 1),
        },
    ]
    for e in epochs:
        e["tau"] = float(np.interp(np.log(e["a"]), lna, bg_block["tau"]))
    extra = {"a_acc": float(np.exp(lnacc)), "z_acc": float(np.exp(-lnacc) - 1)}

    manifest = {
        "generated": time.strftime("%Y-%m-%d %H:%M:%S"),
        "code": "CLASS (classy) " + getattr(__import__("classy"), "__version__", "?"),
        "params": FIDUCIAL,
        "class_settings": {k: v for k, v in CLASS_PERT.items()},
        "derived": {k: float(v) for k, v in derived.items()} | extra,
        "epochs": epochs,
        "grid": {
            "lna_min": float(lna[0]),
            "lna_max": float(lna[-1]),
            "N": N_A,
            "map_stride": MAP_STRIDE,
            "N_map": int(len(lna[::MAP_STRIDE])),
        },
        "k": [float(k) for k in ks],
        "k_start_a": [float(a) for a in a_start],
        "norm_R_class": [float(n) for n in norms],
        "vars": VARS,
        "map_vars": MAP_VARS,
        "background_vars": bg_names,
        "normalisation": "R(initial) = +1, R = -phi - conf_H*theta_tot/k^2",
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False))
    print(f"norm R_class range: {norms.min():.6f} .. {norms.max():.6f}")
    print(f"latest start a = {a_start.max():.3e}")
    print(f"done in {time.time() - t0:.1f}s -> {OUT}")


if __name__ == "__main__":
    main()
