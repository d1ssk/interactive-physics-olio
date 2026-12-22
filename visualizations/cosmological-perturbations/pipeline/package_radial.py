"""Fourier transform the original, finely sampled scalar transfer functions."""

import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from physics import radial_transfer  # noqa: E402


def main(folder):
    m = json.loads((folder / "manifest.json").read_text())
    times = np.arange(0, m["grid"]["N"], 8)
    fields = ["delta_g", "delta_b", "delta_c", "phi"]
    ids = [m["vars"].index(x) for x in fields]
    block = np.stack(
        [
            np.fromfile(folder / "k" / f"{i:04d}.f32", "<f4").reshape(-1, m["grid"]["N"])[ids][
                :, times
            ]
            for i in range(len(m["k"]))
        ]
    )
    radii = np.arange(0, 402, 2)
    widths = [10, 20, 40]
    np.savez_compressed(
        ROOT / "data/radial.npz",
        **{
            name: radial_transfer(m["k"], block[:, i, :], widths, radii)
            for i, name in enumerate(fields)
        },
    )
    (ROOT / "data/radial.json").write_text(
        json.dumps(dict(r=radii.tolist(), widths=widths, fields=fields, step=4))
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]))
