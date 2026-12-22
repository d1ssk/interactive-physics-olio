"""Publish the bilingual dictionary, shared workspaces and indexed numerical data."""

import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import yaml

from physics_atlas.assets import (
    PLOTLY_GL3D_ASSET_NAME,
    copy_mathjax_assets,
    copy_plotly_assets,
    copy_visualization_theme_assets,
)

from .physics import CONE_BAND, recombination_hierarchy, recombination_tensor_polarization

ROOT = Path(__file__).resolve().parent


def build(output_dir: Path) -> None:
    copy_visualization_theme_assets(output_dir)
    copy_mathjax_assets(output_dir)
    copy_plotly_assets(output_dir)
    shutil.copytree(ROOT / "static", output_dir, dirs_exist_ok=True)
    html = output_dir / "index.html"
    html.write_text(html.read_text().replace("PLOTLY_BUNDLE", PLOTLY_GL3D_ASSET_NAME))
    for name in ("catalogue", "derivations", "equations"):
        content = yaml.safe_load((ROOT / f"{name}.yml").read_text())
        (output_dir / f"{name}.json").write_text(json.dumps(content, ensure_ascii=False))
    data = output_dir / "figure-data"
    data.mkdir(exist_ok=True)
    for file in (ROOT / "data").glob("*.json"):
        shutil.copyfile(file, data / file.name)
    model = json.loads((data / "model.json").read_text())
    model["cone_band"] = CONE_BAND
    (data / "model.json").write_text(json.dumps(model, separators=(",", ":")))
    shared_rows = np.searchsorted(model["field_k"], model["k"])
    # Stable numeric filenames also distinguish delta and Delta on case-insensitive disks.
    with np.load(ROOT / "data" / "sources.npz") as scalar:
        scalar["projection"].astype("<f4").tofile(data / "scalar-transfer.bin")
    with np.load(ROOT / "data" / "tensor-projection.npz") as tensor:
        grid = {key: tensor[key].tolist() for key in ("ell", "k", "components")}
        (data / "tensor-grid.json").write_text(json.dumps(grid))
        tensor["transfer"].astype("<f4").tofile(data / "tensor-transfer.bin")
    for name in ("fields", "background", "moments", "radial"):
        with np.load(ROOT / "data" / f"{name}.npz") as archive:
            if name == "moments":
                modes = np.stack([archive[key] for key in archive.files], axis=1)
                for ik, block in enumerate(modes):
                    block.astype("<f4").tofile(data / f"sky-{ik}.bin")
            else:
                for index, key in enumerate(archive.files):
                    values = archive[key].astype("<f4")
                    if name == "fields":
                        values.tofile(data / f"map-{index}.bin")
                        values = values[shared_rows]
                    values.tofile(data / f"{name}-{index}.bin")
    with (
        np.load(ROOT / "data" / "background.npz") as bg,
        np.load(ROOT / "data" / "moments.npz") as moments,
        np.load(ROOT / "data" / "fields.npz") as fields,
    ):
        times, directions, rates, tensor_band = recombination_tensor_polarization(
            model, bg, moments, fields
        )
        rates.tofile(data / "recombination-tensor.bin")
        indices = np.searchsorted(bg["tau"], times)
        diagnostics = []
        ks = np.asarray(model["k"])
        rows = {
            key: moments[key][:, indices]
            for key in ("sT1", "sT2", "sT3", "sE2", "tT2", "tT3", "tE2")
        }
        hd = fields["hdot_k"][shared_rows][:, indices]
        for j in np.flatnonzero((ks >= CONE_BAND["low"]) & (ks <= CONE_BAND["high"])):
            result = {"k": ks[j]}
            for sector in ("s", "t"):
                curves = recombination_hierarchy(
                    ks[j],
                    {k: row[j] for k, row in rows.items()},
                    ks[j] * hd[j],
                    bg["kappa_dot"][indices],
                    bg["visibility"][indices],
                    sector,
                )
                result[sector] = {key: val.tolist() for key, val in curves.items()}
            diagnostics.append(result)
        grid = {
            "tensorBand": tensor_band,
            "diagnostics": diagnostics,
            "tau": times.tolist(),
            "a": np.asarray(model["a"])[indices].tolist(),
            "opacity": bg["kappa_dot"][indices].tolist(),
            "visibility": bg["visibility"][indices].tolist(),
            "directions": directions.round(9).tolist(),
        }
        (data / "recombination-grid.json").write_text(json.dumps(grid, separators=(",", ":")))
    chunks = {}
    for file in sorted(data.iterdir()):
        digest = hashlib.sha256(file.read_bytes()).hexdigest()[:16]
        filename = f"{file.stem}.{digest}{file.suffix}"
        chunks[file.name] = filename
        file.rename(data / filename)
    html.write_text(html.read_text().replace("FIGURE_MANIFEST", json.dumps(chunks)))
