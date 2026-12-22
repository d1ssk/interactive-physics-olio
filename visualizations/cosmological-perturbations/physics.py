"""Numerical conventions shared by the offline export and publication build."""

import numpy as np


def scalar_temperature(density, velocity, shear):
    """Ma–Bertschinger temperature moments per initial comoving curvature.

    velocity is theta_gamma/k. Delta T/T uses the expansion with (2l+1).
    """
    return np.array([density / 4, velocity / 3, shear / 2])


def opacity_cutoff(background):
    """Last time sample with exp(-kappa) <= 1/2, for diffusion-scale overlays."""
    return np.searchsorted(background, 0.5, side="right") - 1


def log_power_contribution(ell, k, transfer, amplitude, tilt, pivot, temperature):
    """d D_ell / d ln k for the temperature auto-spectrum, in microkelvin squared."""
    primordial = amplitude * (k / pivot) ** (tilt - 1)
    return 2 * ell * (ell + 1) * temperature**2 * primordial * transfer**2


def radial_transfer(k, field, widths, radii):
    """Response to Gaussian unit-curvature seeds; integrate on a phase-resolving grid."""
    from scipy.interpolate import interp1d
    from scipy.special import spherical_jn

    fine = np.linspace(k[0], k[-1], 2049)
    transfer = interp1d(k, field, axis=0)(fine)
    kernel = spherical_jn(0, np.outer(radii, fine))
    weights = np.full(fine.size, fine[1] - fine[0])
    weights[[0, -1]] *= 0.5
    return np.stack(
        [
            (
                kernel
                * (
                    weights
                    * fine**2
                    * (2 * np.pi * s**2) ** 1.5
                    * np.exp(-0.5 * (fine * s) ** 2)
                    / (2 * np.pi**2)
                )
            )
            @ transfer
            for s in widths
        ]
    ).astype("<f4")


def recombination_radials(order, x):
    """Scalar E, tensor E and tensor B line-of-sight kernels with their observer limits."""
    from scipy.special import spherical_jn

    x = np.asarray(x, dtype=float)
    j = spherical_jn(order, x)
    jp = spherical_jn(order, x, derivative=True)
    fac = (order - 1) * order * (order + 1) * (order + 2)
    # j_2(x) = x²/15 + O(x⁴); higher orders start at x^order.
    safe_x = np.where(x == 0, 1.0, x)
    j_over_x2 = np.where(x == 0, 1 / 15 if order == 2 else 0.0, j / safe_x**2)
    jp_over_x = np.where(x == 0, 2 / 15 if order == 2 else 0.0, jp / safe_x)
    # Eliminate j'' with the spherical Bessel equation.
    return (
        np.sqrt(fac) * j_over_x2,
        ((order * (order + 1) + 2) * j_over_x2 + 2 * jp_over_x - 2 * j) / 4,
        (jp + 2 * j / safe_x) / 2,
    )


def recombination_sources(moments, visibility):
    """Scalar and tensor Thomson sources per primordial CLASS mode."""
    root6 = np.sqrt(6)
    ps = (moments["sT2"] - root6 * moments["sE2"]) / 10
    pt = (moments["tT2"] - root6 * moments["tE2"]) / 10
    # Scalar: 3 Pi / 16 = 3 P_s / 2. Tensor moments in this archive
    # are per unit h_ini; CLASS uses h_ini=1/sqrt(6) in sqrt(6) g P_t.
    return np.array([1.5 * ps * visibility, pt * visibility])


def spin_screen(order, theta, phi):
    """Positive-m electric harmonics in the local south/east Stokes basis."""
    from scipy.special import sph_harm_y

    m = np.arange(order + 1)[:, None]
    y, grad, hess = sph_harm_y(order, m, theta, phi, diff_n=2)
    sin = np.sin(theta)
    cot = np.cos(theta) / sin
    # Trace-free covariant Hessian of the scalar harmonics on the unit sphere.
    norm = np.sqrt((order - 1) * order * (order + 1) * (order + 2))
    q = (hess[..., 0, 0] - cot * grad[..., 0] + m**2 * y / sin**2) / norm
    u = 2 * (hess[..., 0, 1] - cot * grad[..., 1]) / (sin * norm)
    return q, u


CONE_BAND = {"low": 0.0004, "high": 0.004, "bins": 8, "directions": 12}


def recombination_hierarchy(k, moments, hprime, opacity, visibility, sector):
    """Signed flat-space CLASS TAM temperature quadrupole equation per unit initial mode."""
    t2 = moments[sector + "T2"]
    p = (t2 - np.sqrt(6) * moments[sector + "E2"]) / 10
    drive = 2 * k * moments["sT1"] / 3 if sector == "s" else -hprime
    leakage = -k * (3 if sector == "s" else np.sqrt(5)) * moments[sector + "T3"] / 7
    collision = opacity * (p - t2)
    return dict(
        drive=drive,
        leakage=leakage,
        collision=collision,
        total=drive + leakage + collision,
        quadrupole=abs(t2),
        local=opacity * abs(p),
        observed=visibility * abs(p),
    )


def tensor_spin_basis(mu, lmax):
    """m=2 electric harmonics at azimuth zero: real Q and imaginary U.

    The covariant Hessian gives Q and U from normalized associated Legendre
    functions. Their parity rotation (-U,Q) is the magnetic basis.
    """
    sin = np.sqrt(1 - mu**2)
    previous = np.zeros_like(mu)
    y = np.sqrt(15 / (32 * np.pi)) * sin**2
    q, u = [], []
    for ell in range(2, lmax + 1):
        ratio = np.sqrt((2 * ell + 1) / (2 * ell - 1) * (ell**2 - 4))
        derivative = (ell * mu * y - ratio * previous) / sin
        norm = np.sqrt((ell - 1) * ell * (ell + 1) * (ell + 2))
        q.append((2 * (4 * y / sin**2 - mu * derivative / sin) - ell * (ell + 1) * y) / norm)
        u.append(4 * (derivative - mu * y / sin) / (sin * norm))
        factor = np.sqrt((2 * ell + 3) / ((ell + 1) ** 2 - 4) / (2 * ell + 1))
        previous, y = y, factor * ((2 * ell + 1) * mu * y - ratio * previous)
    return np.array(q), np.array(u)


