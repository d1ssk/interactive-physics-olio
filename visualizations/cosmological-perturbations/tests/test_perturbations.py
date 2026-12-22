"""Validate the physical quantities the browser actually loads."""

import importlib.util
import json
import subprocess
from pathlib import Path

import numpy as np
import yaml

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
spec = importlib.util.spec_from_file_location("perturbation_physics", ROOT / "physics.py")
physics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(physics)


def test_curvature_normalization_adiabaticity_and_moments():
    m = json.loads((DATA / "model.json").read_text())
    with np.load(DATA / "fields.npz") as f, np.load(DATA / "moments.npz") as sky:
        np.testing.assert_allclose(f["R"][:, 0], 1, atol=1e-4)
        np.testing.assert_allclose(f["delta_b"][:, 0], 0.75 * f["delta_g"][:, 0], atol=1e-6)
        rows = np.searchsorted(m["field_k"], m["k"])
        np.testing.assert_array_equal(np.array(m["field_k"])[rows], m["k"])
        assert len(m["field_k"]) == 240
        low = physics.scalar_temperature(f["delta_g"][rows], f["v_g"][rows], f["shear_g"][rows])
        for ell, transfer in enumerate(low):
            np.testing.assert_allclose(sky[f"sT{ell}"], (2 * ell + 1) * transfer, rtol=2e-7)
        for field, grid in ((f, "field_k"), (sky, "k")):
            for key in field.files:
                assert field[key].shape == (len(m[grid]), len(m["a"]))
                assert np.isfinite(field[key]).all()
        assert sky.files == m["moments"]
        # Finite mean free path and streaming generate the octupole at late times.
        assert abs(sky["sT3"][:, 0]).max() < 1e-7
        assert abs(sky["sT3"]).max() > 0.01
        assert abs(sky["tB2"]).max() > 0


def test_projection_integrates_to_independent_exported_spectrum():
    c = json.loads((DATA / "spectra.json").read_text())["scalar"]
    with np.load(DATA / "sources.npz") as s:
        measured = np.trapezoid(s["weight"], x=np.log(c["k_fine"]), axis=1)
        expected = np.array(c["D"]["tt"])[np.array(c["sel_ell"]) - 2]
        np.testing.assert_allclose(measured, expected, rtol=4e-4)


def assert_transfer_sum(curves, total, components):
    parts = np.stack([curves[key] for key in components])
    # Bound the roundoff by the amplitudes being added, including at cancellations.
    residual = np.abs(parts.sum(axis=0) - curves[total])
    assert np.all(residual <= 2 * np.finfo(np.float32).eps * np.abs(parts).sum(axis=0) + 1e-44)


def test_scalar_transfer_components_recover_total_and_individual_auto_spectra():
    scalar = json.loads((DATA / "spectra.json").read_text())["scalar"]
    model = json.loads((DATA / "model.json").read_text())["params"]
    k, ell = np.array(scalar["k_fine"]), np.array(scalar["sel_ell"])
    primordial = np.exp(model["ln_A_s_1e10"]) * 1e-10 * (k / 0.05) ** (model["n_s"] - 1)
    with np.load(DATA / "sources.npz") as data:
        curves = dict(
            zip(
                scalar["proj_comps"],
                data["projection"].astype(float).transpose(1, 0, 2),
                strict=True,
            )
        )
    temp = ["sw", "dop", "quad", "isw_early", "isw_late", "reio"]
    assert_transfer_sum(curves, "total", temp)
    assert_transfer_sum(curves, "E", ["E_rec", "E_reio"])
    for key in [*temp, "E_rec", "E_reio"]:
        spectrum = key.replace("E_", "ee_") if key.startswith("E_") else "tt_" + key
        measured = (
            2 * ell * (ell + 1) * 2.7255e6**2 * np.trapezoid(primordial * curves[key] ** 2 / k, k)
        )
        np.testing.assert_allclose(
            measured, np.array(scalar["D"][spectrum])[ell - 2], rtol=2e-7, atol=5e-7
        )


def test_tensor_transfers_reproduce_temperature_polarization_and_cross_spectra():
    spectra = json.loads((DATA / "spectra.json").read_text())["tensor"]["D_r1"]
    model = json.loads((DATA / "model.json").read_text())
    amplitude = np.exp(model["params"]["ln_A_s_1e10"]) * 1e-10
    with np.load(DATA / "tensor-projection.npz") as grid:
        k, ell = grid["k"], grid["ell"]
        curves = dict(
            zip(grid["components"], grid["transfer"].astype(float).transpose(1, 0, 2), strict=True)
        )
        for total, terms in [
            ("T", ["metric", "scattering"]),
            ("E", ["E_rec", "E_reio"]),
            ("B", ["B_rec", "B_reio"]),
        ]:
            assert_transfer_sum(curves, total, terms)
        temperature, electric, magnetic = (curves[key] for key in ("T", "E", "B"))
        for key, x, y in [
            ("tt", temperature, temperature),
            ("ee", electric, electric),
            ("bb", magnetic, magnetic),
            ("te", temperature, electric),
        ]:
            power = 2 * ell * (ell + 1) * 2.7255e6**2 * amplitude * np.trapezoid(x * y / k, x=k)
            np.testing.assert_allclose(power, np.array(spectra[key])[ell - 2], rtol=2e-6)


