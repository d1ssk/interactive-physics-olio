"""Fiducial cosmology and CLASS settings shared by all pipeline scripts."""

# Planck 2018 TT,TE,EE+lowE+lensing (base LCDM), massless neutrinos (phase 1)
FIDUCIAL = dict(
    h=0.6736,
    omega_b=0.02237,
    omega_cdm=0.1200,
    n_s=0.9649,
    ln_A_s_1e10=3.044,
    tau_reio=0.0544,
    N_ur=3.044,
    N_ncdm=0,
)

# Settings chosen for pedagogy: Newtonian gauge, no radiation-streaming / ur-fluid
# approximations, large l_max, very early start so every k begins far outside the horizon.
CLASS_PERT = dict(
    gauge="newtonian",
    radiation_streaming_approximation=3,  # rsa_none
    ur_fluid_approximation=3,  # ufa_none
    l_max_g=100,
    l_max_pol_g=50,
    l_max_ur=100,
    start_small_k_at_tau_c_over_tau_h=3e-7,
    compute_damping_scale="yes",
    output="mPk",
    **{"P_k_max_1/Mpc": 1e-3},
)

# Grids
K_MIN, K_MAX, N_K = 1e-4, 1.0, 240  # Mpc^-1, log-spaced
A_MIN, A_MAX, N_A = 1e-7, 1.0, 2001  # log-spaced in a (shared by every k)
MAP_STRIDE = 2  # (k,a) map uses every 2nd time sample
K_PER_RUN = 30  # CLASS limit on k_output_values per run
