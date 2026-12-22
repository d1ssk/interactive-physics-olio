"""Compile a private CLASS 3.4.2 CLI with additional output columns (TAM hierarchy).

Only output statements are added; no equations or approximation switches are patched.
The native TCA outputs for the quadrupoles are retained; higher orders vanish at
the order of the tight coupling approximation used by the solver.
"""

import argparse
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from settings import CLASS_PERT, FIDUCIAL

LMAX = 8
ROOT = Path(__file__).resolve().parents[1]


def patch_output(source):
    file = source / "source" / "perturbations.c"
    code = file.read_text()
    for mode in ("scalar", "tensor"):
        cols = {"T": "l3_g" if mode == "scalar" else "l2_g", "E": "E2"}
        if mode == "tensor":
            cols["B"] = "B2"
        titles, values = [], []
        for label, index in cols.items():
            base = 3 if index == "l3_g" else 2
            for ell in range(3, LMAX + 1):
                titles.append(f'class_store_columntitle(ppt->{mode}_titles,"{label}{ell}",_TRUE_);')
                exact = (
                    "ppw->approx[ppw->index_ap_tca]==tca_off && "
                    "ppw->approx[ppw->index_ap_rsa]==rsa_off"
                )
                expr = f"({exact} ? y[ppw->pv->index_pt_{index}+{ell - base}] : 0.)"
                values.append(f"class_store_double(dataptr,{expr},_TRUE_,storeidx);")
        title = (
            f'class_store_columntitle(ppt->{mode}_titles,"E_g_2",_TRUE_);'
            if mode == "scalar"
            else 'class_store_columntitle(ppt->tensor_titles,"Theta_2",_TRUE_);'
        )
        if code.count(title) != 1:
            raise ValueError(f"Unexpected CLASS output title in {mode} hierarchy")
        code = code.replace(title, title + "\n" + "\n".join(titles))
        # Scope the insertion to the TAM case of the matching species output block.
        start = (
            code.index("class_store_double(dataptr, E2, _TRUE_, storeidx);")
            if (mode == "scalar")
            else code.index("class_store_double(dataptr, l4_g, _TRUE_, storeidx);")
        )
        anchor = (
            "class_store_double(dataptr, E2, _TRUE_, storeidx);"
            if mode == "scalar"
            else "class_store_double(dataptr, l2_g, _TRUE_, storeidx);"
        )
        end = code.index(anchor, start) + len(anchor)
        code = code[:end] + "\n" + "\n".join(values) + code[end:]
    file.write_text(code)


def sample(file, grid, k, norm, tensor):
    head = next(s for s in file.read_text().splitlines() if "1:tau" in s)
    names = re.findall(r"\d+:\s*(.*?)\s*(?=\d+:|$)", head)
    table = dict(zip(names, np.loadtxt(file).T, strict=True))
    if tensor:
        norm = table["H (gw)"][0]
    cols = {}
    if not tensor:
        cols.update(T0=table["delta_g"] / 4, T1=table["theta_g"] / k, T2=2.5 * table["shear_g"])
    else:
        cols.update(T2=table["Theta_2"], B2=table["B_2"])
    cols["E2"] = table["E_g_2"] if not tensor else table["E_2"]
    for name in ("T", "E", "B") if tensor else ("T", "E"):
        for ell in range(3, LMAX + 1):
            cols[f"{name}{ell}"] = table[f"{name}{ell}"]
    return {key: box_average(table["a"], value / norm, grid) for key, value in cols.items()}


def box_average(a, value, grid):
    step = grid[1] - grid[0]
    offsets = np.linspace(-step / 2, step / 2, 9)
    fine = np.interp(grid[:, None] + offsets, np.log(a), value)
    return ((fine[:, 0] + fine[:, -1] + 2 * fine[:, 1:-1].sum(axis=1)) / 16).astype("<f4")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("class_dir", type=Path)
    parser.add_argument("data_dir", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if '"v3.4.2"' not in (args.class_dir / "include/common.h").read_text():
        raise ValueError("Use CLASS 3.4.2")
    meta = json.loads((args.data_dir / "manifest.json").read_text())
    idx = np.unique(np.r_[np.arange(0, len(meta["k"]), 4), len(meta["k"]) - 1])
    ks = np.array(meta["k"])[idx]
    lna = np.linspace(meta["grid"]["lna_min"], meta["grid"]["lna_max"], 1001)
    arrays = {}
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "class-src"
        shutil.copytree(
            args.class_dir, src, ignore=shutil.ignore_patterns("build", "*.so", "*.o", "*.opp")
        )
        patch_output(src)
        subprocess.run(["make", "-j4", "class"], cwd=src, check=True)
        for start in range(0, len(ks), 12):
            group = ks[start : start + 12]
            ini = Path(tmp) / "hierarchy.ini"
            params = {
                **FIDUCIAL,
                **CLASS_PERT,
                "modes": "s,t",
                "output": "tCl,pCl",
                "hierarchy": "tam",
                "l_max_scalars": 12,
                "l_max_tensors": 12,
                "l_max_g_ten": 100,
                "l_max_pol_g_ten": 50,
                "r": 0.1,
                "n_t": 0,
                "k_output_values": ",".join(f"{v:.10e}" for v in group),
                "root": str(Path(tmp) / "run"),
                "overwrite_root": "yes",
            }
            ini.write_text("\n".join(f"{key} = {val}" for key, val in params.items()) + "\n")
            subprocess.run([src / "class", ini], cwd=src, check=True)
            for j, k in enumerate(group):
                for mode in ("s", "t"):
                    file = Path(tmp) / f"run_perturbations_k{j}_{mode}.dat"
                    cols = sample(file, lna, k, meta["norm_R_class"][idx[start + j]], mode == "t")
                    for key, val in cols.items():
                        arrays.setdefault(mode + key, []).append(val)
    np.savez_compressed(args.output, k=ks, a=np.exp(lna), **arrays)


if __name__ == "__main__":
    main()