def test_tensor_polarization_kernel_at_observer():
    for ell in (2, 3, 4):
        _, electric, magnetic = physics.recombination_radials(ell, np.array([0.0, 1e-9]))
        assert np.isclose(electric[0], 1 / 5 if ell == 2 else 0)
        assert magnetic[0] == 0
        np.testing.assert_allclose(electric[0], electric[1], atol=1e-9)
        np.testing.assert_allclose(magnetic[0], magnetic[1], atol=1e-9)


def test_radial_transform_of_unit_transfer_recovers_gaussian():
    k = np.geomspace(0.0001, 1, 240)
    r = np.arange(0, 201, 5)
    result = physics.radial_transfer(k, np.ones((len(k), 1)), [20], r)[0, :, 0]
    np.testing.assert_allclose(result, np.exp(-0.5 * (r / 20) ** 2), atol=1e-7)


def test_bilingual_dictionary_navigation():
    groups = yaml.safe_load((ROOT / "catalogue.yml").read_text())
    notes = yaml.safe_load((ROOT / "derivations.yml").read_text())
    entries = {k: v for group in groups.values() for k, v in group.items()}
    for name, entry in entries.items():
        en, ja, symbol, view, preset, derivation, related, aliases, definition, translation = entry
        assert all([en, ja, symbol, preset, aliases, definition, translation])
        assert derivation in notes and set(related) <= entries.keys()
        assert view in {"background", "modes", "space", "sky", "geometry", "cmb"}
        assert name not in related
    assert {v[5] for v in entries.values()} == notes.keys()
    equations = yaml.safe_load((ROOT / "equations.yml").read_text())
    for key, terms in equations.items():
        assert key in notes
        assert all(symbol and (link is None or link in entries) for symbol, link in terms)
    for title, *steps in notes.values():
        assert len(title) == 2 and all(len(step) == 3 and all(step) for step in steps)


def test_browser_angular_reconstruction():
    subprocess.run(["node", "--test", str(ROOT / "tests/physics.test.mjs")], check=True)


def test_light_cone_rays_project_back_to_the_published_temperature_transfer():
    """Integrate one plane wave on the sky and compare with the separate Bessel pipeline."""
    meta = json.loads((DATA / "model.json").read_text())
    scalar = json.loads((DATA / "spectra.json").read_text())["scalar"]
    index = int(np.argmin(np.abs(np.asarray(meta["field_k"]) - 8e-4)))
    k = meta["field_k"][index]
    keys = ("delta_g", "phi", "psi", "v_b", "shear_g", "pol0_g", "pol2_g")
    with np.load(DATA / "fields.npz") as data, np.load(DATA / "background.npz") as bg:
        params = {
            "k": k,
            "fields": {q: [data[q][index].tolist()] for q in keys},
            "bg": {q: bg[q].tolist() for q in ("tau", "visibility", "exp_m_kappa")},
        }
    script = """
        import {readFileSync} from 'node:fs';
        import {buildCone,coneFrame} from './static/lightcone-field.mjs';
        import {legendre} from './static/physics.mjs';
        const {k,fields,bg}=JSON.parse(readFileSync(0,'utf8')), count=720, result=[];
        for(const l of [2,5,10]){
          const mode={axis:[1,0,0],amplitude:1,phase:-l*Math.PI/2};
          const cone=buildCone([{k,modes:[mode]}],fields,bg,count);
          const sky=coneFrame(cone,bg.tau.at(-1),'total').sky;
          let value=0;
          for(let i=0;i<=count/2;i++){
            const angle=i*2*Math.PI/count;
            value+=sky[i]*legendre(l,Math.cos(angle))*Math.sin(angle)*Math.PI/count;
          }
          result.push(value);
        }
        console.log(JSON.stringify(result));
    """
    output = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=ROOT,
        input=json.dumps(params),
        text=True,
        capture_output=True,
        check=True,
    )
    with np.load(DATA / "sources.npz") as sources:
        expected = [
            np.interp(k, scalar["k_fine"], sources["projection"][scalar["sel_ell"].index(order), 0])
            for order in (2, 5, 10)
        ]
    # The real-space prototype uses the published, time-averaged 1001-epoch transfers.
    np.testing.assert_allclose(json.loads(output.stdout), expected, rtol=0.08)


