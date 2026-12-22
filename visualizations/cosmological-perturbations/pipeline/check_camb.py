"""Cross-check the exported CLASS data against CAMB.

* CAMB evolves in the synchronous gauge comoving with CDM, so CAMB's delta_cdm is the
  gauge-invariant comoving density  Delta_c = delta_c^(N) + 3 H theta_c^(N) / k^2.
* Newtonian-gauge potentials are obtained from camb.symbolic (Psi_N, Phi_N).
Both codes are normalised by their own superhorizon value, so only the *shape* of
the time evolution is compared (sign/normalisation conventions differ).
Writes public/data/camb_check.json (used by the numerics page) and prints a summary.
"""

import json
import sys
from pathlib import Path

import camb
import numpy as np
from camb import symbolic as sym

sys.path.insert(0, str(Path(__file__).resolve().parent))
from settings import FIDUCIAL  # noqa: E402

D = Path(__file__).resolve().parents[1] / "public" / "data"
m = json.loads((D / "manifest.json").read_text())
N, V = m["grid"]["N"], m["vars"]
lna = np.linspace(m["grid"]["lna_min"], m["grid"]["lna_max"], N)

pars = camb.set_params(
    H0=100 * FIDUCIAL["h"],
    ombh2=FIDUCIAL["omega_b"],
    omch2=FIDUCIAL["omega_cdm"],
    ns=FIDUCIAL["n_s"],
    As=np.exp(FIDUCIAL["ln_A_s_1e10"]) * 1e-10,
    tau=FIDUCIAL["tau_reio"],
    mnu=0.0,
    num_massive_neutrinos=0,
    nnu=FIDUCIAL["N_ur"],
    standard_neutrino_neff=FIDUCIAL["N_ur"],
)
data = camb.get_background(pars)

ks_idx = [40, 100, 140, 180, 220]
z_eval = np.unique(np.concatenate([[0.0], np.geomspace(0.01, 1e5, 400)]))[::-1]
a_eval = 1 / (1 + z_eval)

report = []
for i in ks_idx:
    k = m["k"][i]
    ev = data.get_redshift_evolution(k, z_eval, ["delta_cdm", sym.Psi_N, sym.Phi_N])
    x = np.fromfile(D / "k" / f"{i:04d}.f32", dtype=np.float32).reshape(len(V), N)
    row = {"k": k}
    for name, col, ours in [("Delta_c", 0, "Delta_c"), ("psi", 1, "psi"), ("phi", 2, "phi")]:
        cm = ev[:, col]
        cl = np.interp(np.log(a_eval), lna, x[V.index(ours)])
        # Normalize the growing density today, the potentials at the earliest common epoch.
        ref = -1 if name == "Delta_c" else 0
        cm_n, cl_n = cm / cm[ref], cl / cl[ref]
        sel = a_eval > 1e-5
        scale = np.max(np.abs(cl_n[sel]))
        err = np.max(np.abs(cm_n[sel] - cl_n[sel])) / scale
        row[name] = float(err)
    report.append(row)
    print(
        f"k={k:.4e}  max|diff|/max  Delta_c={row['Delta_c']:.2e} "
        f"psi={row['psi']:.2e}  phi={row['phi']:.2e}"
    )

(D / "camb_check.json").write_text(json.dumps({"camb": camb.__version__, "rows": report}, indent=1))