def tensor_stokes_wave(axis, e1, e2, directions, radial_phase, phase, magnetic):
    """Direct screen projection plus its full-sky B component for one linear TT wave."""
    mu = directions @ axis
    polar = np.arccos(np.clip(mu, -1, 1))
    phi = np.arctan2(directions @ e2, directions @ e1)
    c2, s2 = np.cos(2 * phi), np.sin(2 * phi)
    wave = np.cos(radial_phase[:, None] * mu + phase)
    full_q = wave * ((1 + mu**2) * c2)
    full_u = wave * (-2 * mu * s2)

    # Reconstruct the m=±2 magnetic coefficients in the wave-aligned frame.
    # The catalog samples off the wave poles.
    q, u = tensor_spin_basis(mu, magnetic.shape[1] + 1)
    coeff = 2 * (magnetic * np.exp(1j * phase)).real
    bq, bu = (coeff @ u) * c2, -(coeff @ q) * s2
    local_south = (mu[:, None] * directions - axis) / np.sin(polar)[:, None]
    east = np.column_stack((-directions[:, 1], directions[:, 0], np.zeros(len(mu))))
    east /= np.linalg.norm(east, axis=1)[:, None]
    south = np.cross(east, directions)
    c = np.sum(local_south * south, axis=1)
    s = np.sum(local_south * east, axis=1)

    def rotate(q, u):
        return np.stack(
            ((c * c - s * s) * q - 2 * c * s * u, 2 * c * s * q + (c * c - s * s) * u), axis=-1
        )

    return rotate(full_q, full_u), rotate(bq, bu)


def recombination_tensor_polarization(model, bg, moments, fields, direction_count=768):
    """Use one fixed realization of TT plane waves for the shells and both parity maps."""
    from scipy.interpolate import interp1d

    tau = bg["tau"].astype(float)
    peak = tau[np.argmax(bg["visibility"])]
    mask = (tau >= peak - 115) & (tau <= peak + 190)
    times = tau[mask]
    dlog = np.log(CONE_BAND["high"] / CONE_BAND["low"]) / CONE_BAND["bins"]
    ks = CONE_BAND["low"] * np.exp((np.arange(CONE_BAND["bins"]) + 0.5) * dlog)
    x = ks[:, None] * (tau[-1] - times)
    source = interp1d(
        model["k"], recombination_sources(moments, bg["visibility"])[1][:, mask], axis=0
    )(ks)
    t2 = interp1d(model["k"], moments["tT2"][:, mask], axis=0)(ks)
    hp = ks[:, None] * interp1d(model["field_k"], fields["hdot_k"][:, mask], axis=0)(ks)
    sqrt_as = np.sqrt(np.exp(model["params"]["ln_A_s_1e10"]) * 1e-10)
    rng = np.random.default_rng(1701)
    index = np.arange(direction_count)
    mu = 1 - 2 * (index + 0.5) / direction_count
    phi = index * np.pi * (3 - np.sqrt(5))
    xyz = np.column_stack((np.sqrt(1 - mu**2) * np.cos(phi), np.sqrt(1 - mu**2) * np.sin(phi), mu))
    lmax = int(np.ceil(x.max())) + 24
    nodes, weights = np.polynomial.legendre.leggauss(2 * lmax + 1)
    q, u = tensor_spin_basis(nodes, lmax)
    # Azimuthal integration of the spin-2 projection onto the B harmonics.
    projector = np.pi * weights * ((1 + nodes**2) * u + 2 * nodes * q)
    rates = np.zeros((len(times), 2, direction_count, 2))
    bins = []
    for i, k in enumerate(ks):
        magnetic = np.exp(1j * x[i, :, None] * nodes) @ projector.T
        modes = []
        for _ in range(CONE_BAND["directions"]):
            axis = rng.normal(size=3)
            axis /= np.linalg.norm(axis)
            e1 = rng.normal(size=3)
            e1 -= (e1 @ axis) * axis
            e1 /= np.linalg.norm(e1)
            e2 = np.cross(axis, e1)
            phase = rng.uniform(0, 2 * np.pi)
            amplitude = rng.rayleigh(np.sqrt(dlog / CONE_BAND["directions"]))
            strain = np.outer(e1, e1) - np.outer(e2, e2)
            modes.append(
                dict(
                    axis=axis.tolist(),
                    phase=phase,
                    amplitude=amplitude,
                    shape=strain[(0, 1, 0, 0, 1), (0, 1, 1, 2, 2)].tolist(),
                )
            )
            full, b = tensor_stokes_wave(axis, e1, e2, xyz, x[i], phase, magnetic)
            # CLASS h_ini=1/sqrt(6), unit plus tensor e:e=2. The factor
            # 1/sqrt(8) gives the CLASS E/B LOS normalization (see projection test).
            gain = -amplitude * sqrt_as * source[i, :, None, None] / np.sqrt(8)
            rates[:, 0] += gain * (full - b)
            rates[:, 1] += gain * b
        bins.append(
            dict(k=k, variance=dlog, modes=modes, hprime=hp[i].tolist(), quadrupole=t2[i].tolist())
        )
    return times, xyz, rates.astype("<f4"), bins