def test_recombination_scattering_normalization_and_full_sky_projection():
    from scipy.interpolate import CubicSpline

    m = json.loads((DATA / "model.json").read_text())
    scalar = json.loads((DATA / "spectra.json").read_text())["scalar"]
    with (
        np.load(DATA / "background.npz") as bg,
        np.load(DATA / "moments.npz") as sky,
        np.load(DATA / "fields.npz") as fields,
        np.load(DATA / "sources.npz") as scalar_ref,
        np.load(DATA / "tensor-projection.npz") as tensor_ref,
    ):
        rate = physics.recombination_sources(sky, bg["visibility"])
        rows = np.searchsorted(m["field_k"], m["k"])
        pi = (2 * fields["shear_g"] + fields["pol0_g"] + fields["pol2_g"])[rows]
        peak = np.argmax(bg["visibility"])
        np.testing.assert_allclose(
            rate[0, :25, peak], (3 * bg["visibility"] * pi / 16)[:25, peak], rtol=0.015, atol=1e-9
        )
        # The independent high-resolution LOS export integrates recombination to z=300.
        tau = bg["tau"].astype(float)
        keep = np.asarray(m["a"]) < 1 / 301
        for order in (2, 10, 20):
            l_scalar = scalar["sel_ell"].index(order)
            l_tensor = list(tensor_ref["ell"]).index(order)
            grids = [
                CubicSpline(scalar["k_fine"], scalar_ref["projection"][l_scalar, 8]),
                *[
                    CubicSpline(tensor_ref["k"], tensor_ref["transfer"][l_tensor, c])
                    for c in (5, 7)
                ],
            ]
            measured, reference = [], []
            for i in range(10, 24):
                k = m["k"][i]
                kernels = physics.recombination_radials(order, k * (tau[-1] - tau[keep]))
                measured.append(
                    [
                        np.trapezoid(rate[int(channel > 0), i, keep] * radial, x=tau[keep])
                        for channel, radial in enumerate(kernels)
                    ]
                )
                reference.append([grid(k) for grid in grids])
            # Compare across k, including transfer-function zero crossings.
            error = np.linalg.norm(np.subtract(measured, reference), axis=0)
            assert np.all(error < 0.12 * np.linalg.norm(reference, axis=0))


def test_spin_screen_normalization_and_axial_symmetry():
    # For m=0, U vanishes and the Q quadrupole is proportional to sin(theta)^2.
    mu, weights = np.polynomial.legendre.leggauss(40)
    for order in (2, 8, 32):
        q, u = physics.spin_screen(order, np.arccos(mu), np.zeros_like(mu))
        np.testing.assert_allclose(u[0], 0, atol=1e-13)
        np.testing.assert_allclose(
            2 * np.pi * ((abs(q) ** 2 + abs(u) ** 2) @ weights), 1, atol=1e-11
        )
        if order == 2:
            np.testing.assert_allclose(q[0], np.sqrt(15 / (32 * np.pi)) * (1 - mu**2))


def test_recombination_signed_hierarchy_closes_on_class_modes():
    m = json.loads((DATA / "model.json").read_text())
    j = int(np.argmin(abs(np.asarray(m["k"]) - 0.00187)))
    k = m["k"][j]
    with (
        np.load(DATA / "background.npz") as bg,
        np.load(DATA / "fields.npz") as fields,
        np.load(DATA / "moments.npz") as moments,
    ):
        tau = bg["tau"].astype(float)
        rows = {key: moments[key][j] for key in ("sT1", "sT2", "sT3", "sE2", "tT2", "tT3", "tE2")}
        hprime = k * fields["hdot_k"][np.searchsorted(m["field_k"], k)]
        for sector in ("s", "t"):
            y = physics.recombination_hierarchy(
                k, rows, hprime, bg["kappa_dot"], bg["visibility"], sector
            )
            late = (tau > 290) & (tau < 460)
            derivative = np.gradient(rows[sector + "T2"], tau)
            np.testing.assert_allclose(y["total"][late], derivative[late], rtol=0.012, atol=2e-7)
            early = np.argmin(abs(tau - 190))
            assert abs(y["total"][early]) < 0.08 * abs(y["drive"][early])
            np.testing.assert_allclose(
                y["observed"][late], (y["local"] * bg["exp_m_kappa"])[late], rtol=0.01, atol=1e-10
            )


def test_tt_wave_spin_projection_matches_class_radials():
    mu, w = np.polynomial.legendre.leggauss(128)
    q, u = physics.tensor_spin_basis(mu, 32)
    x = np.array([0.8, 8, 32, 45])
    phase = np.exp(1j * x[:, None] * mu)
    for ell in (2, 5, 12, 32):
        a, b = q[ell - 2], u[ell - 2]
        electric = phase @ (np.pi * w * ((1 + mu**2) * a + 2 * mu * b))
        magnetic = phase @ (np.pi * w * ((1 + mu**2) * b + 2 * mu * a))
        normalization = np.sqrt(16 * np.pi * (2 * ell + 1))
        _, e_ref, b_ref = physics.recombination_radials(ell, x)
        np.testing.assert_allclose(abs(electric) / normalization, abs(e_ref), atol=2e-13)
        np.testing.assert_allclose(abs(magnetic) / normalization, abs(b_ref), atol=2e-13)
    # Uniform screen projection of a constant TT tensor is pure E.
    _, b = physics.tensor_stokes_wave(
        np.array([0, 0, 1]),
        np.array([1, 0, 0]),
        np.array([0, 1, 0]),
        np.array([[0.36, 0.48, 0.8]]),
        np.array([0.0]),
        0.3,
        (np.pi * w * ((1 + mu**2) * u + 2 * mu * q)).sum(axis=1)[None, :],
    )
    np.testing.assert_allclose(b, 0, atol=2e-12)
