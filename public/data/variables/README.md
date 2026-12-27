# Cepheids

`cepheids.json` lists the variable stars of the game's sky: 162 classical
Cepheids of our galaxy (V ≤ 11, pulsing in the fundamental mode) and the 131
of the galaxy IC 1613 that OGLE-II measured in V. Built by
`tools/data/build_cepheids.py`; the fields are described in
`src/sim/sky/variables.ts`.

## What is real

| For | Taken from |
| --- | --- |
| Periods, moments of maximum light | General Catalogue of Variable Stars 5.1: Samus et al. 2017, ARep 61, 80 (VizieR B/gcvs) |
| Mean V, B−V | Berdnikov, Dambis & Vozyakova 2000, A&AS 143, 211 (J/A+AS/143/211) |
| Reddening E(B−V), pulsation mode | Groenewegen 2018, A&A 619, A8 (J/A+A/619/A8) |
| Light-curve shapes (4 harmonics in V) | Hocdé et al. 2023, A&A 671, A157 (J/A+A/671/A157) |
| Positions, proper motions, parallaxes | Gaia DR3, with the parallax zero point of Lindegren et al. 2021 (A&A 649, A4) |
| IC 1613: positions, periods, mean V | Udalski et al. 2001, Acta Astron. 51, 221 (J/AcA/51/221) |

## What is made up

For the Cepheids of IC 1613 the tables give no light curve, colour or moment
of maximum light. Their light-curve shape and colour are those of the
galactic Cepheid with the nearest period (with IC 1613's reddening, 0.025),
and the moment of maximum is random, from the star's number.

## Checks made when building

- The curves rise as fast as the GCVS says (rms difference 0.05 of a period),
  which also settles that the Fourier phases are for sines.
- Periods of the GCVS and of Hocdé et al. agree to 1 %.
- 25 stars whose Gaia astrometry is not to be trusted (RUWE > 1.4) or that
  Gaia does not have are left out, among them η Aquilae and l Carinae.
- With their parallaxes, the 162 stars give M_V = −3.99 at a period of 10
  days; Fouqué et al. 2007 (A&A 476, 73) have −3.95.

## Licence

The tables come from the VizieR catalogue access tool, CDS, Strasbourg,
France (DOI 10.26093/cds/vizier; Ochsenbein, Bauer & Marcout 2000, A&AS 143,
23), read from its mirror at CfA Harvard. CDS gives free access to them for
scientific use, with citation of the works above; it is not an open-source
licence. **Ask CDS or the authors before any commercial use.**

This work has made use of data from the European Space Agency (ESA) mission
Gaia (https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing
and Analysis Consortium (DPAC,
https://www.cosmos.esa.int/web/gaia/dpac/consortium). Gaia data: ESA/Gaia/DPAC,
CC BY-SA 3.0 IGO (https://creativecommons.org/licenses/by-sa/3.0/igo/).
