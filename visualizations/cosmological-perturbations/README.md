# Time Evolution of Cosmological Perturbations and the CMB

A bilingual reference for linear cosmological perturbations. Look up variables by name,
symbol or alias, follow their defining equations, and open a numerical view at a specific
wavenumber, epoch, position and photon momentum direction. The cosmology field index
links directly to the application.

## Conventions and data

The scalar transfers use conformal Newtonian gauge and unit initial comoving curvature
in a flat, massless-neutrino ΛCDM model. Tensor transfers use unit initial metric
amplitude. The perturbation histories, local radiation moments and observer angular
spectra are distinct datasets. The temperature moments in the local reconstruction use
the Hu–White total-angular-momentum convention; the scalar TAM coefficient includes
the Legendre multiplicity. Polarization is expressed in the tangent basis of the displayed direction sphere. The eight-order reconstruction is band limited. Higher moments
omitted by the tight-coupling approximation are zero at that approximation order.

The packaged data are immutable inputs to the regular site build. The wavenumber–time maps and wavenumber cuts use all 240 wavenumbers at 1,001
log-spaced epochs. Linked time histories and radiation moments use 61 common wavenumbers. The site build derives the Gaussian radial
profiles from the same packaged fields at all 240 input wavenumbers. Angular spectra and source grids retain their
own integration grids. At high wavenumber and late times the finite hierarchy closure
and time averaging limit the accuracy of rapidly oscillating radiation moments.
The real-space band animation samples uniform directions and Gaussian Fourier coefficients
in logarithmic wavenumber bins. It interpolates the stored transfers in log wavenumber
and evolves one seeded realization entirely in browser memory. Scalar power per log
interval is proportional to the primordial tilt and tensor examples use unit scale-invariant
power with random linear polarizations. The seed is shared between species and epochs.
Four slice maps and the 3D view share an oriented plane, sample point and epoch.
A scalar photon direction sphere at this point sums temperature and linear polarization
through order eight from the same realization. The past-light-cone view
integrates the signed scalar temperature sources along a great circle to a fixed observer. Plane coordinates are
comoving Mpc. Tensor plus and cross use the in-plane basis, while the velocity x
component and metric zz component refer to fixed world axes. The initial-amplitude
control scales the linear response. At each epoch, color limits use three ensemble standard deviations for a random field
and the peak absolute amplitude of the full radial profile for a localized seed. A fixed
scale uses the maximum over all epochs. Additional Gaussian profiles are computed in
the browser from the packaged transfers. Velocity-component maps use the radial velocity
projected onto the world x axis for a localized seed. The numerical readouts retain their signed values.

## Offline regeneration

The normal publication build requires neither a Boltzmann solver nor network access.
To regenerate the reference data, run these scripts from this directory in a Python 3.12 environment
with CLASS/classy 3.4.2, CAMB 1.6.0, NumPy, SciPy, SymPy and a C/C++ build toolchain.
Pass the CLASS source directory containing its Makefile as the first argument to
the hierarchy exporter. It compiles a temporary copy with additional output columns
for the native TAM moments. The CLASS evolution equations are unchanged.

```sh
python pipeline/build_data.py
python pipeline/check_camb.py
python pipeline/build_cmb.py
python pipeline/build_lensing.py
python pipeline/build_tensor.py
python pipeline/export_hierarchy.py "$CLASS_SOURCE" public/data public/hierarchy.npz
python pipeline/package_data.py public/data public/hierarchy.npz
```

The published model includes CAMB shape comparisons for the comoving CDM density
and the two metric potentials. The independent line-of-sight spectra can be displayed
alongside CLASS and, for tensor modes, CAMB. The repository test command also exercises
the angular reconstruction used in the browser, spin normalization, the Thomson kernel,
the radial transform and the integral of the temperature power per log wavenumber.
