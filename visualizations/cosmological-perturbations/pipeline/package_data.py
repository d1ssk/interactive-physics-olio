"""Package the frequency-independent linear transfer tables used by the static app."""

import argparse
import json
import shutil
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from physics import log_power_contribution, opacity_cutoff, scalar_temperature  # noqa: E402


def read_json(path):
    return json.loads(path.read_text())


def package(data, hierarchy, out):
    m = read_json(data / "manifest.json")
    t = read_json(data / "tensor/meta.json")
    shutil.copyfile(data / "tensor/projection.npz", out / "tensor-projection.npz")
    idx = np.unique(np.r_[np.arange(0, len(m["k"]), 4), len(m["k"]) - 1])
    ks = np.array(m["k"])[idx]
    n = m["grid"]["N"]
    times = np.arange(0, n, 2)
    fields = {}
    for folder, names in ((data / "k", m["vars"]), (data / "tensor/k", t["vars"])):
        keep = names if folder == data / "k" else ["h", "hdot_k", "h_nonu"]
        rows = [
            np.fromfile(folder / f"{i:04d}.f32", "<f4").reshape(len(names), n)
            for i in range(len(m["k"]))
        ]
        for name in keep:
            fields[name] = np.stack([r[names.index(name), times] for r in rows])
    bg = np.fromfile(data / "background.f32", "<f4").reshape(-1, n)
    background = dict(zip(m["background_vars"], bg[:, times], strict=True))
    manifest = {key: m[key] for key in ("code", "params", "epochs", "derived")}
    manifest.update(
        k=ks.tolist(),
        field_k=m["k"],
        a=background["a"].tolist(),
        fields=list(fields),
        background=list(background),
        cutoff=int(opacity_cutoff(background["exp_m_kappa"])),
        camb=read_json(data / "camb_check.json"),
    )
    with np.load(hierarchy) as angular:
        if not np.allclose(angular["k"], ks) or not np.allclose(angular["a"], background["a"]):
            raise ValueError("Angular and fluid grids differ")
        # Low moments are taken from the same CLASS run used by the mode explorer.
        low = scalar_temperature(fields["delta_g"][idx], fields["v_g"][idx], fields["shear_g"][idx])
        moments = {key: angular[key] for key in angular.files if key not in {"k", "a"}}
        for ell, model in enumerate(low):
            # TAM convention absorbs (2l+1) into the coefficient.
            compare = background["a"] < 0.002
            target = model[:, compare] * (2 * ell + 1)
            residual = np.abs(moments[f"sT{ell}"][:, compare] - target)
            print(
                f"T{ell} native TAM vs optimal, max absolute difference: {np.nanmax(residual):.4g}"
            )
            moments[f"sT{ell}"] = model * (2 * ell + 1)
        manifest["moments"] = list(moments)
        np.savez_compressed(out / "moments.npz", **moments)
    np.savez_compressed(out / "fields.npz", **fields)
    np.savez_compressed(out / "background.npz", **background)
    (out / "model.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
    c = read_json(data / "cmb/meta.json")
    lens = read_json(data / "cmb/lensing.json")
    spectra = {
        "scalar": {
            key: c[key]
            for key in (
                "ell",
                "D",
                "D_class",
                "sel_ell",
                "proj_comps",
                "k_fine",
                "src_rec",
                "src_late",
                "check",
                "ell_A",
            )
        },
        "tensor": {
            key: t[key] for key in ("ell", "D_r1", "D_class_r1", "D_camb_r1", "check", "check_camb")
        },
        "lensing": {
            key: lens[key]
            for key in (
                "ell",
                "lensed",
                "lensed_class",
                "pp",
                "pp_class",
                "pp_ell",
                "kernel_map",
                "deflection_rms_arcmin",
            )
        },
    }
    (out / "spectra.json").write_text(json.dumps(spectra, separators=(",", ":")) + "\n")
    projection = np.fromfile(data / "cmb/proj.f32", "<f4").reshape(
        len(c["sel_ell"]), len(c["proj_comps"]), -1
    )
    weight = log_power_contribution(
        np.array(c["sel_ell"])[:, None],
        np.array(c["k_fine"]),
        projection[:, 0, :],
        c["A_s"],
        c["n_s"],
        c["k_pivot"],
        c["T0_uK"],
    )
    np.savez_compressed(
        out / "sources.npz",
        projection=projection,
        weight=weight.astype("<f4"),
        **{name: np.fromfile(data / f"cmb/{name}.f32", "<f4") for name in ("src_rec", "src_late")},
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("hierarchy", type=Path)
    args = parser.parse_args()
    package(args.data, args.hierarchy, ROOT / "data")
